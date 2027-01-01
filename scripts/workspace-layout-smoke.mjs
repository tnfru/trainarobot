import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const appUrl = process.env.LAYOUT_SMOKE_URL ?? "http://127.0.0.1:3000/lab";
const viewports = [
  { name: "qhd", width: 2560, height: 1440 },
  { name: "fit-edge", width: 1440, height: 1000 },
  { name: "full-hd", width: 1920, height: 1080 },
  { name: "short-desktop", width: 1440, height: 900 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "mobile", width: 390, height: 844 },
];
const breakpointViewports = [
  { name: "stacked-edge", width: 900, height: 900 },
  { name: "desktop-edge", width: 901, height: 900 },
];
// The lab's only legal navigation (#43) must stay visible, on screen and tappable on portrait phones and tablets (#70),
// before and after training (the reset button only appears once a run started). Phones keep the 44 px targets of #43;
// tablets need the WCAG 2.5.8 minimum of 24 px.
const topbarLegalViewports = [
  { name: "phone-320", width: 320, height: 568, minLinkHeight: 44 },
  { name: "phone-360", width: 360, height: 740, minLinkHeight: 44 },
  { name: "phone-390", width: 390, height: 844, minLinkHeight: 44 },
  { name: "phone-421", width: 421, height: 900, minLinkHeight: 44 },
  { name: "phone-540", width: 540, height: 900, minLinkHeight: 44 },
  { name: "phone-600", width: 600, height: 900, minLinkHeight: 44 },
  { name: "tablet-601", width: 601, height: 960, minLinkHeight: 24 },
  { name: "tablet-700", width: 700, height: 1000, minLinkHeight: 24 },
  { name: "tablet-820", width: 820, height: 1180, minLinkHeight: 24 },
  { name: "tablet-900", width: 900, height: 1200, minLinkHeight: 24 },
];
const rewardChartViewports = [
  { name: "narrow-mobile", width: 320, height: 568 },
  { name: "mobile", width: 390, height: 844 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "desktop", width: 1440, height: 900 },
];

