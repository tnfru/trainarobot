import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const suppliedAppUrl = process.env.FIRST_VISIT_SMOKE_URL;
// Optional: write the lab's first-visit screenshots here (used for PR evidence).
const screenshotDir = process.env.FIRST_VISIT_SCREENSHOT_DIR;
let appUrl = suppliedAppUrl ?? "";
let appServer = null;
let appServerOutput = "";
const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "narrow", width: 390, height: 844 },
];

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
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(() => {
      browser.kill("SIGKILL");
      finish();
    }, 3_000);
    browser.once("exit", finish);
    if (!browser.kill("SIGTERM")) finish();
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
  throw new Error(`First-visit smoke could not reach ${appUrl}`);
}

async function chromiumExecutable() {
  for (const candidate of [process.env.CHROMIUM_BIN, "/usr/bin/chromium-browser", "/usr/bin/chromium", "/usr/bin/google-chrome"].filter(Boolean)) {
    try {
      await access(candidate);
      return candidate;
    } catch {}
  }
  throw new Error("First-visit smoke requires Chromium; set CHROMIUM_BIN to its executable");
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

async function waitFor(client, expression, description, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(client, expression)) return;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function saveScreenshot(client, viewport, name) {
  const screenshot = await client.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  assert.ok(screenshot.data.length > 5_000, `${viewport.name} ${name} screenshot was empty`);
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await writeFile(join(screenshotDir, `${viewport.name}-${name}.png`), Buffer.from(screenshot.data, "base64"));
}

// Records every challenge the heading and the arena preview show, from the first parsed node on:
// a MutationObserver sees each DOM state before it can paint, so no timing window slips through.
const CHALLENGE_SAMPLER = `(() => {
  const samples = window.__challengeSamples = [];
  const sample = () => {
    const eyebrow = document.querySelector('.stage-heading .eyebrow')?.textContent ?? null;
    const arena = document.querySelector('.stage-column .arena-canvas')?.dataset.scenario ?? null;
    const ready = document.querySelector('.train-button')?.disabled === false;
    const last = samples[samples.length - 1];
    if ((eyebrow === null && arena === null) || (last && last.eyebrow === eyebrow && last.arena === arena && last.ready === ready)) return;
    samples.push({ eyebrow, arena, ready });
  };
  new MutationObserver(sample).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
})()`;

async function challengeSamples(client) {
  return evaluate(client, "window.__challengeSamples ?? []");
}

async function inspectGuide(client) {
  return evaluate(client, `(() => {
    const guide = document.querySelector('[data-first-visit-guide]');
    const title = document.getElementById(guide?.getAttribute('aria-labelledby'));
    const explanation = document.getElementById('first-visit-explanation');
    const status = document.querySelector('.simulator-status-row');
    const arena = document.querySelector('.arena');
    const canvas = document.querySelector('.arena-canvas');
    // The arena fills the stage (#52); the guide must stay clear of the floor itself.
    const floorRect = document.querySelector('.arena-viewport')?.getBoundingClientRect();
    const rect = guide?.getBoundingClientRect();
    const statusRect = status?.getBoundingClientRect();
    const arenaRect = arena?.getBoundingClientRect();
    const text = guide?.textContent?.replace(/\\s+/g, ' ').trim() ?? '';
    return {
      tag: guide?.tagName,
      labelledBy: guide?.getAttribute('aria-labelledby'),
      titleTag: title?.tagName,
      title: title?.textContent,
      text,
      explanationLinked: arena?.getAttribute('aria-describedby') === explanation?.id,
      arenaRole: arena?.getAttribute('role'),
      canvasLabel: canvas?.getAttribute('aria-label'),
      eyebrow: document.querySelector('.stage-heading .eyebrow')?.textContent ?? '',
      arenaScenario: canvas?.dataset.scenario ?? null,
      guideCount: document.querySelectorAll('[data-first-visit-guide]').length,
      h1Count: document.querySelectorAll('h1').length,
      modalCount: guide?.querySelectorAll('[role="dialog"], [aria-modal="true"]').length,
      focusableCount: guide?.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])').length,
      fullyVisible: Boolean(rect && rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth),
      insideStatus: Boolean(status && guide && status.contains(guide)),
      statusHeight: statusRect?.height ?? 0,
      beforeArena: Boolean(rect && floorRect && rect.bottom <= floorRect.top + 1),
      arenaWidth: arenaRect?.width ?? 0,
      arenaHeight: arenaRect?.height ?? 0,
      horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      storageKeys: Object.keys(localStorage),
      tabsCount: document.querySelectorAll('.workspace-tabs').length,
      challengeCount: document.querySelectorAll('.level-card').length,
      leaderboardCount: document.querySelectorAll('.leaderboard-trigger').length,
      metricStripCount: document.querySelectorAll('.metric-strip').length,
      episodePillCount: document.querySelectorAll('.episode-pill').length,
      replayStatusCount: document.querySelectorAll('.replay-status').length,
      resetButtonCount: document.querySelectorAll('.reset-button').length,
      trainingSummaryCount: document.querySelectorAll('.training-summary').length,
      setupOptionsOpen: document.querySelector('.setup-options')?.open ?? null,
      wordCount: document.querySelector('.stage-column')?.innerText.split(/\s+/).filter(Boolean).length ?? 0,
    };
  })()`);
}

async function inspectTheme(client, viewport, theme) {
  const selected = await evaluate(client, `(() => {
    const button = [...document.querySelectorAll('.theme-control button')].find((item) => item.textContent === ${JSON.stringify(theme)});
    button?.click();
    return Boolean(button);
  })()`);
  assert.equal(selected, true, `${viewport.name} ${theme} theme control is missing`);
  await waitFor(client, `document.documentElement.dataset.theme === ${JSON.stringify(theme.toLowerCase())}`, `${theme} theme`);
  await delay(250);
  const measurement = await evaluate(client, `(() => {
    const guide = document.querySelector('[data-first-visit-guide]');
    const title = guide?.querySelector('h2');
    const copy = guide?.querySelector('#first-visit-explanation p');
    const action = guide?.querySelector('#first-visit-explanation strong');
    const rgb = (value) => value.match(/\\d+(?:\\.\\d+)?/g)?.slice(0, 3).map(Number);
    const luminance = (color) => color.map((channel) => channel / 255).map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4).reduce((total, channel, index) => total + channel * [.2126, .7152, .0722][index], 0);
    const contrast = (foreground, background) => (Math.max(luminance(foreground), luminance(background)) + .05) / (Math.min(luminance(foreground), luminance(background)) + .05);
    const guideStyle = getComputedStyle(guide);
    const background = rgb(guideStyle.backgroundColor);
    return {
      resolvedTheme: document.documentElement.dataset.theme,
      titleContrast: contrast(rgb(getComputedStyle(title).color), background),
      copyContrast: contrast(rgb(getComputedStyle(copy).color), background),
      actionContrast: contrast(rgb(getComputedStyle(action).color), background),
      accentContrast: contrast(rgb(guideStyle.borderLeftColor), background),
    };
  })()`);
  assert.equal(measurement.resolvedTheme, theme.toLowerCase(), `${viewport.name} did not retain ${theme} theme`);
  assert.ok(measurement.titleContrast >= 4.5, `${viewport.name} ${theme} title contrast fell below AA: ${measurement.titleContrast}`);
  assert.ok(measurement.copyContrast >= 4.5, `${viewport.name} ${theme} copy contrast fell below AA: ${measurement.copyContrast}`);
  assert.ok(measurement.actionContrast >= 4.5, `${viewport.name} ${theme} action contrast fell below AA: ${measurement.actionContrast}`);
  assert.ok(measurement.accentContrast >= 3, `${viewport.name} ${theme} accent contrast fell below the UI minimum: ${measurement.accentContrast}`);
  const screenshot = await client.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  assert.ok(screenshot.data.length > 5_000, `${viewport.name} ${theme} first-visit screenshot was empty`);
  return { ...measurement, screenshotBytes: screenshot.data.length };
}

async function inspectAccessibility(client, viewport) {
  const focus = await evaluate(client, `(() => {
    const button = document.querySelector('.train-button');
    button?.focus({ preventScroll: true });
    return {
      tag: button?.tagName,
      disabled: button?.disabled,
      focused: document.activeElement === button,
      focusVisible: button?.matches(':focus-visible'),
    };
  })()`);
  assert.equal(focus.tag, "BUTTON", `${viewport.name} first action must remain a native button`);
  assert.equal(focus.disabled, false, `${viewport.name} first action is unavailable after initialization`);
  assert.equal(focus.focused, true, `${viewport.name} first action is not keyboard focusable`);
  assert.equal(focus.focusVisible, true, `${viewport.name} first action lost its visible focus state`);

  await client.send("Accessibility.enable");
  const { nodes } = await client.send("Accessibility.getFullAXTree");
  const value = (node, field) => node?.[field]?.value;
  const guideRegion = nodes.find((node) => value(node, "role") === "region" && value(node, "name") === "Reach the goal. Avoid obstacles.");
  const guideHeading = nodes.find((node) => value(node, "role") === "heading" && value(node, "name") === "Reach the goal. Avoid obstacles.");
  const startButton = nodes.find((node) => value(node, "role") === "button" && String(value(node, "name")).toUpperCase().includes("START TRAINING"));
  assert.ok(guideRegion && !guideRegion.ignored, `${viewport.name} guide is missing from the accessibility tree`);
  assert.ok(guideHeading && !guideHeading.ignored, `${viewport.name} guide heading is missing from the accessibility tree`);
  assert.ok(startButton && !startButton.ignored, `${viewport.name} start action is missing from the accessibility tree`);
}

async function inspectViewport(debugPort, viewport) {
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(appUrl)}`, { method: "PUT" }).then((response) => response.json());
  const client = new CdpClient(target.webSocketDebuggerUrl);
  try {
    await client.send("Runtime.enable");
    await client.send("Page.enable");
    await client.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
    await client.send("Page.addScriptToEvaluateOnNewDocument", { source: CHALLENGE_SAMPLER });
    await client.send("Page.navigate", { url: appUrl });
    await waitFor(client, "document.readyState === 'complete'", "first page load");
    await evaluate(client, "localStorage.clear()");
    await client.send("Page.reload");
    // A first visit gets the whole lab at once: no guided run, the compact hint from first paint.
    await waitFor(client, "document.readyState === 'complete' && Boolean(document.querySelector('[data-first-visit-guide]')) && !document.querySelector('.train-button')?.disabled", "ready first visit");
    const shown = await challengeSamples(client);
    assert.ok(shown.some((item) => !item.ready) && shown.some((item) => item.ready), `${viewport.name} sampled no loading phase: ${JSON.stringify(shown)}`);
    const otherChallenges = shown.filter((item) => (item.eyebrow !== null && !item.eyebrow.startsWith("CHALLENGE 2 ")) || (item.arena !== null && item.arena !== "2"));
    assert.deepEqual(otherChallenges, [], `${viewport.name} the lab must show its own challenge from the first paint (#22)`);
    await saveScreenshot(client, viewport, "1-lab");
    const fresh = await inspectGuide(client);
    assert.equal(fresh.tag, "SECTION", `${viewport.name} guide lost section semantics`);
    assert.equal(fresh.guideCount, 1, `${viewport.name} must show exactly one guide`);
    assert.equal(fresh.h1Count, 1, `${viewport.name} must retain one page heading`);
    assert.equal(fresh.labelledBy, "first-visit-title", `${viewport.name} guide is not named by its heading`);
    assert.equal(fresh.titleTag, "H2", `${viewport.name} guide heading hierarchy is wrong`);
    assert.equal(fresh.title, "Reach the goal. Avoid obstacles.", `${viewport.name} guide goal changed`);
    for (const copy of ["trial and error", "Start Training", "watch it improve"]) {
      assert.ok(fresh.text.includes(copy), `${viewport.name} guide is missing ${copy}`);
    }
    assert.equal(fresh.explanationLinked, true, `${viewport.name} arena is not linked to its explanation`);
    assert.equal(fresh.arenaRole, "region", `${viewport.name} arena label lacks region semantics`);
    assert.ok(fresh.eyebrow === "CHALLENGE 2 · STONE GARDEN" && fresh.arenaScenario === "2", `${viewport.name} the lab opens on the default challenge, saw ${fresh.eyebrow} / ${fresh.arenaScenario}`);
    assert.ok(fresh.canvasLabel?.startsWith("Preview of the selected robot, goal, and obstacles"), `${viewport.name} initial canvas claims to be a completed replay`);
    assert.equal(fresh.modalCount, 0, `${viewport.name} guide must not be modal`);
    assert.equal(fresh.focusableCount, 0, `${viewport.name} guide adds an unnecessary keyboard stop`);
    assert.equal(fresh.fullyVisible, true, `${viewport.name} guide is not above the fold`);
    assert.equal(fresh.insideStatus, true, `${viewport.name} guide must sit in the status slot so the first run swaps content instead of moving the arena`);
    assert.ok(fresh.statusHeight >= 64, `${viewport.name} status slot is shorter than the replay status it hands over to: ${fresh.statusHeight}px`);
    assert.equal(fresh.beforeArena, true, `${viewport.name} guide overlaps the arena floor`);
    assert.ok(fresh.arenaWidth > 0 && fresh.arenaHeight > 0, `${viewport.name} guide displaced the simulator`);
    assert.ok(fresh.horizontalOverflow <= 1, `${viewport.name} guide causes horizontal overflow: ${fresh.horizontalOverflow}px`);
    assert.deepEqual(fresh.storageKeys, [], `${viewport.name} a first visit must not write browser storage`);
    assert.equal(fresh.tabsCount, 1, `${viewport.name} the lab must show its workspace tabs from the start`);
    assert.ok(fresh.challengeCount >= 7, `${viewport.name} the lab must show every challenge from the start`);
    assert.equal(fresh.leaderboardCount, 1, `${viewport.name} the lab must show the leaderboard from the start`);
    assert.equal(fresh.metricStripCount, 0, `${viewport.name} shows zero metrics before the first episode`);
    assert.equal(fresh.episodePillCount, 0, `${viewport.name} shows an episode counter before the first episode`);
    assert.equal(fresh.replayStatusCount, 0, `${viewport.name} shows replay status before the first episode`);
    assert.equal(fresh.resetButtonCount, 0, `${viewport.name} offers a policy reset before a policy exists`);
    assert.equal(fresh.trainingSummaryCount, 0, `${viewport.name} shows runtime facts before the first episode`);
    assert.equal(fresh.setupOptionsOpen, false, `${viewport.name} must collapse robot and floor options on first visit`);
    assert.ok(fresh.wordCount <= 60, `${viewport.name} landing stage carries too much copy: ${fresh.wordCount} words`);
    await inspectAccessibility(client, viewport);

    const themes = {};
    for (const theme of ["LIGHT", "DARK"]) themes[theme.toLowerCase()] = await inspectTheme(client, viewport, theme);

    await client.send("Page.reload");
    await waitFor(client, "document.readyState === 'complete' && Boolean(document.querySelector('[data-first-visit-guide]'))", "repeat visit guide");
    const repeat = await inspectGuide(client);
    assert.equal(repeat.text, fresh.text, `${viewport.name} repeat visit lost the compact explanation`);
    assert.equal(repeat.fullyVisible, true, `${viewport.name} repeat visit guide is not above the fold`);
    assert.deepEqual(repeat.storageKeys.filter((key) => key !== "train-a-robot-theme"), [], `${viewport.name} repeat visit unexpectedly persisted onboarding state`);
    return { fresh, repeat, themes };
  } finally {
    await client.send("Page.close").catch(() => {});
    client.close();
  }
}

