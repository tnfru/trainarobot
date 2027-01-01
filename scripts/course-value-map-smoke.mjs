// Lesson 6 end to end in headless Chromium on the built app, fresh profile, desktop and
// phone: the map refreshes while the run trains, the verdict's numbers on the lesson seed
// equal the committed benchmark's, tap-to-read, the goal drag, the Values/Routes toggle.
// Needs a build (`npm run build`). Optional env: COURSE_SCREENSHOT_DIR (PR evidence),
// COURSE_BROWSER_RESULTS_DIR (value-map.json for `course-benchmark.ts --browser=`),
// COURSE_SLOW_DEVICE=1 (phone only, long timeouts: the mid-range phone check under a CPU
// quota, e.g. `systemd-run --user --scope -p CPUQuota=25% node scripts/…`, as in Lesson 5).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { assertPredictFrame, assertVerdictEcho, chromiumExecutable, startServer } from "./course-browser.mjs";

const SLUG = "value-map";
/** The lesson seed (`lib/course/lessons/value-map.ts`); the benchmark's row the browser must match. */
const SEED = 42;
const screenshotDir = process.env.COURSE_SCREENSHOT_DIR;
const browserResultsDir = process.env.COURSE_BROWSER_RESULTS_DIR;
const slowDevice = process.env.COURSE_SLOW_DEVICE === "1";
const RUN_TIMEOUT_MS = slowDevice ? 1_200_000 : 300_000;
const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true },
].filter((viewport) => !slowDevice || viewport.name === "phone");

async function shot(page, viewport, name) {
  if (!screenshotDir) return;
  await mkdir(join(screenshotDir, SLUG), { recursive: true });
  await page.screenshot({ path: join(screenshotDir, SLUG, `${viewport.name}${slowDevice ? "-slow" : ""}-${name}.png`) });
}

async function waitForStep(page, expected) {
  await page.waitForSelector(`[data-step="${expected}"]`, { timeout: RUN_TIMEOUT_MS });
}

const heatmap = (page) => page.getByTestId("value-heatmap");
const goalAt = (page) => page.getByTestId("route-overlay").getAttribute("data-goal");

