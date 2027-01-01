import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const suppliedAppUrl = process.env.PAUSED_CONTROL_SMOKE_URL;
let appUrl = suppliedAppUrl ?? "";
let appServer = null;
let appServerOutput = "";
const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "narrow", width: 390, height: 844 },
];
const themes = ["light", "dark"];
const DOM_WAIT_ATTEMPTS = 150;
const TRAINING_WAIT_ATTEMPTS = 300;
const trainingControlObserverSource = `(() => {
  const trace = [];
  let lastSignature = "";
  const snapshot = () => {
    const buttons = [...document.querySelectorAll(".train-button")];
    const button = buttons[0] ?? null;
    const trainingActionPattern = /^(?:START TRAINING|PAUSE TRAINING|RESUME TRAINING|RESUME WITH [0-9]+ CHANGES?|TRAIN THIS LEVEL|LOADING ENGINE(?:…|[.][.][.])?|ENGINE UNAVAILABLE|UPDATING FLOOR(?:…|[.][.][.])?|PAUSING(?:…|[.][.][.])?|APPLYING SETTINGS(?:…|[.][.][.])?)$/i;
    const trainingActionButtonCount = [...document.querySelectorAll("button")].filter((candidate) => trainingActionPattern.test(
      (candidate.querySelector("strong")?.textContent ?? candidate.textContent ?? "").trim(),
    )).length;
    const entry = {
      buttonCount: buttons.length,
      trainingActionButtonCount,
      sectionCount: document.querySelectorAll("#training-controls").length,
      feedbackCount: document.querySelectorAll("#training-controls > .primary-training-feedback").length,
      nativeTag: button?.tagName ?? null,
      label: button?.querySelector("strong")?.textContent?.trim() ?? null,
      detail: button?.querySelector("small")?.textContent?.trim() ?? null,
      icon: button?.querySelector(".train-icon")?.textContent?.trim() ?? null,
      className: button?.className ?? null,
      disabled: button?.disabled ?? null,
      focused: document.activeElement === button,
      status: document.querySelector(".topbar-status")?.textContent?.trim() ?? null,
      note: document.querySelector("#training-controls .paused-policy-note:not([role])")?.textContent?.trim() ?? null,
      theme: document.documentElement.dataset.theme ?? null,
      inStage: Boolean(button?.closest(".stage-column")),
      inPanel: Boolean(button?.closest(".control-panel")),
    };
    const signature = JSON.stringify(entry);
    if (signature === lastSignature) return;
    lastSignature = signature;
    trace.push({ sequence: trace.length, ...entry });
  };
  Object.defineProperty(globalThis, "__trainingControlTrace", { value: trace });
  new MutationObserver(snapshot).observe(document, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  addEventListener("DOMContentLoaded", snapshot, { once: true });
  addEventListener("focusin", snapshot, true);
  addEventListener("focusout", () => queueMicrotask(snapshot), true);
  queueMicrotask(snapshot);
})()`;

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function availablePort() {
  const server = createServer();
  server.unref();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

async function startBuiltServer() {
  const port = await availablePort();
  appUrl = `http://127.0.0.1:${port}/lab/`;
  appServer = spawn(process.execPath, ["scripts/static-server.mjs", "--port", String(port)], {
    cwd: projectRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const capture = (chunk) => { appServerOutput = `${appServerOutput}${chunk}`.slice(-20_000); };
  appServer.stdout?.on("data", capture);
  appServer.stderr?.on("data", capture);
}

async function stopBuiltServer() {
  if (!appServer || appServer.exitCode !== null || appServer.signalCode !== null) return;
  await new Promise((resolve) => {
    const timeout = setTimeout(() => appServer?.kill("SIGKILL"), 3_000);
    appServer.once("exit", () => { clearTimeout(timeout); resolve(); });
    appServer.kill("SIGTERM");
  });
}

async function stopBrowser(browser) {
  if (browser.exitCode !== null || browser.signalCode !== null) return;
  await new Promise((resolve) => {
    const timeout = setTimeout(() => browser.kill("SIGKILL"), 3_000);
    browser.once("exit", () => { clearTimeout(timeout); resolve(); });
    browser.kill("SIGTERM");
  });
}

async function waitForApp() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (appServer && (appServer.exitCode !== null || appServer.signalCode !== null)) {
      throw new Error(`Static server exited before readiness.\n${appServerOutput}`);
    }
    try {
      if ((await fetch(appUrl)).ok) return;
    } catch {}
    await delay(250);
  }
  throw new Error(`Paused-control smoke could not reach ${appUrl}`);
}

async function chromiumExecutable() {
  for (const candidate of [process.env.CHROMIUM_BIN, "/usr/bin/chromium-browser", "/usr/bin/chromium", "/usr/bin/google-chrome"].filter(Boolean)) {
    try {
      await access(candidate);
      return candidate;
    } catch {}
  }
  throw new Error("Paused-control smoke requires Chromium; set CHROMIUM_BIN to its executable");
}

function waitForDevTools(browser) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Chromium DevTools did not start")), 15_000);
    let stderr = "";
    browser.stderr.on("data", (chunk) => {
      stderr += chunk;
      const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve(match[1]);
    });
    browser.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium exited before DevTools was ready (${code})`));
    });
  });
}

class CdpClient {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.socket = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Chromium DevTools connection timed out")), 15_000);
      this.socket.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
      this.socket.addEventListener("error", (error) => { clearTimeout(timeout); reject(error); }, { once: true });
    });
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id) return;
      const callback = this.pending.get(message.id);
      if (!callback) return;
      this.pending.delete(message.id);
      if (message.error) callback.reject(new Error(JSON.stringify(message.error)));
      else callback.resolve(message.result);
    });
    const rejectPending = (event) => {
      const error = new Error(`Chromium DevTools connection closed (${event.type})`);
      for (const callback of this.pending.values()) callback.reject(error);
      this.pending.clear();
    };
    this.socket.addEventListener("close", rejectPending);
    this.socket.addEventListener("error", rejectPending);
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    const response = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Chromium DevTools timed out during ${method}`));
      }, 15_000);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timeout); resolve(value); },
        reject: (error) => { clearTimeout(timeout); reject(error); },
      });
    });
    try {
      this.socket.send(JSON.stringify({ id, method, params }));
    } catch (error) {
      this.pending.get(id)?.reject(error);
      this.pending.delete(id);
    }
    return response;
  }

  close() {
    this.socket.close();
  }
}