let profile = null;
let browser = null;
try {
  if (!suppliedAppUrl) await startBuiltServer();
  await waitForApp();
  profile = await mkdtemp(join(tmpdir(), "train-a-robot-first-visit-"));
  browser = spawn(await chromiumExecutable(), [
    "--headless=new", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const browserUrl = new URL(await waitForDevTools(browser));
  // Nothing in the lab depends on stored progress any more: the server already renders the
  // whole workspace on its own challenge, so hydration changes nothing a visitor sees (#22).
  const serverMarkup = await fetch(appUrl).then((response) => response.text());
  assert.ok(serverMarkup.includes('class="workspace-tabs"'), "server markup must show the lab's workspace tabs");
  assert.ok(serverMarkup.includes("data-first-visit-guide"), "server markup must show the compact first-visit hint");
  assert.ok(serverMarkup.includes("CHALLENGE 2 · STONE GARDEN") && serverMarkup.includes('data-scenario="2"'), "server markup shows another challenge than the lab's default");
  assert.equal(/LESSON \d/.test(serverMarkup), false, "the lab calls its levels challenges");
  const results = {};
  for (const viewport of viewports) results[viewport.name] = await inspectViewport(browserUrl.port, viewport);
  console.log("first-visit browser smoke passed", JSON.stringify(results));
} finally {
  if (browser) await stopBrowser(browser);
  // Chromium helpers can still flush into the profile right after the main process exits.
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  await stopBuiltServer();
}