async function waitForApp() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(appUrl);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Layout smoke could not reach ${appUrl}`);
}

async function chromiumExecutable() {
  const candidates = [
    process.env.CHROMIUM_BIN,
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {}
  }
  throw new Error("Layout smoke requires Chromium; set CHROMIUM_BIN to its executable");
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

async function stopBrowser(browser) {
  if (browser.exitCode !== null || browser.signalCode !== null) return;
  await new Promise((resolve) => {
    const timeout = setTimeout(() => browser.kill("SIGKILL"), 3_000);
    browser.once("exit", () => { clearTimeout(timeout); resolve(); });
    browser.kill("SIGTERM");
  });
}

class CdpClient {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.socket = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      this.socket.addEventListener("open", resolve, { once: true });
      this.socket.addEventListener("error", reject, { once: true });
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
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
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

async function waitFor(client, expression, description) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (await evaluate(client, expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function selectMode(client, mode) {
  const found = await evaluate(client, `(() => {
    const button = [...document.querySelectorAll('.workspace-tabs [role="tab"]')].find((item) => item.textContent === ${JSON.stringify(mode)});
    button?.click();
    return Boolean(button);
  })()`);
  assert.equal(found, true, `${mode} workspace tab is missing`);
  await waitFor(client, `document.querySelector('.workspace-tabs [role="tab"][aria-selected="true"]')?.textContent === ${JSON.stringify(mode)}`, `${mode} workspace`);
}

async function selectChallenge(client, name) {
  const challengeExpression = `[...document.querySelectorAll('.level-card')].find((item) => item.querySelector('strong')?.textContent === ${JSON.stringify(name)})`;
  await waitFor(client, `!(${challengeExpression})?.disabled`, `${name} challenge control`);
  const found = await evaluate(client, `(() => {
    const button = ${challengeExpression};
    button?.scrollIntoView({ block: "nearest", inline: "nearest" });
    button?.click();
    return Boolean(button);
  })()`);
  assert.equal(found, true, `${name} challenge is missing`);
  await waitFor(client, `(${challengeExpression})?.classList.contains('active')`, `${name} challenge`);
  await waitFor(client, `!(${challengeExpression})?.disabled`, `${name} challenge transaction`);
  const reachable = await evaluate(client, `(() => {
    const rect = (${challengeExpression})?.getBoundingClientRect();
    return Boolean(rect && rect.width > 0 && rect.height > 0
      && rect.left >= -1 && rect.right <= innerWidth + 1
      && rect.top < innerHeight && rect.bottom > 0);
  })()`);
  assert.equal(reachable, true, `${name} challenge is not reachable in the viewport`);
}

async function inspectOfficeThemes(client, viewport) {
  const results = {};
  for (const theme of ["LIGHT", "DARK"]) {
    const selected = await evaluate(client, `(() => {
      const button = [...document.querySelectorAll('.theme-control button')].find((item) => item.textContent === ${JSON.stringify(theme)});
      button?.click();
      return Boolean(button);
    })()`);
    assert.equal(selected, true, `${theme} theme control is missing`);
    await waitFor(client, `document.documentElement.dataset.theme === ${JSON.stringify(theme.toLowerCase())}`, `${theme} theme`);
    results[theme.toLowerCase()] = {};
    for (const challenge of ["Office Floor", "Office Rush", "Switchbacks"]) {
      await selectChallenge(client, challenge);
      await waitFor(client, "document.querySelector('.arena-canvas')?.width > 0 && document.querySelector('.arena-canvas')?.height > 0", `${challenge} canvas`);
      const measurement = await evaluate(client, `(() => {
        const canvas = document.querySelector('.arena-canvas');
        const arena = document.querySelector('.arena');
        const canvasRect = canvas.getBoundingClientRect();
        const arenaRect = arena.getBoundingClientRect();
        return {
          theme: document.documentElement.dataset.theme,
          width: canvasRect.width,
          height: canvasRect.height,
          bufferWidth: canvas.width,
          bufferHeight: canvas.height,
          contained: canvasRect.left >= arenaRect.left - 1 && canvasRect.top >= arenaRect.top - 1
            && canvasRect.right <= arenaRect.right + 1 && canvasRect.bottom <= arenaRect.bottom + 1,
        };
      })()`);
      assert.equal(measurement.theme, theme.toLowerCase(), `${viewport.name} ${challenge} changed the selected theme`);
      assert.ok(measurement.width > 0 && measurement.height > 0 && measurement.bufferWidth > 0 && measurement.bufferHeight > 0, `${viewport.name} ${challenge} did not render its canvas`);
      assert.equal(measurement.contained, true, `${viewport.name} ${challenge} canvas escaped the responsive arena`);
      const screenshot = await client.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      assert.ok(screenshot.data.length > 5_000, `${viewport.name} ${theme} ${challenge} screenshot was empty`);
      const arenaImage = await evaluate(client, "document.querySelector('.arena-canvas').toDataURL('image/png')");
      const pixelHash = createHash("sha256").update(arenaImage).digest("hex");
      results[theme.toLowerCase()][challenge] = { ...measurement, screenshotBytes: screenshot.data.length, pixelHash };
    }
  }
  assert.equal(new Set(Object.values(results.light).map(({ pixelHash }) => pixelHash)).size, 3, `${viewport.name} light challenge previews lost topology separation`);
  assert.equal(new Set(Object.values(results.dark).map(({ pixelHash }) => pixelHash)).size, 3, `${viewport.name} dark challenge previews lost topology separation`);
  assert.notEqual(results.light["Office Floor"].pixelHash, results.dark["Office Floor"].pixelHash, `${viewport.name} Office Floor ignored the selected theme`);
  assert.notEqual(results.light["Office Rush"].pixelHash, results.dark["Office Rush"].pixelHash, `${viewport.name} Office Rush ignored the selected theme`);
  assert.notEqual(results.light.Switchbacks.pixelHash, results.dark.Switchbacks.pixelHash, `${viewport.name} Switchbacks ignored the selected theme`);
  return results;
}

async function measure(client) {
  return evaluate(client, `(() => {
    const panel = document.querySelector('.control-panel');
    const visiblePanel = document.querySelector('.workspace-panel:not([hidden])');
    const panelRect = panel.getBoundingClientRect();
    const contentRect = visiblePanel.getBoundingClientRect();
    const contentBottom = contentRect.bottom + panel.scrollTop - panelRect.top - panel.clientTop;
    const scrollingElement = document.scrollingElement;
    return {
      mode: panel.dataset.workspaceMode,
      legalNavCount: document.querySelectorAll('.dojo-shell .site-legal-links').length,
      legalRoutes: [...document.querySelectorAll('.dojo-shell .site-legal-links a')].map((link) => link.getAttribute('href')),
      panelOverflow: panel.scrollHeight - panel.clientHeight,
      expectedPanelOverflow: Math.max(0, Math.ceil(contentBottom - panel.clientHeight)),
      panelScrollTop: panel.scrollTop,
      bodyOverflow: scrollingElement.scrollHeight - scrollingElement.clientHeight,
      bodyScrollTop: scrollingElement.scrollTop,
    };
  })()`);
}

async function proveScrollable(client, measurement, label) {
  await evaluate(client, `(() => {
    const panel = document.querySelector('.control-panel');
    panel.scrollTop = panel.scrollHeight;
    document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight;
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const afterScroll = await measure(client);
  if (measurement.panelOverflow > 1) {
    assert.ok(afterScroll.panelScrollTop >= measurement.panelOverflow - 1, `${label} panel cannot reach its real overflow`);
  } else {
    assert.ok(measurement.bodyOverflow > 1, `${label} content neither fits nor provides page scrolling`);
    assert.ok(afterScroll.bodyScrollTop >= measurement.bodyOverflow - 1, `${label} page cannot reach its real overflow`);
  }
  await evaluate(client, `(() => {
    document.querySelector('.control-panel').scrollTop = 0;
    document.scrollingElement.scrollTop = 0;
  })()`);
}

async function inspectTrainingAction(client, viewport) {
  const stacked = viewport.width <= 900;
  await waitFor(
    client,
    `Boolean(document.querySelector('.train-button')?.closest(${JSON.stringify(stacked ? ".stage-column" : ".control-panel")}))`,
    `${viewport.name} training control placement`,
  );
  await evaluate(client, "document.scrollingElement.scrollTop = 0");
  const measurement = await evaluate(client, `(() => {
    const button = document.querySelector('.train-button');
    const section = document.querySelector('#training-controls');
    const rect = button.getBoundingClientRect();
    const headingRect = document.querySelector('.stage-heading').getBoundingClientRect();
    const statusRect = document.querySelector('.simulator-status-row').getBoundingClientRect();
    // The panel is a rail on the full-viewport stage (#52); the floor stays clear of it.
    const floorRect = document.querySelector('.arena-viewport').getBoundingClientRect();
    const panelRect = document.querySelector('.control-panel').getBoundingClientRect();
    const centerTarget = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return {
      buttonCount: document.querySelectorAll('.train-button').length,
      sectionCount: document.querySelectorAll('#training-controls').length,
      feedbackCount: document.querySelectorAll('.primary-training-feedback').length,
      nativeButton: button.tagName,
      disabled: button.disabled,
      position: getComputedStyle(button).position,
      scrollTop: document.scrollingElement.scrollTop,
      width: rect.width,
      height: rect.height,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      hitTarget: centerTarget === button || centerTarget?.closest('.train-button') === button,
      inStage: Boolean(button.closest('.stage-column')),
      inPanel: Boolean(button.closest('.control-panel')),
      followsHeading: Boolean(headingRect.bottom <= rect.top),
      precedesStatus: Boolean(rect.bottom <= statusRect.top),
      floorRight: floorRect.right,
      panelLeft: panelRect.left,
    };
  })()`);
  assert.equal(measurement.buttonCount, 1, `${viewport.name} must render exactly one training button`);
  assert.equal(measurement.sectionCount, 1, `${viewport.name} must render exactly one training-control region`);
  assert.equal(measurement.feedbackCount, 1, `${viewport.name} must render exactly one training feedback region`);
  assert.equal(measurement.nativeButton, "BUTTON", `${viewport.name} training control lost native button semantics`);
  assert.equal(measurement.disabled, false, `${viewport.name} training control did not become ready`);
  assert.equal(measurement.position, "static", `${viewport.name} training control must stay in document flow`);
  assert.equal(measurement.scrollTop, 0, `${viewport.name} training-control proof must start at the top of the page`);
  assert.ok(measurement.width >= 44 && measurement.height >= 44, `${viewport.name} training control is smaller than 44px`);
  assert.ok(measurement.left >= 0 && measurement.right <= viewport.width, `${viewport.name} training control is horizontally clipped`);
  assert.ok(measurement.top >= 0 && measurement.bottom <= viewport.height, `${viewport.name} training control is outside the first viewport`);
  assert.equal(measurement.hitTarget, true, `${viewport.name} training control is covered at its center point`);
  assert.equal(measurement.inStage, stacked, `${viewport.name} training control used the wrong responsive slot`);
  assert.equal(measurement.inPanel, !stacked, `${viewport.name} training control used the wrong responsive slot`);
  if (stacked) {
    assert.equal(measurement.followsHeading, true, `${viewport.name} training control must follow the stage heading`);
    assert.equal(measurement.precedesStatus, true, `${viewport.name} training control must precede simulator status`);
  } else {
    assert.ok(measurement.floorRight <= measurement.panelLeft, `${viewport.name} desktop panel covers the arena floor`);
  }
  return measurement;
}

async function inspectBreakpointViewport(debugPort, viewport) {
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(appUrl)}`, { method: "PUT" }).then((response) => response.json());
  const client = new CdpClient(target.webSocketDebuggerUrl);
  try {
    await client.send("Runtime.enable");
    await client.send("Page.enable");
    await client.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
    await client.send("Page.navigate", { url: appUrl });
    await waitFor(client, "document.readyState === 'complete' && !document.querySelector('.train-button')?.disabled", `${viewport.name} ready training control`);
    return await inspectTrainingAction(client, viewport);
  } finally {
    await client.send("Page.close").catch(() => {});
    client.close();
  }
}

async function inspectViewport(debugPort, viewport) {
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(appUrl)}`, { method: "PUT" }).then((response) => response.json());
  const client = new CdpClient(target.webSocketDebuggerUrl);
  try {
    await client.send("Runtime.enable");
    await client.send("Page.enable");
    await client.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.mobile ?? false });
    await client.send("Page.navigate", { url: appUrl });
    await waitFor(client, "document.readyState === 'complete' && Boolean(document.querySelector('.control-panel'))", "workspace page");
    await waitFor(client, "!document.querySelector('.topbar-status')?.textContent.includes('LOADING ENGINE')", "hydrated workspace controls");
    const trainingAction = await inspectTrainingAction(client, viewport);
    const leaderboardEntry = await evaluate(client, `(() => { const button = document.querySelector('.leaderboard-trigger'); const rect = button?.getBoundingClientRect(); return { found: Boolean(button), visible: Boolean(rect && rect.top >= 0 && rect.bottom <= window.innerHeight), beforeFold: Boolean(rect && rect.top < window.innerHeight) }; })()`);
    assert.equal(leaderboardEntry.found, true, `${viewport.name} leaderboard entry is missing`);
    assert.equal(leaderboardEntry.visible, true, `${viewport.name} leaderboard entry requires page scrolling`);
    await evaluate(client, "document.querySelector('.leaderboard-trigger')?.click()");
    await waitFor(client, "Boolean(document.querySelector('[role=dialog][aria-labelledby=leaderboard-title]'))", "leaderboard dialog");
    await waitFor(client, "document.activeElement?.getAttribute('aria-label') === 'Close my best runs'", "leaderboard dialog focus");
    assert.equal(await evaluate(client, "document.activeElement?.getAttribute('aria-label') === 'Close my best runs'"), true, `${viewport.name} leaderboard dialog does not move focus to close`);
    await evaluate(client, "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }))");
    assert.equal(await evaluate(client, `(() => {
      const dialog = document.querySelector('[role=dialog][aria-labelledby=leaderboard-title]');
      const focusable = [...dialog?.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])') ?? []];
      return dialog?.contains(document.activeElement) && document.activeElement === focusable.at(-1);
    })()`), true, `${viewport.name} leaderboard dialog does not trap reverse focus`);
    assert.equal(await evaluate(client, "document.querySelector('#leaderboard-level')?.value === '2'"), true, `${viewport.name} leaderboard must default to the active level`);
    assert.deepEqual(await evaluate(client, "[...document.querySelector('#leaderboard-level')?.options ?? []].map((option) => option.value)"), ["1", "2", "3", "4", "5", "6", "7"], `${viewport.name} leaderboard must browse every built-in level`);
    await evaluate(client, "(() => { const select = document.querySelector('#leaderboard-level'); if (!select) return; select.value = '1'; select.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await waitFor(client, "document.querySelector('#leaderboard-level')?.value === '1'", "leaderboard level browse");
    await evaluate(client, "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await waitFor(client, "!document.querySelector('[role=dialog][aria-labelledby=leaderboard-title]')", "leaderboard dialog close");
    assert.equal(await evaluate(client, "document.activeElement?.classList.contains('leaderboard-trigger')"), true, `${viewport.name} leaderboard close does not restore trigger focus`);
    await evaluate(client, "document.querySelector('.leaderboard-trigger')?.click()");
    await waitFor(client, "Boolean(document.querySelector('[role=dialog][aria-labelledby=leaderboard-title]'))", "leaderboard dialog reopen");
    await evaluate(client, "document.querySelector('.leaderboard-close')?.click()");
    await waitFor(client, "!document.querySelector('[role=dialog][aria-labelledby=leaderboard-title]')", "leaderboard explicit close");
    assert.equal(await evaluate(client, "document.activeElement?.classList.contains('leaderboard-trigger')"), true, `${viewport.name} leaderboard explicit close does not restore trigger focus`);
    await evaluate(client, "document.querySelector('.leaderboard-trigger')?.click()");
    await waitFor(client, "Boolean(document.querySelector('[role=dialog][aria-labelledby=leaderboard-title]'))", "leaderboard dialog backdrop test");
    await evaluate(client, "document.querySelector('.leaderboard-backdrop')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))");
    await waitFor(client, "!document.querySelector('[role=dialog][aria-labelledby=leaderboard-title]')", "leaderboard backdrop close");

    await selectMode(client, "TRAIN");
    const train = await measure(client);
    assert.equal(train.legalNavCount, 1, `${viewport.name} duplicates the global legal navigation`);
    assert.deepEqual(train.legalRoutes, ["https://github.com/tnfru/trainarobot/issues", "https://lars.ai/en/imprint", "/datenschutz/"], `${viewport.name} changed the legal routes`);
    assert.ok(Math.abs(train.panelOverflow - train.expectedPanelOverflow) <= 1, `${viewport.name} TRAIN scroll includes decorative empty space`);
    if (train.expectedPanelOverflow > 1 || train.bodyOverflow > 1) await proveScrollable(client, train, `${viewport.name} TRAIN`);
    const officeThemes = await inspectOfficeThemes(client, viewport);

    await selectMode(client, "TUNE");
    const tune = await measure(client);
    if (tune.expectedPanelOverflow > 1 || tune.bodyOverflow > 1) await proveScrollable(client, tune, `${viewport.name} TUNE`);

    await selectMode(client, "TRAIN");
    await evaluate(client, "document.querySelector('.level-card.custom').click()");
    await waitFor(client, "document.querySelector('.level-card.custom')?.classList.contains('active')", "custom level");
    await selectMode(client, "BUILD");
    const build = await measure(client);
    if (build.expectedPanelOverflow > 1 || build.bodyOverflow > 1) await proveScrollable(client, build, `${viewport.name} BUILD`);

    return { trainingAction, train, tune, build, officeThemes };
  } finally {
    await client.send("Page.close").catch(() => {});
    client.close();
  }
}

