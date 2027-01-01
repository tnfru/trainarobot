// Lessons 3 and 4 end to end in headless Chromium on the built app, fresh profile, desktop
// and phone: the recall screens, every run stops itself at its budget, the trail fan shows
// the last tries in Lesson 3, Lesson 4 draws success and points per try, and the browser's
// numbers on the lesson seed equal the committed benchmark's (success, and in Lesson 4 the
// points per try the near-pay verdict quotes). Lesson 4 counts both graded predictions.
// Needs a build (`npm run build`). Optional env: COURSE_SCREENSHOT_DIR (PR evidence),
// COURSE_BROWSER_RESULTS_DIR (<slug>.json per lesson for `course-benchmark.ts --browser=`).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { assertPredictFrame, assertVerdictEcho, chromiumExecutable, passExplain, startServer } from "./course-browser.mjs";

const screenshotDir = process.env.COURSE_SCREENSHOT_DIR;
const browserResultsDir = process.env.COURSE_BROWSER_RESULTS_DIR;
const RUN_TIMEOUT_MS = 240_000;
const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true },
];

async function committed(slug) {
  return JSON.parse(await readFile(new URL(`../experiments/course/${slug}/results.json`, import.meta.url), "utf8")).runs["1337"];
}

/** The desktop numbers and run times, in the format `course-benchmark.ts --browser=` reads. */
async function writeBrowserResults(slug, runs) {
  if (!browserResultsDir) return;
  await mkdir(browserResultsDir, { recursive: true });
  await writeFile(join(browserResultsDir, `${slug}.json`), `${JSON.stringify({ seed: 1337, runs }, null, 2)}\n`);
}

async function shot(page, viewport, slug, name) {
  if (!screenshotDir) return;
  await mkdir(join(screenshotDir, slug), { recursive: true });
  await page.screenshot({ path: join(screenshotDir, slug, `${viewport.name}-${name}.png`) });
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

async function freshPage(browser, viewport) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return { context, page, errors };
}

async function trails(page) {
  return Number(await page.getByTestId("trail-fan").getAttribute("data-trails"));
}

async function verdictPercent(page) {
  const text = await page.getByTestId("verdict-text").textContent();
  const match = text?.match(/(\d+) %/g);
  assert.ok(match, `the verdict must show a percentage (${text})`);
  return { text, numbers: match.map((entry) => Number(entry.replace(" %", ""))) };
}

