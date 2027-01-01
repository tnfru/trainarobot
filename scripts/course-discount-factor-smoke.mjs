// Lesson 5 end to end in headless Chromium on the built app, fresh profile, desktop and
// phone: the recall, the horizon ring at γ 0.99 and at γ 0.8, all four runs (the open mat,
// then the detour floor) stop at their budget, and the browser's numbers on the lesson seed
// equal the committed benchmark's.
// Needs a build (`npm run build`). Optional env: COURSE_SCREENSHOT_DIR (PR evidence),
// COURSE_BROWSER_RESULTS_DIR (discount-factor.json for `course-benchmark.ts --browser=`),
// COURSE_SLOW_DEVICE=1 (phone only, long timeouts: the mid-range phone check, run it under a
// CPU quota, e.g. `systemd-run --user --scope -p CPUQuota=25% node scripts/…`; Chromium's own
// CPU throttling does not reach the trainer's web worker).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { assertPredictFrame, assertVerdictEcho, chromiumExecutable, passExplain, startServer } from "./course-browser.mjs";

const SLUG = "discount-factor";
const screenshotDir = process.env.COURSE_SCREENSHOT_DIR;
const browserResultsDir = process.env.COURSE_BROWSER_RESULTS_DIR;
const slowDevice = process.env.COURSE_SLOW_DEVICE === "1";
const RUN_TIMEOUT_MS = slowDevice ? 900_000 : 240_000;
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

async function trainUntil(page, button, nextStep) {
  const started = Date.now();
  await button.click();
  await waitForStep(page, nextStep);
  return (Date.now() - started) / 1000;
}

const ringRadius = (page) => page.locator("canvas.arena-canvas").getAttribute("data-horizon-radius");

