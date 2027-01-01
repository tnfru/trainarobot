// Lesson 2 end to end in headless Chromium on the built app, fresh profile, desktop and
// phone: /learn writes nothing, Run waits for a prediction, every run stops itself at its
// budget, the verdict shows both numbers, and the path shows the checkmark after a reload.
// The browser's numbers on the lesson seed must equal the committed benchmark's.
// On the desktop the arena fills the viewport under the header mid-run and at the verdict
// (#52); no page of the lesson scrolls sideways.
// Needs a build (`npm run build`). Optional env: COURSE_SCREENSHOT_DIR (PR evidence),
// COURSE_BROWSER_RESULTS (JSON for `course-benchmark.ts --browser=`).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { assertArenaFillsStage, assertNoSidewaysScroll, assertVerdictEcho, chromiumExecutable, delay, passExplain, startServer } from "./course-browser.mjs";

const screenshotDir = process.env.COURSE_SCREENSHOT_DIR;
const browserResultsPath = process.env.COURSE_BROWSER_RESULTS;
const RUN_TIMEOUT_MS = 180_000;
const viewports = [
  { name: "desktop", width: 1440, height: 900, optionalRun: true, stage: true },
  { name: "phone", width: 390, height: 844, optionalRun: false, isMobile: true, hasTouch: true },
];

/** Every screen of the lesson: nothing scrolls sideways, and on the desktop the arena is the page. */
async function shot(page, viewport, name) {
  await assertNoSidewaysScroll(page, `${viewport.name} ${name}`);
  if (viewport.stage && !name.includes("path")) await assertArenaFillsStage(page, `${viewport.name} ${name}`);
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, `${viewport.name}-${name}.png`) });
}

const storageKeys = (page) => page.evaluate(() => Object.keys(window.localStorage));

async function waitForStep(page, expected) {
  await page.waitForSelector(`[data-step="${expected}"]`, { timeout: RUN_TIMEOUT_MS });
}

async function trainUntil(page, button, nextStep) {
  const started = Date.now();
  await button.click();
  await waitForStep(page, nextStep);
  return (Date.now() - started) / 1000;
}