async function measureTopbarLegalLinks(client, viewport, label) {
  const measurement = await evaluate(client, `(() => {
    const box = (element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const overlaps = (a, b) => a.width > 0 && b.width > 0 && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const topbar = document.querySelector('.dojo-shell .topbar');
    const links = [...document.querySelectorAll('.dojo-shell .topbar .site-legal-links a')];
    const others = [...topbar.querySelectorAll('.brand, .topbar-learn-link, .theme-control, .reset-slot, .topbar-status')].map(box);
    return {
      scrollWidth: document.documentElement.scrollWidth,
      topbar: box(topbar),
      links: links.map((link) => {
        const rect = box(link);
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return {
          href: link.getAttribute('href'),
          ...rect,
          visible: getComputedStyle(link).visibility === 'visible',
          hitTarget: Boolean(hit && link.contains(hit)),
          overlapsControl: others.some((other) => overlaps(rect, other)),
        };
      }),
    };
  })()`);
  assert.ok(measurement.scrollWidth <= viewport.width, `${label} lab scrolls horizontally (${measurement.scrollWidth}px wide)`);
  assert.deepEqual(measurement.links.map((link) => link.href), ["https://github.com/tnfru/trainarobot/issues", "https://lars.ai/en/imprint", "/datenschutz/"], `${label} changed the legal routes`);
  for (const link of measurement.links) {
    const linkLabel = `${label} legal link ${link.href}`;
    assert.ok(link.width > 0 && link.visible, `${linkLabel} is hidden`);
    assert.ok(link.height >= viewport.minLinkHeight, `${linkLabel} is shorter than ${viewport.minLinkHeight}px (${link.height}px)`);
    assert.ok(link.left >= 0 && link.right <= viewport.width && link.top >= 0 && link.bottom <= viewport.height, `${linkLabel} is outside the first viewport`);
    assert.ok(link.bottom <= measurement.topbar.bottom + 0.5, `${linkLabel} left the topbar`);
    assert.equal(link.overlapsControl, false, `${linkLabel} overlaps the brand or a topbar control`);
    assert.equal(link.hitTarget, true, `${linkLabel} is covered at its center point`);
  }
  return { scrollWidth: measurement.scrollWidth, topbarHeight: measurement.topbar.height };
}