async function evaluate(client, expression) {
  const result = await client.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}

async function waitFor(client, expression, description, attempts = DOM_WAIT_ATTEMPTS) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await evaluate(client, expression)) return;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function selectTheme(client, theme, label) {
  const found = await evaluate(client, `(() => {
    const button = [...document.querySelectorAll('.theme-control button')]
      .find((candidate) => candidate.textContent?.trim().toLowerCase() === ${JSON.stringify(theme)});
    button?.click();
    return Boolean(button);
  })()`);
  assert.equal(found, true, `${label} ${theme} theme control is missing`);
  await waitFor(
    client,
    `document.documentElement.dataset.theme === ${JSON.stringify(theme)}
      && document.documentElement.dataset.themePreference === ${JSON.stringify(theme)}
      && [...document.querySelectorAll('.theme-control button')]
        .filter((button) => button.getAttribute('aria-pressed') === 'true').length === 1
      && [...document.querySelectorAll('.theme-control button')]
        .some((button) => button.textContent?.trim().toLowerCase() === ${JSON.stringify(theme)}
          && button.getAttribute('aria-pressed') === 'true')`,
    `${label} ${theme} theme`,
  );
}

async function dispatchKey(client, { key, code, windowsVirtualKeyCode, modifiers = 0 }) {
  await client.send("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key,
    code,
    windowsVirtualKeyCode,
    nativeVirtualKeyCode: windowsVirtualKeyCode,
    modifiers,
  });
  await client.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key,
    code,
    windowsVirtualKeyCode,
    nativeVirtualKeyCode: windowsVirtualKeyCode,
    modifiers,
  });
}