async function exploration(browser, baseUrl, viewport, expected) {
  const { context, page, errors } = await freshPage(browser, viewport);
  await page.goto(`${baseUrl}/learn`);
  await page.getByRole("link", { name: /Lesson 3: Try something new/ }).click();
  await page.waitForURL("**/learn/exploration/");
  // #61: the lesson opens on what it is about, not on a question.
  await waitForStep(page, "goal");
  await shot(page, viewport, "exploration", "02-goal");
  await page.getByRole("button", { name: "Start the lesson" }).click();
  await waitForStep(page, "predict");
  await assertPredictFrame(page, "training", `${viewport.name} exploration`);
  await page.getByLabel("No, it keeps repeating the same mistakes").check();
  await shot(page, viewport, "exploration", "03-predict");
  const trainA = page.getByRole("button", { name: "Train Run A" });
  await page.waitForFunction(() => !document.querySelector("button[disabled]")?.textContent?.includes("Train Run A"), null, { timeout: 30_000 });
  const secondsA = await trainUntil(page, trainA, "change");
  assert.ok(await trails(page) >= 10, `${viewport.name}: the trail fan must show the last tries of run A`);
  await shot(page, viewport, "exploration", "04-trails-sigma-0.05");

  const slider = page.getByRole("slider");
  const trainB = page.getByRole("button", { name: "Train Run B" });
  assert.equal(await trainB.isDisabled(), true, `${viewport.name}: run B needs a changed σ`);
  await slider.focus();
  for (let index = 0; index < 5; index += 1) await slider.press("ArrowRight");
  assert.equal(await page.getByTestId("control-value").textContent(), "0.7", `${viewport.name}: the slider must reach 0.7`);
  await shot(page, viewport, "exploration", "05-slider");
  const secondsB = await trainUntil(page, trainB, "explain");
  assert.ok(await trails(page) >= 10, `${viewport.name}: the trail fan must show the last tries of run B`);
  await passExplain(page, "verdict");
  const { text, numbers } = await verdictPercent(page);
  assert.match(text, /A robot that never tries anything new never finds out what works/);
  assert.deepEqual(numbers, [Math.round(expected.a.successRate * 100), Math.round(expected.b.successRate * 100)], `${viewport.name}: browser runs differ from the benchmark on seed 1337`);
  await assertVerdictEcho(page, "No, it keeps repeating the same mistakes", `${viewport.name} exploration`);
  await shot(page, viewport, "exploration", "06-verdict-trails-sigma-0.7");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "check");
  await page.getByLabel("Less, so it uses what it knows").check();
  const feedback = await page.getByText("Explore early, exploit later.").textContent();
  assert.match(feedback, new RegExp(`yours went from 0\\.70 to ${expected.b.sigmaEnd.toFixed(2).replace(".", "\\.")}`), `${viewport.name}: the check quotes the learner's own σ (${feedback})`);
  await shot(page, viewport, "exploration", "07-check");
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("heading", { name: "Try something new", level: 2 }).waitFor();
  await shot(page, viewport, "exploration", "08-done");
  const stored = JSON.parse(await page.evaluate(() => window.localStorage.getItem("train-a-robot:course")));
  assert.deepEqual(stored.lessons.exploration, { status: "done", prediction: "no", before: numbers[0] / 100, after: numbers[1] / 100 }, `${viewport.name}: stored progress`);
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
  return { a: numbers[0], b: numbers[1], secondsA, secondsB };
}