async function runLesson(browser, baseUrl, viewport) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(baseUrl);
  await page.getByTestId("landing-primary").waitFor();
  await page.goto(`${baseUrl}/learn`);
  await page.getByRole("link", { name: /Lesson 2: How big a step/ }).waitFor();
  await delay(300);
  assert.deepEqual(await storageKeys(page), [], `${viewport.name}: visiting /learn must not write localStorage`);
  await shot(page, viewport, "01-path");

  await page.getByRole("link", { name: /Lesson 2: How big a step/ }).click();
  await page.waitForURL("**/learn/learning-rate/");
  await waitForStep(page, "goal");
  assert.deepEqual(await storageKeys(page), [], `${viewport.name}: opening a lesson must not write localStorage`);
  await shot(page, viewport, "02-goal");
  await page.getByRole("button", { name: "Start the lesson" }).click();
  assert.deepEqual(await storageKeys(page), ["train-a-robot:course"], `${viewport.name}: starting a lesson writes the course key only`);

  await waitForStep(page, "predict");
  const trainA = page.getByRole("button", { name: "Train Run A" });
  assert.equal(await trainA.isDisabled(), true, `${viewport.name}: Run must wait for a prediction`);
  // #60: the step says it is a guess that the training answers, before the choices.
  assert.equal(await page.getByRole("heading", { name: "Your guess: what do you think happens when the robot trains?" }).isVisible(), true, `${viewport.name}: the predict step names itself a guess`);
  assert.equal(await page.getByText("There is no wrong answer. You'll see what really happened after the training.").isVisible(), true, `${viewport.name}: the predict step says the guess is not graded and when the result comes`);
  await shot(page, viewport, "03-predict");
  // #128: every answer is in view above the sticky button, and the button says what it waits for.
  const lastAnswer = await page.getByText("stop learning", { exact: true }).boundingBox();
  const bar = await trainA.boundingBox();
  assert.ok(lastAnswer.y + lastAnswer.height <= bar.y, `${viewport.name}: the last answer (${lastAnswer.y}) ends above the button (${bar.y})`);
  await page.getByText("Pick an answer first").waitFor();
  await page.getByLabel("learn faster").check();
  assert.equal(await page.getByText("Pick an answer first").count(), 0, `${viewport.name}: the hint goes with the answer`);
  await page.waitForFunction(() => !document.querySelector("button[disabled]")?.textContent?.includes("Train Run A"), null, { timeout: 30_000 });
  const startedA = Date.now();
  await trainA.click();
  await page.locator("canvas.arena-canvas[data-replay-frame]").waitFor({ timeout: RUN_TIMEOUT_MS });
  await shot(page, viewport, "03b-mid-run");
  // #128: the phone shrinks the card during a run, but keeps the line that says what is going on.
  assert.equal(await page.getByTestId("step-why").isVisible(), true, `${viewport.name}: a run says why it runs`);
  // #128: inside the floor the caption covered the robot near the wall; it has its own line under the floor.
  await page.getByTestId("replay-caption").waitFor({ timeout: 10_000 });
  await page.waitForFunction(() => {
    const caption = document.querySelector('[data-testid="replay-caption"]')?.getBoundingClientRect();
    return caption && caption.top >= document.querySelector(".arena-viewport").getBoundingClientRect().bottom;
  }, null, { timeout: 2_000 });
  if (!viewport.isMobile) {
    // A laptop's height limits the floor; the caption still fits between it and the chart.
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForFunction(() => {
      const caption = document.querySelector('[data-testid="replay-caption"]')?.getBoundingClientRect();
      return caption && innerHeight === 768 && caption.top >= document.querySelector(".arena-viewport").getBoundingClientRect().bottom && caption.bottom <= document.querySelector("figure").parentElement.getBoundingClientRect().top;
    }, null, { timeout: 5_000 });
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
  }
  await waitForStep(page, "change");
  const secondsA = (Date.now() - startedA) / 1000;
  await shot(page, viewport, "04-change");

  const slider = page.getByRole("slider");
  const trainB = page.getByRole("button", { name: "Train Run B" });
  assert.equal(await trainB.isDisabled(), true, `${viewport.name}: run B needs a changed learning rate`);
  await slider.focus();
  for (let index = 0; index < 4; index += 1) await slider.press("ArrowRight");
  assert.equal(await page.getByTestId("control-value").textContent(), "0.001", `${viewport.name}: the slider must reach 0.001`);
  await shot(page, viewport, "05-slider");
  const secondsB = await trainUntil(page, trainB, "explain");
  // #61: the runs come first, then what they mean, then the verdict.
  await shot(page, viewport, "06a-explain");
  await passExplain(page, "verdict");
  const verdict = await page.getByTestId("verdict-text").textContent();
  const numbers = verdict?.match(/(\d+) % → (\d+) %/);
  assert.ok(numbers, `${viewport.name}: the verdict must show both numbers (${verdict})`);
  await assertVerdictEcho(page, "learn faster", viewport.name);
  await shot(page, viewport, "06-verdict");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "optional");
  let c = null;
  let secondsC = null;
  if (viewport.optionalRun) {
    secondsC = await trainUntil(page, page.getByRole("button", { name: /Train Run C/ }), "optional-after");
    // #53: an optional run changes screens without a step change; its button's focus moves on with them.
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), "rail-step-current", `${viewport.name}: the optional run's screens keep the focus in the rail`);
    const after = await page.locator('[data-step="optional-after"]').textContent();
    c = Number(after?.match(/reached (\d+) %/)?.[1]);
    await shot(page, viewport, "07-run-c");
    await page.getByRole("button", { name: "Next" }).click();
  } else {
    await page.getByRole("button", { name: "Skip" }).click();
  }

  await waitForStep(page, "check");
  // #53: the rail checks run C only when it ran.
  assert.equal(await page.locator("[data-state]", { hasText: "Extra: Run C" }).getAttribute("data-state"), viewport.optionalRun ? "done" : "skipped", `${viewport.name}: the rail's line for run C`);
  await page.getByLabel("Lower the learning rate").check();
  await page.getByText("Big changes per update").waitFor();
  await shot(page, viewport, "08-check");
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("heading", { name: "How big a step", level: 2 }).waitFor();
  await shot(page, viewport, "09-done");

  await page.goto(`${baseUrl}/learn`);
  await page.getByRole("link", { name: /Lesson 2: How big a step, done/ }).waitFor({ timeout: 15_000 });
  assert.equal(await page.getByTestId("summary-learning-rate").textContent(), `You guessed: learn faster · ${numbers[1]} % → ${numbers[2]} %`, `${viewport.name}: the path shows the stored prediction and numbers`);
  await shot(page, viewport, "10-path-done");
  const stored = JSON.parse(await page.evaluate(() => window.localStorage.getItem("train-a-robot:course")));
  assert.equal(stored.lessons["learning-rate"].status, "done");
  assert.equal(stored.lessons["learning-rate"].prediction, "faster");
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
  return { a: Number(numbers[1]), b: Number(numbers[2]), c, secondsA, secondsB, secondsC };
}

const committed = JSON.parse(await readFile(new URL("../experiments/course/learning-rate/results.json", import.meta.url), "utf8"));
const node1337 = committed.runs["1337"];
const executablePath = await chromiumExecutable();
const { server, url } = await startServer();
let browser = null;
try {
  browser = await chromium.launch({ executablePath });
  const results = {};
  for (const viewport of viewports) {
    results[viewport.name] = await runLesson(browser, url, viewport);
    const result = results[viewport.name];
    console.log(`COURSE_LESSON ${viewport.name} A=${result.a}% B=${result.b}% C=${result.c ?? "-"}% runA=${result.secondsA.toFixed(1)}s runB=${result.secondsB.toFixed(1)}s runC=${result.secondsC?.toFixed(1) ?? "-"}s`);
    // Same seed, same config, same engine: the browser reproduces the benchmark exactly.
    assert.equal(result.a, Math.round(node1337.a.successRate * 100), `${viewport.name}: run A differs from the benchmark on seed 1337`);
    assert.equal(result.b, Math.round(node1337.b.successRate * 100), `${viewport.name}: run B differs from the benchmark on seed 1337`);
    if (result.c !== null) assert.equal(result.c, Math.round(node1337.c.successRate * 100), `${viewport.name}: run C differs from the benchmark on seed 1337`);
  }
  if (browserResultsPath) {
    const desktop = results.desktop;
    await writeFile(browserResultsPath, `${JSON.stringify({
      seed: 1337,
      runs: {
        a: { successRate: desktop.a / 100, seconds: desktop.secondsA },
        b: { successRate: desktop.b / 100, seconds: desktop.secondsB },
        ...(desktop.c === null ? {} : { c: { successRate: desktop.c / 100, seconds: desktop.secondsC } }),
      },
    }, null, 2)}\n`);
  }
  console.log("course lesson smoke passed");
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