async function inspectTopbarLegalLinks(debugPort) {
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(appUrl)}`, { method: "PUT" }).then((response) => response.json());
  const client = new CdpClient(target.webSocketDebuggerUrl);
  const results = { untrained: {}, trained: {} };
  const measureThemes = async (viewport, state) => {
    for (const theme of ["LIGHT", "DARK"]) {
      await evaluate(client, `([...document.querySelectorAll('.theme-control button')].find((item) => item.textContent === ${JSON.stringify(theme)}))?.click()`);
      await waitFor(client, `document.documentElement.dataset.theme === ${JSON.stringify(theme.toLowerCase())}`, `${viewport.name} ${theme} topbar theme`);
      results[state][`${viewport.name}-${theme.toLowerCase()}`] = await measureTopbarLegalLinks(client, viewport, `${viewport.name} ${state} ${theme}`);
    }
  };
  try {
    await client.send("Runtime.enable");
    await client.send("Page.enable");
    // screen.width, not innerWidth: mobile emulation widens innerWidth to a page that overflows.
    for (const viewport of topbarLegalViewports) {
      await client.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: true });
      await client.send("Page.navigate", { url: appUrl });
      await waitFor(client, `document.readyState === 'complete' && screen.width === ${viewport.width} && !document.querySelector('.topbar-status')?.textContent.includes('LOADING ENGINE')`, `${viewport.name} hydrated topbar`);
      await measureThemes(viewport, "untrained");
    }
    // A started run shows RESET POLICY in the topbar; pause it so the measurements see a still layout.
    await waitFor(client, "!document.querySelector('.train-button')?.disabled", "topbar training control");
    await evaluate(client, "document.querySelector('.train-button')?.click()");
    await waitFor(client, "Boolean(document.querySelector('.topbar .reset-button'))", "topbar reset button");
    await evaluate(client, "document.querySelector('.train-button')?.click()");
    await waitFor(client, "document.querySelector('.train-button strong')?.textContent?.includes('RESUME')", "paused topbar fixture");
    for (const viewport of topbarLegalViewports) {
      await client.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: true });
      await waitFor(client, `screen.width === ${viewport.width} && Boolean(document.querySelector('.topbar .reset-button'))`, `${viewport.name} trained topbar`);
      await measureThemes(viewport, "trained");
    }
    return results;
  } finally {
    await client.send("Page.close").catch(() => {});
    client.close();
  }
}

async function inspectRewardChartViewports(debugPort) {
  const initialViewport = rewardChartViewports[0];
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(appUrl)}`, { method: "PUT" }).then((response) => response.json());
  const client = new CdpClient(target.webSocketDebuggerUrl);
  try {
    await client.send("Runtime.enable");
    await client.send("Page.enable");
    await client.send("Emulation.setDeviceMetricsOverride", { width: initialViewport.width, height: initialViewport.height, deviceScaleFactor: 1, mobile: false });
    await client.send("Page.navigate", { url: appUrl });
    await waitFor(client, "document.readyState === 'complete' && !document.querySelector('.train-button')?.disabled", "reward-chart training control");
    await evaluate(client, "document.querySelector('.train-button')?.click()");
    for (let attempt = 0; attempt < 240; attempt += 1) {
      if (await evaluate(client, "document.querySelector('.reward-curve-trigger')?.disabled === false")) break;
      if (attempt === 239) throw new Error("Timed out waiting for reward-chart samples");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await evaluate(client, "document.querySelector('.train-button')?.click()");
    await waitFor(client, "document.querySelector('.train-button strong')?.textContent?.includes('RESUME')", "paused reward-chart fixture");

    const results = {};
    for (const viewport of rewardChartViewports) {
      await client.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
      await waitFor(client, `innerWidth === ${viewport.width} && innerHeight === ${viewport.height}`, `${viewport.name} reward-chart viewport`);
      await evaluate(client, "(() => { const trigger = document.querySelector('.reward-curve-trigger'); trigger?.focus(); trigger?.click(); })()");
      await waitFor(client, "Boolean(document.querySelector('[role=dialog][aria-labelledby=reward-chart-title]'))", `${viewport.name} reward-chart dialog`);
      await waitFor(client, "document.activeElement?.getAttribute('aria-label') === 'Close reward chart'", `${viewport.name} reward-chart focus`);

      const measurement = await evaluate(client, `(() => {
        const dialog = document.querySelector('[role=dialog][aria-labelledby=reward-chart-title]');
        const close = dialog?.querySelector('[aria-label="Close reward chart"]');
        const chart = dialog?.querySelector('.learning-curve');
        const bestLine = chart?.querySelector('.best-mean-line');
        const rect = dialog?.getBoundingClientRect();
        const closeRect = close?.getBoundingClientRect();
        return {
          bodyOverflow: document.body.style.overflow,
          closeHeight: closeRect?.height ?? 0,
          closeWidth: closeRect?.width ?? 0,
          contained: Boolean(rect && rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1),
          described: dialog?.getAttribute('aria-describedby') === 'reward-chart-description',
          description: dialog?.querySelector('#reward-chart-description')?.textContent ?? '',
          expanded: document.querySelector('.reward-curve-trigger')?.getAttribute('aria-expanded'),
          hasBestLine: Boolean(bestLine),
          hasLegend: dialog?.querySelector('.reward-chart-legend')?.textContent?.includes('SESSION BEST MEAN · REFERENCE') ?? false,
          horizontalOverflow: Math.max(0, (dialog?.scrollWidth ?? 0) - (dialog?.clientWidth ?? 0)),
          svgName: chart?.getAttribute('aria-label') ?? '',
          svgRole: chart?.getAttribute('role'),
        };
      })()`);
      assert.equal(measurement.bodyOverflow, "hidden", `${viewport.name} reward chart does not lock body scrolling`);
      assert.ok(measurement.closeHeight >= 44 && measurement.closeWidth >= 44, `${viewport.name} reward-chart close target is smaller than 44px`);
      assert.equal(measurement.contained, true, `${viewport.name} reward chart escapes the viewport`);
      assert.equal(measurement.described, true, `${viewport.name} reward chart is not linked to its local-reference explanation`);
      assert.match(measurement.description, /does not select or verify a policy checkpoint/i, `${viewport.name} reward chart implies that the best-mean line selects a checkpoint`);
      assert.equal(measurement.expanded, "true", `${viewport.name} reward-chart trigger does not expose open state`);
      assert.equal(measurement.hasBestLine, true, `${viewport.name} reward chart lost the session-best reference line`);
      assert.equal(measurement.hasLegend, true, `${viewport.name} reward chart lost the session-best reference legend`);
      assert.ok(measurement.horizontalOverflow <= 1, `${viewport.name} reward chart has horizontal overflow`);
      assert.match(measurement.svgName, /session-best mean reference/i, `${viewport.name} reward chart has no accessible best-mean description`);
      assert.equal(measurement.svgRole, "img", `${viewport.name} reward chart lost image semantics`);

      await evaluate(client, "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }))");
      assert.equal(await evaluate(client, "document.querySelector('[role=dialog][aria-labelledby=reward-chart-title]')?.contains(document.activeElement)"), true, `${viewport.name} reward chart does not trap reverse focus`);

      const themeStrokes = {};
      for (const theme of ["LIGHT", "DARK"]) {
        await evaluate(client, `([...document.querySelectorAll('.theme-control button')].find((item) => item.textContent === ${JSON.stringify(theme)}))?.click()`);
        await waitFor(client, `document.documentElement.dataset.theme === ${JSON.stringify(theme.toLowerCase())}`, `${viewport.name} ${theme} reward-chart theme`);
        themeStrokes[theme.toLowerCase()] = await evaluate(client, `(() => {
          const dialog = document.querySelector('[role=dialog][aria-labelledby=reward-chart-title]');
          const line = dialog?.querySelector('.best-mean-line');
          return { background: getComputedStyle(dialog).backgroundColor, stroke: getComputedStyle(line).stroke };
        })()`);
        assert.notEqual(themeStrokes[theme.toLowerCase()].stroke, themeStrokes[theme.toLowerCase()].background, `${viewport.name} ${theme} best-mean line blends into the dialog`);
        assert.notEqual(themeStrokes[theme.toLowerCase()].stroke, "none", `${viewport.name} ${theme} best-mean line is invisible`);
      }

      const closeMethod = viewport.name === "mobile"
        ? "document.querySelector('[aria-label=\"Close reward chart\"]')?.click()"
        : viewport.name === "tablet"
          ? "document.querySelector('.reward-chart-backdrop')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))"
          : "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))";
      await evaluate(client, closeMethod);
      await waitFor(client, "!document.querySelector('[role=dialog][aria-labelledby=reward-chart-title]')", `${viewport.name} reward-chart close`);
      await waitFor(client, "document.activeElement?.classList.contains('reward-curve-trigger')", `${viewport.name} reward-chart focus restoration`);
      assert.equal(await evaluate(client, "document.body.style.overflow"), "", `${viewport.name} reward chart does not restore body scrolling`);
      assert.equal(await evaluate(client, "document.querySelector('.reward-curve-trigger')?.getAttribute('aria-expanded')"), "false", `${viewport.name} reward-chart trigger keeps stale open state`);
      results[viewport.name] = { ...measurement, themeStrokes };
    }
    return results;
  } finally {
    await client.send("Page.close").catch(() => {});
    client.close();
  }
}

