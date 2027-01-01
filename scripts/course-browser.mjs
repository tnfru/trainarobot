// Shared by the course's browser smokes: a free port, Chromium, and the built app.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

export const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function availablePort() {
  const server = createServer();
  server.unref();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export async function chromiumExecutable() {
  for (const candidate of [process.env.CHROMIUM_BIN, "/usr/bin/chromium-browser", "/usr/bin/chromium", "/usr/bin/google-chrome"].filter(Boolean)) {
    try {
      await access(candidate);
      return candidate;
    } catch {}
  }
  throw new Error("The course smokes require Chromium; set CHROMIUM_BIN to its executable");
}

/** The built site on GitHub Pages' rules (scripts/static-server.mjs). */
export async function startServer() {
  const port = await availablePort();
  const server = spawn(process.execPath, [join(projectRoot, "scripts/static-server.mjs"), "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const capture = (chunk) => { output = `${output}${chunk}`.slice(-20_000); };
  server.stdout.on("data", capture);
  server.stderr.on("data", capture);
  const url = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Built server exited before readiness.\n${output}`);
    try {
      if ((await fetch(`${url}/learn/`)).ok) return { server, url };
    } catch {}
    await delay(250);
  }
  server.kill("SIGKILL");
  throw new Error(`Course smoke could not reach ${url}\n${output}`);
}

/** Saves a screenshot for the PR when a directory is set (`COURSE_SCREENSHOT_DIR`). */
export async function screenshot(page, directory, name) {
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`) });
}

/** Issue #52: under the header the arena is the page, and no page scrolls sideways. */
const STAGE_MIN_SHARE = 0.85;
const STAGE_MAX_BAND = 0.02;
/** The floor itself, not only its host: at desktop ratios it spans most of the width left of any rail. */
const FLOOR_MIN_WIDTH = 0.6;

/**
 * How much of the viewport below the header the arena covers: the host the floor is fitted
 * into (`.arena-viewport`'s parent), and the empty bands above and below it, as shares.
 */
export function arenaStageShare(page) {
  return page.evaluate(() => {
    const top = document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0;
    const floor = document.querySelector(".arena-viewport");
    const stage = floor?.parentElement?.getBoundingClientRect();
    if (!stage) return null;
    const width = Math.max(0, Math.min(stage.right, innerWidth) - Math.max(stage.left, 0));
    const height = Math.max(0, Math.min(stage.bottom, innerHeight) - Math.max(stage.top, top));
    return {
      share: (width * height) / (innerWidth * (innerHeight - top)),
      bandAbove: Math.max(0, stage.top - top) / innerHeight,
      bandBelow: Math.max(0, innerHeight - stage.bottom) / innerHeight,
      floorWidth: floor.getBoundingClientRect().width / innerWidth,
    };
  });
}

export async function assertArenaFillsStage(page, label) {
  const measured = await arenaStageShare(page);
  assert.ok(measured, `${label}: no arena on the page`);
  assert.ok(measured.share >= STAGE_MIN_SHARE, `${label}: the arena covers ${(measured.share * 100).toFixed(1)} % of the viewport below the header, needs ${STAGE_MIN_SHARE * 100} %`);
  assert.ok(measured.floorWidth >= FLOOR_MIN_WIDTH, `${label}: the floor spans only ${(measured.floorWidth * 100).toFixed(1)} % of the viewport width`);
  assert.ok(measured.bandAbove <= STAGE_MAX_BAND && measured.bandBelow <= STAGE_MAX_BAND, `${label}: empty bands of ${(measured.bandAbove * 100).toFixed(1)} % above and ${(measured.bandBelow * 100).toFixed(1)} % below the arena`);
}

export async function assertNoSidewaysScroll(page, label) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth }));
  assert.ok(scrollWidth <= innerWidth, `${label}: the page is ${scrollWidth}px wide in a ${innerWidth}px viewport`);
}

const PREDICT_HEADINGS = {
  training: "Your guess: what do you think happens when the robot trains?",
  test: "Your guess: what do you think happens when the robot takes the test?",
  both: "Your guess: what do you think happens when the robot trains and takes the test?",
  plan: "Plan: pick what you will try first.",
};

/** #60: a predict screen says it is a guess and what answers it: the training, the test, or both; Lesson 10's is a plan. */
export async function assertPredictFrame(page, answeredBy, label) {
  const heading = PREDICT_HEADINGS[answeredBy];
  assert.equal(await page.getByRole("heading", { name: heading }).count(), 1, `${label}: the predict screen frames the guess`);
}

/** #61: the explain screen after a lesson's runs says something; Next leads on to the step `next`. */
export async function passExplain(page, next, timeout = 30_000) {
  const screen = page.locator('[data-step="explain"]');
  await screen.waitFor({ timeout });
  assert.ok(((await screen.textContent()) ?? "").trim().length > 0, "the explain screen is empty");
  await page.getByRole("button", { name: "Next" }).click();
  await page.waitForSelector(`[data-step="${next}"]`, { timeout });
}

/** #60, #61: a verdict grades nothing and repeats the pick it answers before what happened; `pick` null: it answers none and repeats none. */
export async function assertVerdictEcho(page, pick, label, lead = "You guessed") {
  // #61: a verdict never grades the guess right or wrong: no line of the screen opens with a grade.
  const lines = (await page.locator('[data-step="verdict"] p').allTextContents()).map((line) => line.trim());
  assert.ok(lines.length > 0, `${label}: no verdict on screen`);
  assert.deepEqual(lines.filter((line) => /^(Right|Not quite)\./.test(line)), [], `${label}: the verdict grades the guess`);
  const echo = page.getByTestId("verdict-echo");
  if (pick === null) {
    assert.equal(await echo.count(), 0, `${label}: a verdict that grades no prediction repeats no pick`);
    return;
  }
  assert.equal(await echo.textContent(), `${lead}: ${pick}`, `${label}: the verdict repeats the pick`);
  const text = await page.getByTestId("verdict-text").textContent();
  assert.equal(await page.getByText(`What happened: ${text}`).count(), 1, `${label}: what happened stands next to the pick`);
}