async function rewardHacking(browser, baseUrl, viewport, expected) {
  const { context, page, errors } = await freshPage(browser, viewport);
  await page.goto(`${baseUrl}/learn/reward-hacking`);
  await waitForStep(page, "goal");
  await shot(page, viewport, "reward-hacking", "02-goal");
  await page.getByRole("button", { name: "Start the lesson" }).click();
  await waitForStep(page, "predict");
  await assertPredictFrame(page, "training", `${viewport.name} reward hacking 1`);
  await page.getByLabel("Almost never reach it").check();
  await shot(page, viewport, "reward-hacking", "03-predict-1");
  await page.waitForFunction(() => !document.querySelector("button[disabled]")?.textContent?.includes("Train Run A"), null, { timeout: 30_000 });
  const secondsA = await trainUntil(page, page.getByRole("button", { name: "Train Run A" }), "explain");
  await passExplain(page, "verdict");
  const first = await verdictPercent(page);
  await assertVerdictEcho(page, "Almost never reach it", `${viewport.name} reward hacking 1`);
  assert.equal(first.numbers[0], Math.round(expected.a.successRate * 100), `${viewport.name}: run A differs from the benchmark`);
  await shot(page, viewport, "reward-hacking", "04-verdict-1");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "change");
  const nextAfterCards = page.getByRole("button", { name: "Next" });
  assert.equal(await nextAfterCards.isDisabled(), true, `${viewport.name}: the near-pay card must be chosen`);
  assert.equal(await page.getByLabel(/Reward for progress/).isDisabled(), true, `${viewport.name}: only the next run's card is open`);
  await page.getByLabel(/Reward for being near/).check();
  await shot(page, viewport, "reward-hacking", "05-cards-near-pay");
  await nextAfterCards.click();
  await waitForStep(page, "predict");
  await assertPredictFrame(page, "training", `${viewport.name} reward hacking 2`);
  await page.getByLabel("Never finish, keep driving until time runs out").check();
  await shot(page, viewport, "reward-hacking", "06-predict-2");
  const secondsB = await trainUntil(page, page.getByRole("button", { name: "Train Run B" }), "explain");
  // #68: every run gets its own explain screen before its verdict.
  await page.getByText("Reward for being near gives points for every moment", { exact: false }).waitFor();
  await passExplain(page, "verdict");
  const second = await verdictPercent(page);
  await assertVerdictEcho(page, "Never finish, keep driving until time runs out", `${viewport.name} reward hacking 2`);
  const points = second.text.match(/from (-?[\d,]+) to (-?[\d,]+)/);
  assert.ok(points, `${viewport.name}: the near-pay verdict quotes the points per try (${second.text})`);
  assert.deepEqual([Number(points[1].replace(",", "")), Number(points[2].replace(",", ""))], [Math.round(expected.b.firstReward), Math.round(expected.b.meanReward)], `${viewport.name}: browser points per try differ from the benchmark`);
  assert.equal(second.numbers[0], Math.round(expected.b.successRate * 100));
  assert.equal(await page.getByRole("img", { name: /points/ }).count(), 1, `${viewport.name}: the reward chart must be drawn`);
  await shot(page, viewport, "reward-hacking", "07-verdict-2-dual-chart");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "change");
  await page.getByLabel(/Reward for progress/).check();
  await shot(page, viewport, "reward-hacking", "08-cards-progress");
  const secondsC = await trainUntil(page, page.getByRole("button", { name: "Train Run C" }), "explain");
  await page.getByText("Reward for progress gives points for every centimetre closer", { exact: false }).waitFor();
  await passExplain(page, "verdict");
  const third = await verdictPercent(page);
  await assertVerdictEcho(page, null, `${viewport.name} reward hacking 3`);
  assert.equal(third.numbers[0], Math.round(expected.c.successRate * 100), `${viewport.name}: run C differs from the benchmark`);
  await shot(page, viewport, "reward-hacking", "09-verdict-3");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "check");
  await page.getByLabel("Driving away takes back the points coming closer earned").check();
  await page.getByText("potential-based shaping").waitFor();
  await shot(page, viewport, "reward-hacking", "10-check");
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("heading", { name: "You get what you reward", level: 2 }).waitFor();
  await shot(page, viewport, "reward-hacking", "11-done");

  await page.goto(`${baseUrl}/learn`);
  await page.getByRole("link", { name: /Lesson 4: You get what you reward, done/ }).waitFor({ timeout: 15_000 });
  assert.equal(await page.getByTestId("summary-reward-hacking").textContent(), `You guessed: Almost never reach it · ${first.numbers[0]} % → ${third.numbers[0]} %`);
  await shot(page, viewport, "reward-hacking", "12-path-done");
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
  return { a: first.numbers[0], b: second.numbers[0], c: third.numbers[0], secondsA, secondsB, secondsC };
}

const expectedExploration = await committed("exploration");
const expectedRewardHacking = await committed("reward-hacking");
const { server, url } = await startServer();
const browser = await chromium.launch({ executablePath: await chromiumExecutable() });
try {
  for (const viewport of viewports) {
    const three = await exploration(browser, url, viewport, expectedExploration);
    if (viewport.name === "desktop") await writeBrowserResults("exploration", { a: { successRate: three.a / 100, seconds: three.secondsA }, b: { successRate: three.b / 100, seconds: three.secondsB } });
    console.log(`COURSE_LESSON exploration ${viewport.name} A=${three.a}% B=${three.b}% runA=${three.secondsA.toFixed(1)}s runB=${three.secondsB.toFixed(1)}s`);
    const four = await rewardHacking(browser, url, viewport, expectedRewardHacking);
    if (viewport.name === "desktop") await writeBrowserResults("reward-hacking", { a: { successRate: four.a / 100, seconds: four.secondsA }, b: { successRate: four.b / 100, seconds: four.secondsB }, c: { successRate: four.c / 100, seconds: four.secondsC } });
    console.log(`COURSE_LESSON reward-hacking ${viewport.name} A=${four.a}% B=${four.b}% C=${four.c}% runA=${four.secondsA.toFixed(1)}s runB=${four.secondsB.toFixed(1)}s runC=${four.secondsC.toFixed(1)}s`);
  }
  console.log("course exploration and reward smoke passed");
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