async function lesson(browser, baseUrl, viewport, expected) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${baseUrl}/learn`);
  await page.getByRole("link", { name: /Lesson 6: What the robot expects/ }).click();
  await page.waitForURL(`**/learn/${SLUG}/`);
  await waitForStep(page, "goal");
  await page.getByRole("button", { name: "Start the lesson" }).click();
  await waitForStep(page, "predict");
  assert.equal(await heatmap(page).count(), 0, `${viewport.name}: no map before the run`);
  await assertPredictFrame(page, "training", viewport.name);
  await page.getByLabel("far from the goal").check();
  await page.waitForFunction(() => !document.querySelector("button[disabled]")?.textContent?.includes("Train"), null, { timeout: 30_000 });

  const started = Date.now();
  await page.getByRole("button", { name: "Train" }).click();
  // The fresh critic shows first; a refresh about every 2 s brings a brighter map.
  await heatmap(page).waitFor({ timeout: RUN_TIMEOUT_MS });
  const early = Number(await heatmap(page).getAttribute("data-maximum"));
  assert.ok(Math.abs(early) < 0.5, `${viewport.name}: the fresh critic expects about 0, saw ${early}`);
  await shot(page, viewport, "01-run-early");
  await page.waitForFunction((first) => Number(document.querySelector('[data-testid="value-heatmap"]')?.getAttribute("data-maximum")) > first + 0.5, early, { timeout: RUN_TIMEOUT_MS });
  await shot(page, viewport, "02-run-refreshed");
  await waitForStep(page, "explain");
  const seconds = (Date.now() - started) / 1000;
  // #61: the map is explained, Bellman's rule included, before the verdict asks nothing more of it.
  await page.getByText("the reward for one step plus γ (0.99) times the value of where it lands", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Next" }).click();
  await waitForStep(page, "verdict");

  const text = await page.getByTestId("verdict-text").textContent();
  const numbers = text?.match(/Now it expects (-?\d+\.\d) at its darkest spot, [\d.]+ m from the goal, and up to (-?\d+\.\d) at its brightest/);
  assert.ok(numbers, `${viewport.name}: the verdict quotes the map (${text})`);
  const end = expected.values.end;
  assert.deepEqual([numbers[1], numbers[2]], [end.minimum, end.maximum].map((value) => (Math.round(value * 10) / 10 || 0).toFixed(1)), `${viewport.name}: the browser's map differs from the benchmark on seed ${SEED}`);
  assert.match(text, /Far from the goal more steps of progress are still to come, so more reward\.$/);
  await assertVerdictEcho(page, "far from the goal", viewport.name);
  // Chromium's and Node's Math.tanh and friends differ in the last bits (AGENTS.md); with
  // normalised rewards seed 42's trained map drifts by about 0.003, under the shown decimal.
  const maximum = Number(await heatmap(page).getAttribute("data-maximum"));
  assert.ok(Math.abs(maximum - end.maximum) < 0.05, `${viewport.name}: the trained map is the benchmark's (${maximum} vs ${end.maximum})`);
  // Tap-to-read: a spot on the open floor left of the middle.
  const box = await heatmap(page).boundingBox();
  const tapAt = { x: box.x + box.width * 0.3, y: box.y + box.height * 0.5 };
  if (viewport.hasTouch) await page.touchscreen.tap(tapAt.x, tapAt.y);
  else await page.mouse.click(tapAt.x, tapAt.y);
  await page.getByTestId("value-readout").getByText(/This spot: -?\d+\.\d expected\./).waitFor();
  await shot(page, viewport, "03-verdict-late-map");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "map");
  const next = page.getByRole("button", { name: "Next" });
  assert.equal(await next.isDisabled(), true, `${viewport.name}: the drag screen waits for a drag`);
  const before = await goalAt(page);
  const goal = await page.getByTestId("value-map-goal").boundingBox();
  await page.mouse.move(goal.x + goal.width / 2, goal.y + goal.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.5, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction((previous) => document.querySelector('[data-testid="route-overlay"]')?.getAttribute("data-goal") !== previous, before);
  const moved = (await goalAt(page)).split(",").map(Number);
  assert.ok(moved[0] < 1, `${viewport.name}: the goal moved to the left wall, at ${moved}`);
  await shot(page, viewport, "04-drag-goal");
  await next.click();

  await page.getByRole("button", { name: "Routes" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Next" }).isDisabled(), true, `${viewport.name}: the routes screen waits for the toggle`);
  await page.getByRole("button", { name: "Routes" }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="route-overlay"]')?.getAttribute("data-routes") === "12");
  await shot(page, viewport, "05-routes");
  await page.getByRole("button", { name: "Values" }).click();
  await page.getByRole("button", { name: "Routes" }).click();
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "check");
  await page.getByLabel("The reward still to come from there").check();
  await page.getByText("Value is expected future reward under the reward you set").waitFor();
  await shot(page, viewport, "06-check");
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("heading", { name: "What the robot expects", level: 2 }).waitFor();
  const stored = JSON.parse(await page.evaluate(() => window.localStorage.getItem("train-a-robot:course")));
  assert.deepEqual(stored.lessons[SLUG], { status: "done", prediction: "far", before: null, after: expected.successRate }, `${viewport.name}: stored progress`);
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
  return { successRate: stored.lessons[SLUG].after, minimum: Number(numbers[1]), maximum: Number(numbers[2]), seconds };
}

const expected = JSON.parse(await readFile(new URL(`../experiments/course/${SLUG}/results.json`, import.meta.url), "utf8")).runs[String(SEED)].a;
const { server, url } = await startServer();
const browser = await chromium.launch({ executablePath: await chromiumExecutable() });
try {
  const results = {};
  for (const viewport of viewports) {
    const result = await lesson(browser, url, viewport, expected);
    results[viewport.name] = result;
    console.log(`COURSE_LESSON ${SLUG} ${viewport.name}${slowDevice ? " slow-device" : ""} success=${Math.round(result.successRate * 100)}% map=${result.minimum}..${result.maximum} run=${result.seconds.toFixed(1)}s`);
  }
  if (browserResultsDir && results.desktop) {
    await mkdir(browserResultsDir, { recursive: true });
    const { successRate, seconds } = results.desktop;
    await writeFile(join(browserResultsDir, `${SLUG}.json`), `${JSON.stringify({ seed: SEED, runs: { a: { successRate, seconds } } }, null, 2)}\n`);
  }
  console.log("course value map smoke passed");
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