async function focusTrainingControlFromKeyboard(client, label) {
  await evaluate(client, `(() => {
    const button = document.querySelector('.train-button');
    button?.focus({ preventScroll: true });
  })()`);
  await dispatchKey(client, { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 8 });
  await dispatchKey(client, { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  const focus = await evaluate(client, `(() => {
    const button = document.querySelector('.train-button');
    return {
      focused: document.activeElement === button,
      focusVisible: button?.matches(':focus-visible') ?? false,
      scrollTop: document.scrollingElement?.scrollTop ?? -1,
    };
  })()`);
  assert.equal(focus.focused, true, `${label} training control cannot receive keyboard focus`);
  assert.equal(focus.focusVisible, true, `${label} training control lost its visible keyboard focus state`);
  assert.equal(focus.scrollTop, 0, `${label} keyboard focus moved the page before activation`);
}

async function proveResponsiveFocusRoundTrip(client, viewport, label) {
  const opposite = viewport.width <= 900 ? viewports[0] : viewports[1];
  for (const targetViewport of [opposite, viewport]) {
    const expectedAncestor = targetViewport.width <= 900 ? ".stage-column" : ".control-panel";
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: targetViewport.width,
      height: targetViewport.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitFor(
      client,
      `document.querySelectorAll('.train-button').length === 1
        && Boolean(document.querySelector('.train-button')?.closest(${JSON.stringify(expectedAncestor)}))
        && document.activeElement === document.querySelector('.train-button')`,
      `${label} focus after moving the CTA to ${expectedAncestor}`,
    );
  }
  assert.equal(
    await evaluate(client, "document.scrollingElement.scrollTop"),
    0,
    `${label} responsive focus round-trip scrolled the page`,
  );
}

async function activateFocusedTrainingControl(client, label) {
  assert.equal(
    await evaluate(client, "document.activeElement === document.querySelector('.train-button')"),
    true,
    `${label} training control lost focus before keyboard activation`,
  );
  await dispatchKey(client, { key: " ", code: "Space", windowsVirtualKeyCode: 32 });
}

function findObservedTransition(trace, marker, transition, stable, label) {
  const transitionIndex = trace.findIndex((entry, index) => index >= marker
    && entry.label === transition.label
    && entry.icon === "…"
    && entry.status === transition.status);
  assert.ok(transitionIndex >= marker, `${label} never observed ${transition.label}`);
  const transitionEntries = trace.slice(transitionIndex).filter((entry) => entry.label === transition.label);
  assert.ok(transitionEntries.length > 0, `${label} did not retain a ${transition.label} observation`);
  for (const entry of transitionEntries) {
    assert.equal(entry.buttonCount, 1, `${label} duplicated the CTA during ${transition.label}`);
    assert.equal(entry.nativeTag, "BUTTON", `${label} lost button semantics during ${transition.label}`);
    assert.equal(entry.disabled, true, `${label} left ${transition.label} enabled`);
  }
  const stableIndex = trace.findIndex((entry, index) => index > transitionIndex
    && entry.label === stable.label
    && entry.disabled === false
    && entry.status === stable.status);
  assert.ok(stableIndex > transitionIndex, `${label} reached ${stable.label} before ${transition.label}`);
}

async function measureEnabledControl(client) {
  return evaluate(client, `(() => {
    const button = document.querySelector('.train-button');
    const label = button?.querySelector('strong');
    const detail = button?.querySelector('small');
    const icon = button?.querySelector('.train-icon');
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const trainingActionPattern = /^(?:START TRAINING|PAUSE TRAINING|RESUME TRAINING|RESUME WITH [0-9]+ CHANGES?|TRAIN THIS LEVEL|LOADING ENGINE(?:…|[.][.][.])?|ENGINE UNAVAILABLE|UPDATING FLOOR(?:…|[.][.][.])?|PAUSING(?:…|[.][.][.])?|APPLYING SETTINGS(?:…|[.][.][.])?)$/i;
    const parseColor = (value) => {
      const values = value.match(/[\\d.]+/g)?.map(Number) ?? [];
      if (values.length < 3) throw new Error('Could not parse computed color: ' + value);
      return { channels: values.slice(0, 3), alpha: values[3] ?? 1 };
    };
    const composite = (foreground, background, opacity) => foreground.map(
      (channel, index) => channel * opacity + background[index] * (1 - opacity),
    );
    const luminance = (color) => color
      .map((channel) => channel / 255)
      .map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
      .reduce((total, channel, index) => total + channel * [.2126, .7152, .0722][index], 0);
    const contrast = (foreground, background) => (
      (Math.max(luminance(foreground), luminance(background)) + .05)
      / (Math.min(luminance(foreground), luminance(background)) + .05)
    );
    const buttonStyle = getComputedStyle(button);
    const background = parseColor(buttonStyle.backgroundColor).channels;
    const effectiveColor = (element, property = 'color') => {
      const style = getComputedStyle(element);
      const color = parseColor(style[property]);
      return composite(color.channels, background, color.alpha * Number(style.opacity));
    };
    return {
      label: label?.textContent?.trim() ?? null,
      detail: detail?.textContent?.trim() ?? null,
      icon: icon?.textContent?.trim() ?? null,
      trainingActionButtonCount: [...document.querySelectorAll('button')].filter((candidate) => trainingActionPattern.test(
        (candidate.querySelector('strong')?.textContent ?? candidate.textContent ?? '').trim(),
      )).length,
      className: button?.className ?? null,
      disabled: button?.disabled ?? null,
      focused: document.activeElement === button,
      focusVisible: button?.matches(':focus-visible') ?? false,
      status: document.querySelector('.topbar-status')?.textContent?.trim() ?? null,
      theme: document.documentElement.dataset.theme ?? null,
      scrollTop: document.scrollingElement?.scrollTop ?? -1,
      width: rect.width,
      height: rect.height,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      hitTarget: hit === button || hit?.closest('.train-button') === button,
      labelContrast: contrast(effectiveColor(label), background),
      detailContrast: contrast(effectiveColor(detail), background),
      iconContrast: contrast(effectiveColor(icon, 'borderTopColor'), background),
    };
  })()`);
}

function assertEnabledControl(measurement, expected, label) {
  assert.equal(measurement.label, expected.label, `${label} used the wrong CTA label`);
  assert.equal(measurement.detail, expected.detail, `${label} used the wrong CTA detail`);
  assert.equal(measurement.icon, expected.icon, `${label} used the wrong CTA icon`);
  assert.equal(measurement.status, expected.status, `${label} used the wrong training status`);
  assert.equal(measurement.theme, expected.theme, `${label} changed the selected theme`);
  assert.equal(measurement.disabled, false, `${label} CTA is unexpectedly disabled`);
  assert.equal(measurement.trainingActionButtonCount, 1, `${label} rendered a competing training action`);
  assert.equal(measurement.focused, true, `${label} moved keyboard focus away from the CTA`);
  assert.equal(measurement.focusVisible, true, `${label} lost visible keyboard focus`);
  assert.equal(measurement.scrollTop, 0, `${label} required page scrolling`);
  assert.ok(measurement.width >= 44 && measurement.height >= 44, `${label} CTA is smaller than 44px`);
  assert.ok(measurement.left >= 0 && measurement.right <= expected.viewport.width, `${label} CTA is horizontally clipped`);
  assert.ok(measurement.top >= 0 && measurement.bottom <= expected.viewport.height, `${label} CTA is outside the first viewport`);
  assert.equal(measurement.hitTarget, true, `${label} CTA is covered at its center point`);
  assert.ok(measurement.labelContrast >= 4.5, `${label} label contrast fell below AA: ${measurement.labelContrast}`);
  assert.ok(measurement.detailContrast >= 4.5, `${label} detail contrast fell below AA: ${measurement.detailContrast}`);
  if (expected.requireIconContrast) {
    assert.ok(measurement.iconContrast >= 3, `${label} icon border contrast fell below the UI minimum: ${measurement.iconContrast}`);
  }
}

async function inspectMatrixCase(debugPort, viewport, theme) {
  const caseLabel = `${viewport.name} ${theme}`;
  const stacked = viewport.width <= 900;
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" }).then((response) => response.json());
  const client = new CdpClient(target.webSocketDebuggerUrl);
  try {
    await client.send("Runtime.enable");
    await client.send("Page.enable");
    await client.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
    await client.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `localStorage.setItem("train-a-robot-theme", ${JSON.stringify(theme)});`,
    });
    await client.send("Page.addScriptToEvaluateOnNewDocument", { source: trainingControlObserverSource });
    await client.send("Page.navigate", { url: appUrl });
    const placementSelector = stacked ? ".stage-column" : ".control-panel";
    await waitFor(
      client,
      `document.readyState === 'complete'
        && Boolean(document.querySelector('.train-button')?.closest(${JSON.stringify(placementSelector)}))`,
      `${caseLabel} responsive CTA placement`,
    );
    await waitFor(
      client,
      `document.querySelector('.train-button')?.disabled === false
        && document.querySelector('.train-button strong')?.textContent?.trim() === 'START TRAINING'`,
      `${caseLabel} ready training control`,
      TRAINING_WAIT_ATTEMPTS,
    );

    const initialTrace = await evaluate(client, "globalThis.__trainingControlTrace");
    const loadingEntry = initialTrace.find((entry) => entry.buttonCount === 1
      && entry.nativeTag === "BUTTON"
      && entry.label === "LOADING ENGINE…"
      && entry.detail === "Preparing the local simulation"
      && entry.icon === "…"
      && entry.disabled === true
      && entry.status === "LOADING ENGINE"
      && entry.theme === theme);
    assert.ok(loadingEntry, `${caseLabel} did not observe the initial disabled loading state`);

    await selectTheme(client, theme, viewport.name);
    await evaluate(client, `(() => {
      document.scrollingElement.scrollTop = 0;
      const panel = document.querySelector('.control-panel');
      if (panel) panel.scrollTop = 0;
    })()`);
    const geometry = await evaluate(client, `(() => {
      const button = document.querySelector('.train-button');
      const section = document.querySelector('#training-controls');
      const heading = document.querySelector('.stage-heading');
      const status = document.querySelector('.simulator-status-row');
      const panel = document.querySelector('.control-panel');
      const slot = document.querySelector('.mobile-training-action-slot');
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        buttonCount: document.querySelectorAll('.train-button').length,
        trainingActionButtonCount: [...document.querySelectorAll('button')].filter((candidate) => /^(?:START TRAINING|PAUSE TRAINING|RESUME TRAINING|RESUME WITH [0-9]+ CHANGES?|TRAIN THIS LEVEL|LOADING ENGINE(?:…|[.][.][.])?|ENGINE UNAVAILABLE|UPDATING FLOOR(?:…|[.][.][.])?|PAUSING(?:…|[.][.][.])?|APPLYING SETTINGS(?:…|[.][.][.])?)$/i.test(
          (candidate.querySelector('strong')?.textContent ?? candidate.textContent ?? '').trim(),
        )).length,
        sectionCount: document.querySelectorAll('#training-controls').length,
        feedbackCount: document.querySelectorAll('#training-controls > .primary-training-feedback').length,
        nativeTag: button.tagName,
        scrollTop: document.scrollingElement.scrollTop,
        width: rect.width,
        height: rect.height,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        hitTarget: hit === button || hit?.closest('.train-button') === button,
        inStage: Boolean(button.closest('.stage-column')),
        inPanel: Boolean(button.closest('.control-panel')),
        mobileDirectSlot: section?.parentElement === slot && slot?.parentElement?.classList.contains('stage-column'),
        desktopDirectPanel: section?.parentElement === panel,
        followsHeading: Boolean(heading && section && (heading.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING)),
        precedesStatus: Boolean(section && status && (section.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING)),
      };
    })()`);
    assert.equal(geometry.buttonCount, 1, `${caseLabel} must render one native CTA`);
    assert.equal(geometry.trainingActionButtonCount, 1, `${caseLabel} rendered a competing training action`);
    assert.equal(geometry.sectionCount, 1, `${caseLabel} duplicated the training-control region`);
    assert.equal(geometry.feedbackCount, 1, `${caseLabel} duplicated the training feedback`);
    assert.equal(geometry.nativeTag, "BUTTON", `${caseLabel} CTA lost native button semantics`);
    assert.equal(geometry.scrollTop, 0, `${caseLabel} first-viewport proof started after page scrolling`);
    assert.ok(geometry.width >= 44 && geometry.height >= 44, `${caseLabel} CTA is smaller than 44px`);
    assert.ok(geometry.left >= 0 && geometry.right <= viewport.width, `${caseLabel} CTA is horizontally clipped`);
    assert.ok(geometry.top >= 0 && geometry.bottom <= viewport.height, `${caseLabel} CTA is outside the first viewport`);
    assert.equal(geometry.hitTarget, true, `${caseLabel} CTA is covered at its center point`);
    assert.equal(geometry.inStage, stacked, `${caseLabel} CTA used the wrong stage placement`);
    assert.equal(geometry.inPanel, !stacked, `${caseLabel} CTA used the wrong panel placement`);
    if (stacked) {
      assert.equal(geometry.mobileDirectSlot, true, `${caseLabel} CTA is not in the mobile stage slot`);
      assert.equal(geometry.followsHeading, true, `${caseLabel} CTA must follow the stage heading`);
      assert.equal(geometry.precedesStatus, true, `${caseLabel} CTA must precede simulator status`);
    } else {
      assert.equal(geometry.desktopDirectPanel, true, `${caseLabel} CTA is not a direct control-panel child`);
    }

    await focusTrainingControlFromKeyboard(client, caseLabel);
    await proveResponsiveFocusRoundTrip(client, viewport, caseLabel);
    const start = await measureEnabledControl(client);
    assertEnabledControl(start, {
      label: "START TRAINING",
      detail: "Runs locally in your browser · nothing is uploaded",
      icon: "▶",
      status: "SIMULATION READY",
      theme,
      viewport,
    }, `${caseLabel} Start`);

    const startMarker = (await evaluate(client, "globalThis.__trainingControlTrace.length"));
    await activateFocusedTrainingControl(client, `${caseLabel} Start`);
    await waitFor(
      client,
      `document.querySelector('.train-button')?.classList.contains('running')
        && document.querySelector('.train-button')?.disabled === false
        && document.querySelector('.train-button strong')?.textContent?.trim() === 'PAUSE TRAINING'`,
      `${caseLabel} running training control`,
      TRAINING_WAIT_ATTEMPTS,
    );
    const afterStartTrace = await evaluate(client, "globalThis.__trainingControlTrace");
    findObservedTransition(
      afterStartTrace,
      startMarker,
      { label: "APPLYING SETTINGS…", status: "APPLYING SETTINGS" },
      { label: "PAUSE TRAINING", status: "TRAINING LOCALLY" },
      `${caseLabel} Start`,
    );
    const pause = await measureEnabledControl(client);
    assert.ok(pause.className.split(/\s+/).includes("running"), `${caseLabel} Pause lost its running state class`);
    assertEnabledControl(pause, {
      label: "PAUSE TRAINING",
      detail: "Pausing keeps everything it has learned",
      icon: "Ⅱ",
      status: "TRAINING LOCALLY",
      theme,
      viewport,
    }, `${caseLabel} Pause`);

    const pauseMarker = (await evaluate(client, "globalThis.__trainingControlTrace.length"));
    await activateFocusedTrainingControl(client, `${caseLabel} Pause`);
    await waitFor(
      client,
      `document.querySelector('.train-button')?.classList.contains('paused')
        && document.querySelector('.train-button')?.disabled === false
        && document.querySelector('.train-button strong')?.textContent?.trim() === 'RESUME TRAINING'
        && document.querySelector('#training-controls .paused-policy-note:not([role]) strong')?.textContent?.trim() === 'PAUSED · POLICY PRESERVED'`,
      `${caseLabel} paused training control`,
      TRAINING_WAIT_ATTEMPTS,
    );
    const afterPauseTrace = await evaluate(client, "globalThis.__trainingControlTrace");
    findObservedTransition(
      afterPauseTrace,
      pauseMarker,
      { label: "PAUSING…", status: "PAUSING TRAINING" },
      { label: "RESUME TRAINING", status: "POLICY PAUSED" },
      `${caseLabel} Pause`,
    );
    const pausedNote = await evaluate(client, `(() => ({
      strong: document.querySelector('#training-controls .paused-policy-note:not([role]) strong')?.textContent?.trim(),
      small: document.querySelector('#training-controls .paused-policy-note:not([role]) small')?.textContent?.trim(),
    }))()`);
    assert.equal(pausedNote.strong, "PAUSED · POLICY PRESERVED", `${caseLabel} lost its preserved-policy note`);
    assert.match(pausedNote.small ?? "", /^Episode \d+ · config v\d+$/, `${caseLabel} preserved-policy note lost its episode/config context`);
    const resume = await measureEnabledControl(client);
    assert.ok(resume.className.split(/\s+/).includes("paused"), `${caseLabel} Resume lost its paused state class`);
    assertEnabledControl(resume, {
      label: "RESUME TRAINING",
      detail: "Continue from the current policy",
      icon: "▶",
      status: "POLICY PAUSED",
      theme,
      viewport,
      requireIconContrast: true,
    }, `${caseLabel} Resume`);

    const resumeMarker = (await evaluate(client, "globalThis.__trainingControlTrace.length"));
    await activateFocusedTrainingControl(client, `${caseLabel} Resume`);
    await waitFor(
      client,
      `document.querySelector('.train-button')?.classList.contains('running')
        && document.querySelector('.train-button')?.disabled === false
        && document.querySelector('.train-button strong')?.textContent?.trim() === 'PAUSE TRAINING'`,
      `${caseLabel} resumed training control`,
      TRAINING_WAIT_ATTEMPTS,
    );
    const finalTrace = await evaluate(client, "globalThis.__trainingControlTrace");
    findObservedTransition(
      finalTrace,
      resumeMarker,
      { label: "APPLYING SETTINGS…", status: "APPLYING SETTINGS" },
      { label: "PAUSE TRAINING", status: "TRAINING LOCALLY" },
      `${caseLabel} Resume`,
    );
    assert.equal(
      await evaluate(client, "document.activeElement === document.querySelector('.train-button')"),
      true,
      `${caseLabel} Resume did not return focus to the running CTA`,
    );
    for (const entry of finalTrace.filter((candidate) => candidate.buttonCount > 0)) {
      assert.equal(entry.buttonCount, 1, `${caseLabel} rendered competing training CTAs`);
      assert.equal(entry.trainingActionButtonCount, 1, `${caseLabel} rendered a competing training action`);
      assert.equal(entry.sectionCount, 1, `${caseLabel} rendered competing training-control regions`);
      assert.equal(entry.feedbackCount, 1, `${caseLabel} rendered competing training feedback regions`);
      assert.equal(entry.nativeTag, "BUTTON", `${caseLabel} rendered a non-button CTA`);
    }
    const screenshot = await client.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    assert.ok(screenshot.data.length > 5_000, `${caseLabel} screenshot was empty`);
    return {
      geometry,
      start,
      pause,
      resume,
      observedStates: finalTrace.length,
      screenshotBytes: screenshot.data.length,
    };
  } finally {
    await client.send("Page.close").catch(() => {});
    client.close();
  }
}

if (!suppliedAppUrl) await startBuiltServer();
await waitForApp();
const profile = await mkdtemp(join(tmpdir(), "train-a-robot-paused-control-"));
const browser = spawn(await chromiumExecutable(), [
  "--headless=new", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });

try {
  const browserUrl = new URL(await waitForDevTools(browser));
  const results = {};
  for (const viewport of viewports) {
    results[viewport.name] = {};
    for (const theme of themes) {
      results[viewport.name][theme] = await inspectMatrixCase(browserUrl.port, viewport, theme);
    }
  }
  console.log("paused training control smoke passed", JSON.stringify(results));
} finally {
  await stopBrowser(browser);
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  await stopBuiltServer();
}