await waitForApp();
const profile = await mkdtemp(join(tmpdir(), "train-a-robot-layout-smoke-"));
const browser = spawn(await chromiumExecutable(), [
  "--headless=new",
  "--remote-debugging-address=127.0.0.1",
  "--remote-debugging-port=0",
  `--user-data-dir=${profile}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });

try {
  const browserUrl = new URL(await waitForDevTools(browser));
  const results = {};
  for (const viewport of viewports) results[viewport.name] = await inspectViewport(browserUrl.port, viewport);
  const breakpointResults = {};
  for (const viewport of breakpointViewports) breakpointResults[viewport.name] = await inspectBreakpointViewport(browserUrl.port, viewport);
  const topbarLegalResults = await inspectTopbarLegalLinks(browserUrl.port);
  const rewardChartResults = await inspectRewardChartViewports(browserUrl.port);

  assert.ok(results.qhd.tune.panelOverflow > 1, "QHD TUNE must retain real panel scrolling");
  assert.ok(results["fit-edge"].train.expectedPanelOverflow > 1, "fit-edge TRAIN fixture must exercise the added challenge-card overflow");
  assert.ok(Math.abs(results["fit-edge"].train.panelOverflow - results["fit-edge"].train.expectedPanelOverflow) <= 1, "fit-edge TRAIN must contain only real challenge-card overflow");
  assert.ok(Math.abs(results["full-hd"].train.panelOverflow - results["full-hd"].train.expectedPanelOverflow) <= 1, "Full HD TRAIN scroll must contain only real overflow");
  assert.ok(results["full-hd"].tune.panelOverflow > 1, "Full HD TUNE must retain panel scrolling");
  assert.ok(Math.abs(results["full-hd"].build.panelOverflow - results["full-hd"].build.expectedPanelOverflow) <= 1, "Full HD custom BUILD scroll must contain only real overflow");
  assert.ok(results["short-desktop"].tune.bodyOverflow > 1, "Short TUNE must remain reachable through page scrolling");
  assert.ok(results["short-desktop"].build.bodyOverflow > 1, "Short custom BUILD must remain reachable through page scrolling");
  console.log("workspace layout smoke passed", JSON.stringify({ results, breakpointResults, topbarLegalResults, rewardChartResults }));
} finally {
  await stopBrowser(browser);
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