async function lesson(browser, baseUrl, viewport, expected) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${baseUrl}/learn`);
  await page.getByRole("link", { name: /Lesson 5: How far ahead/ }).click();
  await page.waitForURL(`**/learn/${SLUG}/`);
  await waitForStep(page, "goal");
  await page.getByText("At 0.99 it looks about 8 seconds ahead, at 0.8 less than half a second.").waitFor();
  await shot(page, viewport, "02-goal");
  await page.getByRole("button", { name: "Start the lesson" }).click();

  await waitForStep(page, "predict");
  assert.equal(await ringRadius(page), "1.76", `${viewport.name}: the ring shows run A's γ 0.99 (1.76 m)`);
  await assertPredictFrame(page, "training", `${viewport.name} open mat`);
  await page.getByLabel("Short-sighted, γ 0.8").check();
  await shot(page, viewport, "03-predict-ring-gamma-0.99");
  await page.waitForFunction(() => !document.querySelector("button[disabled]")?.textContent?.includes("Train Run A"), null, { timeout: 30_000 });
  const startedA = Date.now();
  await page.getByRole("button", { name: "Train Run A" }).click();
  await page.locator("canvas.arena-canvas[data-replay-frame]").waitFor({ timeout: RUN_TIMEOUT_MS });
  await shot(page, viewport, "04-run-a-ring-gamma-0.99");
  await waitForStep(page, "change");
  const secondsA = (Date.now() - startedA) / 1000;

  const slider = page.getByRole("slider");
  const trainB = page.getByRole("button", { name: "Train Run B" });
  assert.equal(await trainB.isDisabled(), true, `${viewport.name}: run B needs a changed γ`);
  await slider.focus();
  for (let index = 0; index < 3; index += 1) await slider.press("ArrowLeft");
  assert.equal(await page.getByTestId("control-value").textContent(), "0.8", `${viewport.name}: the slider must reach 0.8`);
  assert.equal(await ringRadius(page), "0.09", `${viewport.name}: the ring shrinks to γ 0.8's 9 cm`);
  await shot(page, viewport, "05-change-ring-gamma-0.8");
  const secondsB = await trainUntil(page, trainB, "explain");
  // #61: the explain screen talks about run B, so ring and floor stay run B's, not the detour run's.
  assert.equal(await ringRadius(page), "0.09", `${viewport.name}: the explain screen keeps run B's γ`);
  assert.notEqual(await page.locator("canvas.arena-canvas").getAttribute("data-scenario"), "custom", `${viewport.name}: the explain screen keeps run B's open mat, not the detour floor`);
  assert.equal(await page.getByText("G = r₁ + γ·r₂ + γ²·r₃", { exact: false }).count(), 1, `${viewport.name}: the explain screen gives the discounted return`);
  await shot(page, viewport, "06a-explain");
  await passExplain(page, "verdict");
  assert.equal(await ringRadius(page), "0.09", `${viewport.name}: the ring keeps run B's γ after the run`);
  const text = await page.getByTestId("verdict-text").textContent();
  const numbers = text?.match(/(\d+) % vs (\d+) %/);
  assert.ok(numbers, `${viewport.name}: the verdict must show both numbers (${text})`);
  assert.match(text, /^Short-sighted wins here/);
  const a = Number(numbers[2]);
  const b = Number(numbers[1]);
  assert.deepEqual([a, b], [Math.round(expected.a.successRate * 100), Math.round(expected.b.successRate * 100)], `${viewport.name}: browser runs differ from the benchmark on seed 1337`);
  await assertVerdictEcho(page, "Short-sighted, γ 0.8", `${viewport.name} open mat`);
  await shot(page, viewport, "06-verdict-ring-gamma-0.8");
  await page.getByRole("button", { name: "Next" }).click();

  // Part 2, the detour floor: same budget and reward, only the floor differs.
  await waitForStep(page, "goal");
  await page.getByText("The straight line ends in it; the way round gets closer more slowly at first.").waitFor();
  await shot(page, viewport, "07-detour-floor");
  await page.getByRole("button", { name: "Next" }).click();
  await waitForStep(page, "predict");
  assert.equal(await ringRadius(page), "1.76", `${viewport.name}: the ring shows run C's γ 0.99`);
  await assertPredictFrame(page, "training", `${viewport.name} detour`);
  await page.getByLabel("Far-sighted, γ 0.99").check();
  const secondsC = await trainUntil(page, page.getByRole("button", { name: "Train Run C" }), "change");
  assert.equal(await ringRadius(page), "0.09", `${viewport.name}: the ring shows run D's γ 0.8`);
  const secondsD = await trainUntil(page, page.getByRole("button", { name: "Train Run D" }), "explain");
  // #68: the wall part explains its runs too, with run D's ring still on the floor.
  assert.equal(await ringRadius(page), "0.09", `${viewport.name}: the detour explain screen keeps run D's γ`);
  await page.getByText("The way round earns less at first, and its points come later, behind the wall.", { exact: false }).waitFor();
  await shot(page, viewport, "08a-explain-detour");
  await passExplain(page, "verdict");
  const detourText = await page.getByTestId("verdict-text").textContent();
  const detour = detourText?.match(/(\d+) % vs (\d+) %/);
  assert.ok(detour, `${viewport.name}: verdict 2 must show both numbers (${detourText})`);
  assert.match(detourText, /^Far-sighted gets round the wall/);
  const c = Number(detour[1]);
  const d = Number(detour[2]);
  assert.deepEqual([c, d], [Math.round(expected.c.successRate * 100), Math.round(expected.d.successRate * 100)], `${viewport.name}: browser detour runs differ from the benchmark on seed 1337`);
  await assertVerdictEcho(page, "Far-sighted, γ 0.99", `${viewport.name} detour`);
  await shot(page, viewport, "08-verdict-detour");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "check");
  await page.getByLabel("A short horizon, γ 0.8").check();
  await page.getByText(`You measured it: ${b} % vs ${a} %.`).waitFor();
  await shot(page, viewport, "09-check");
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("heading", { name: "How far ahead", level: 2 }).waitFor();
  await shot(page, viewport, "10-done");
  const stored = JSON.parse(await page.evaluate(() => window.localStorage.getItem("train-a-robot:course")));
  assert.deepEqual(stored.lessons[SLUG], { status: "done", prediction: "short", before: a / 100, after: b / 100 }, `${viewport.name}: stored progress`);
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
  return { a, b, c, d, secondsA, secondsB, secondsC, secondsD };
}

const expected = JSON.parse(await readFile(new URL(`../experiments/course/${SLUG}/results.json`, import.meta.url), "utf8")).runs["1337"];
const { server, url } = await startServer();
const browser = await chromium.launch({ executablePath: await chromiumExecutable() });
try {
  const results = {};
  for (const viewport of viewports) {
    const result = await lesson(browser, url, viewport, expected);
    results[viewport.name] = result;
    console.log(`COURSE_LESSON ${SLUG} ${viewport.name}${slowDevice ? " slow-device" : ""} A=${result.a}% B=${result.b}% C=${result.c}% D=${result.d}% runA=${result.secondsA.toFixed(1)}s runB=${result.secondsB.toFixed(1)}s runC=${result.secondsC.toFixed(1)}s runD=${result.secondsD.toFixed(1)}s`);
  }
  if (browserResultsDir && results.desktop) {
    await mkdir(browserResultsDir, { recursive: true });
    const { a, b, c, d, secondsA, secondsB, secondsC, secondsD } = results.desktop;
    const run = (rate, seconds) => ({ successRate: rate / 100, seconds });
    await writeFile(join(browserResultsDir, `${SLUG}.json`), `${JSON.stringify({ seed: 1337, runs: { a: run(a, secondsA), b: run(b, secondsB), c: run(c, secondsC), d: run(d, secondsD) } }, null, 2)}\n`);
  }
  console.log("course discount factor smoke passed");
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
