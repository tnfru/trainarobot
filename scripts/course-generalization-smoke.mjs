// Lesson 9 end to end in headless Chromium on the built app, fresh profile: on desktop both
// robots train live, on the phone the speed guard trips (forced) and the learner takes the
// robots trained for them. Either way both robots take the held-out test and the bars show
// practice and test. The numbers on the lesson seed equal the committed benchmark's, except
// live robot B: Chromium and Node differ in the last bit of Math.atan2, sin, cos, exp and
// log, and over a 60k run on random floors that changes outcomes (experiments/course/
// generalization/notes.md). There the pass checks the lesson's claims on the browser's own
// numbers; the bundled robots on the phone pass still match Node exactly.
// Needs a build (`npm run build`). Optional env: COURSE_SCREENSHOT_DIR (PR evidence),
// COURSE_BROWSER_RESULTS_DIR (generalization.json for `course-benchmark.ts --browser=`),
// COURSE_SLOW_DEVICE=1 (phone only, long timeouts: the mid-range phone check, run it under a
// CPU quota, e.g. `systemd-run --user --scope -p CPUQuota=25% node scripts/…`; the speed
// guard must trip by itself there, and the learner takes the robots trained for them).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { assertPredictFrame, assertVerdictEcho, chromiumExecutable, passExplain, startServer } from "./course-browser.mjs";

const SLUG = "generalization";
// SEED in lib/course/lessons/generalization.ts: robot B is far from every threshold on it.
const LESSON_SEED = 101;
const screenshotDir = process.env.COURSE_SCREENSHOT_DIR;
const browserResultsDir = process.env.COURSE_BROWSER_RESULTS_DIR;
const slowDevice = process.env.COURSE_SLOW_DEVICE === "1";
const RUN_TIMEOUT_MS = slowDevice ? 1_800_000 : 300_000;
const passes = slowDevice
  ? [{ name: "phone-slow", width: 390, height: 844, isMobile: true, hasTouch: true, trainedForYou: true, forceSlow: false }]
  : [
    { name: "desktop", width: 1440, height: 900, trainedForYou: false, forceSlow: false },
    { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true, trainedForYou: true, forceSlow: true },
  ];

async function shot(page, pass, name) {
  if (!screenshotDir) return;
  await mkdir(join(screenshotDir, SLUG), { recursive: true });
  await page.screenshot({ path: join(screenshotDir, SLUG, `${pass.name}-${name}.png`), fullPage: pass.isMobile ?? false });
}

const waitForStep = (page, expected) => page.waitForSelector(`[data-step="${expected}"]`, { timeout: RUN_TIMEOUT_MS });
const points = (rate) => Math.round(rate * 100);
/** `clearChange` in lib/course/lesson.ts: at least 10 whole points. */
const clearlyBelow = (rate, other) => other - rate >= 10;

/** Trains the robot live, or takes the bundled one once the (forced) speed guard offers it. */
async function train(page, pass, label) {
  const started = Date.now();
  if (pass.trainedForYou) {
    await page.getByTestId("speed-guard").waitFor({ timeout: pass.forceSlow ? 60_000 : RUN_TIMEOUT_MS });
    await shot(page, pass, `speed-guard-${label}`);
    await page.getByRole("button", { name: "Use a robot trained for you" }).click();
  }
  return started;
}

/** The test step tests every robot so far; Next unlocks once it is done. */
async function takeTest(page, pass, label) {
  await waitForStep(page, "test");
  await page.getByRole("button", { name: "Start the test" }).click();
  await page.getByRole("button", { name: "Next" }).waitFor({ timeout: RUN_TIMEOUT_MS });
  await shot(page, pass, `test-${label}`);
  await page.getByRole("button", { name: "Next" }).click();
}

async function bars(page, id) {
  const bar = page.getByTestId(`bars-${id}`);
  await bar.waitFor();
  return { practice: Number(await bar.getAttribute("data-practice")), test: Number(await bar.getAttribute("data-test")) };
}

async function lesson(browser, baseUrl, pass, expected) {
  const context = await browser.newContext({ viewport: { width: pass.width, height: pass.height }, isMobile: pass.isMobile ?? false, hasTouch: pass.hasTouch ?? false });
  if (pass.forceSlow) await context.addInitScript(() => { window.__trainARobotForceProjectedSeconds = 120; });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${baseUrl}/learn`);
  await page.getByRole("link", { name: /Lesson 9: A floor it has never seen/ }).click();
  await page.waitForURL(`**/learn/${SLUG}/`);
  await waitForStep(page, "goal");
  await shot(page, pass, "02-goal");
  const startButton = page.getByRole("button", { name: "Start the lesson" });
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((button) => button.textContent === "Start the lesson" && !button.disabled), null, { timeout: 30_000 });
  await startButton.click();
  await waitForStep(page, "run");
  const startedA = await train(page, pass, "a");
  await page.locator("canvas.arena-canvas[data-replay-frame]").waitFor({ timeout: RUN_TIMEOUT_MS });
  await shot(page, pass, "03-run-a");
  await waitForStep(page, "explain");
  const secondsA = (Date.now() - startedA) / 1000;
  // #61: practice success, the test and generalisation are explained before the guess.
  await page.getByText("A test measures generalisation:", { exact: false }).waitFor();
  await passExplain(page, "predict");
  const practiceA = points(expected.a.successRate);
  await page.getByText(`It scores ${practiceA} % on its practice floor. On 50 floors it has never seen, it will score…`).waitFor();
  await assertPredictFrame(page, "test", pass.name);
  await page.getByLabel("Much lower").check();
  await shot(page, pass, "04-predict");
  await page.getByRole("button", { name: "Next" }).click();
  await takeTest(page, pass, "a");

  await waitForStep(page, "verdict");
  const verdictA = await page.getByTestId("verdict-text").textContent();
  assert.equal(verdictA, `${practiceA} % → ${points(expected.a.frozenTest)} %. It memorised where the blocks are instead of learning to dodge them.`, `${pass.name}: robot A's verdict`);
  await assertVerdictEcho(page, "Much lower", `${pass.name} robot A`);
  const barsA = await bars(page, "a");
  assert.deepEqual(barsA, { practice: practiceA, test: points(expected.a.frozenTest) }, `${pass.name}: robot A's bars equal the benchmark on the lesson seed`);
  await shot(page, pass, "05-bars-robot-a");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "goal");
  await page.getByText("Train a second robot").waitFor();
  await shot(page, pass, "06-change");
  await page.getByRole("button", { name: "Train Robot B", exact: true }).click();
  await waitForStep(page, "run");
  const startedB = await train(page, pass, "b");
  // Training time only, like robot A's: the test step waits for a click.
  await waitForStep(page, "test");
  const secondsB = (Date.now() - startedB) / 1000;
  await takeTest(page, pass, "both");
  // #68: robot B's run gets its own explain screen before its verdict.
  await page.getByText("Robot B never met the same floor twice", { exact: false }).waitFor();
  await passExplain(page, "verdict");
  const barsB = await bars(page, "b");
  if (pass.trainedForYou) {
    assert.deepEqual(barsB, { practice: points(expected.b.successRate), test: points(expected.b.frozenTest) }, `${pass.name}: robot B's bars equal the benchmark on the lesson seed`);
  } else {
    // The claims of lib/course/lessons/generalization.ts on the browser's own numbers.
    assert.ok(clearlyBelow(barsA.test, barsA.practice), `${pass.name}: robot A drops on new floors (${JSON.stringify(barsA)})`);
    assert.ok(clearlyBelow(barsB.practice, barsA.practice), `${pass.name}: robot B practises clearly lower than robot A (${barsB.practice} vs ${barsA.practice})`);
    assert.ok(!clearlyBelow(barsB.test, barsB.practice), `${pass.name}: robot B shows no clear drop on new floors (${JSON.stringify(barsB)})`);
  }
  assert.deepEqual(await bars(page, "a"), barsA, `${pass.name}: robot A's bars stay`);
  const verdictB = await page.getByTestId("verdict-text").textContent();
  await assertVerdictEcho(page, null, `${pass.name} robot B`);
  assert.equal(verdictB, `Lower on practice, but no clear drop on new floors: ${barsB.practice} % and ${barsB.test} %.`, `${pass.name}: robot B's verdict`);
  await shot(page, pass, "07-bars-both-robots");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "check");
  await page.getByLabel("Test it on floors it never trained on").check();
  await shot(page, pass, "08-check");
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("heading", { name: "A floor it has never seen", level: 2 }).waitFor();
  await shot(page, pass, "09-done");
  const stored = JSON.parse(await page.evaluate(() => window.localStorage.getItem("train-a-robot:course")));
  assert.deepEqual(stored.lessons[SLUG], { status: "done", prediction: "lower", before: expected.a.successRate, after: expected.a.frozenTest }, `${pass.name}: stored progress is robot A's practice and test`);
  assert.deepEqual(errors, [], `${pass.name}: page errors`);
  await context.close();
  return { barsA, barsB, secondsA, secondsB };
}

const expected = JSON.parse(await readFile(new URL(`../experiments/course/${SLUG}/results.json`, import.meta.url), "utf8")).runs[String(LESSON_SEED)];
const { server, url } = await startServer();
const browser = await chromium.launch({ executablePath: await chromiumExecutable() });
try {
  const results = {};
  for (const pass of passes) {
    const result = await lesson(browser, url, pass, expected);
    results[pass.name] = result;
    console.log(`COURSE_LESSON ${SLUG} ${pass.name}${pass.trainedForYou ? " trained-for-you" : ""} A=${result.barsA.practice}%→${result.barsA.test}% B=${result.barsB.practice}%→${result.barsB.test}% runA=${result.secondsA.toFixed(1)}s runB=${result.secondsB.toFixed(1)}s`);
  }
  if (browserResultsDir && results.desktop) {
    await mkdir(browserResultsDir, { recursive: true });
    const { barsA, barsB, secondsA, secondsB } = results.desktop;
    await writeFile(join(browserResultsDir, `${SLUG}.json`), `${JSON.stringify({ seed: LESSON_SEED, runs: {
      a: { successRate: barsA.practice / 100, frozenTest: barsA.test / 100, seconds: secondsA },
      b: { successRate: barsB.practice / 100, frozenTest: barsB.test / 100, seconds: secondsB },
    } }, null, 2)}\n`);
  }
  console.log("course generalization smoke passed");
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
