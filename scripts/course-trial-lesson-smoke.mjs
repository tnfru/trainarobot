// Lesson 1 end to end in headless Chromium on the built app, fresh profile, desktop with
// keys and phone with the touch stick: drive until the try ends while the reward ticker
// changes, name the robot, guess, train exactly one fixed-budget run, explain, verdict, check,
// done; the name and the checkmark survive a reload. The touch stick must not scroll the
// page, and the browser's number on the lesson seed must equal the committed benchmark's.
// The course rail (#53): on the desktop every lesson beside the arena with Lesson 1 open and
// its step marked, on the phone a strip above the arena that opens the list; success cues
// never take a click or a key, and reduced motion shows them without animation.
// Needs a build (`npm run build`). Optional env: COURSE_SCREENSHOT_DIR (PR evidence),
// COURSE_BROWSER_RESULTS (JSON for `course-benchmark.ts trial-and-error --browser=`).
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { COURSE_LESSONS } from "../lib/course/registry.ts";
import { railSteps } from "../lib/course/step-guide.ts";
import { assertPredictFrame, assertVerdictEcho, chromiumExecutable, delay, screenshot, startServer } from "./course-browser.mjs";

const screenshotDir = process.env.COURSE_SCREENSHOT_DIR;
const browserResultsPath = process.env.COURSE_BROWSER_RESULTS;
const RUN_TIMEOUT_MS = 180_000;
/** The time limit is 360 steps at 12.5 Hz; a try never lasts much longer than half a minute. */
const DRIVE_TIMEOUT_MS = 60_000;
const ROBOT_NAME = "Pebble";
const viewports = [
  { name: "desktop", width: 1440, height: 900, input: "keys" },
  { name: "phone", width: 390, height: 844, input: "stick", isMobile: true, hasTouch: true },
];

const shot = (page, viewport, name) => screenshot(page, screenshotDir, `trial-${viewport.name}-${name}`);
const storageKeys = (page) => page.evaluate(() => Object.keys(window.localStorage));

async function waitForStep(page, expected, timeout = RUN_TIMEOUT_MS) {
  await page.waitForSelector(`[data-step="${expected}"]`, { timeout });
}

const box = (page, selector) => page.locator(selector).first().evaluate((element) => {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  return { left, right, top, bottom };
});

/** Issue #53: the course is there from the first screen of Lesson 1, with the drive marked. */
async function assertRail(page, viewport) {
  const current = page.getByTestId("rail-step-current");
  assert.equal((await current.locator("span").first().textContent()), "Drive it yourself", `${viewport.name}: the goal screen marks the drive`);
  assert.equal(await current.getAttribute("aria-current"), "step");
  assert.equal(await page.getByTestId("step-why").textContent(), "Drive to the goal yourself: this is what the robot will have to learn.");
  const floor = await box(page, ".arena-viewport");
  if (viewport.name === "desktop") {
    assert.equal(await page.getByTestId("rail-lesson").count(), COURSE_LESSONS.length, "desktop: the rail lists every lesson");
    for (const lesson of COURSE_LESSONS.slice(1)) assert.ok(await page.getByRole("link", { name: `Lesson ${lesson.number}: ${lesson.title}` }).isVisible(), `desktop: Lesson ${lesson.number} is in the rail`);
    assert.ok(!(await page.getByTestId("course-strip").isVisible()), "desktop: no strip, the rail holds the list");
    assert.ok((await box(page, '[data-testid="course-rail"]')).right <= floor.left, "desktop: the rail is left of the floor");
    return;
  }
  const strip = page.getByTestId("course-strip");
  assert.ok((await box(page, '[data-testid="course-strip"]')).bottom <= floor.top, "phone: the strip sits above the arena");
  assert.equal(await strip.getByRole("button").textContent(), `Lesson 1 of ${COURSE_LESSONS.length}Drive it yourself · 1/${railSteps(COURSE_LESSONS[0]).length}`, "phone: the strip says where the learner is");
  const list = page.locator(`#${await strip.getByRole("button").getAttribute("aria-controls")}`);
  assert.equal(await list.isVisible(), false, "phone: the list opens on demand");
  await strip.getByRole("button").click();
  assert.equal(await list.getByTestId("strip-lesson").count(), COURSE_LESSONS.length, "phone: the strip opens every lesson");
  assert.ok(await list.getByRole("link", { name: `Lesson ${COURSE_LESSONS.length}: ${COURSE_LESSONS.at(-1).title}` }).isVisible(), "phone: the open list shows the last lesson");
  await shot(page, viewport, "02-strip-open");
  await strip.getByRole("button").click();
  assert.equal(await list.isVisible(), false);
}

/**
 * Tests each success cue in the page the moment it appears: a cue lives 900 ms, which a
 * round trip from here or a still on a busy host can outlast. `plan` names, per cue text,
 * the presses to try on it: a repeating key, a new key press, a pointer press.
 */
function watchCues(plan) {
  window.__cues = [];
  const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const press = { repeat: () => new KeyboardEvent("keydown", { code: "ArrowUp", key: "ArrowUp", repeat: true }), key: () => new KeyboardEvent("keydown", { code: "ShiftLeft", key: "Shift" }), pointer: () => new PointerEvent("pointerdown") };
  new MutationObserver(async (records) => {
    const cues = records.flatMap((record) => [...record.addedNodes]).filter((node) => node instanceof HTMLElement && node.dataset.testid === "success-cue");
    for (const cue of cues) {
      const { left, top, width, height } = cue.getBoundingClientRect();
      // What a click on the cue's middle lands on: the hit test skips an element that takes no pointer.
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      const result = { text: cue.textContent, animations: cue.getAnimations().length, pageAnimations: document.getAnimations().length, hit: hit === null ? null : cue.contains(hit) ? "cue" : "page" };
      // The cue listens from its effect on, which runs after this insertion.
      await frames();
      for (const kind of plan[cue.textContent] ?? []) {
        window.dispatchEvent(press[kind]());
        await frames();
        result[kind] = cue.isConnected ? "shown" : "gone";
      }
      window.__cues.push(result);
    }
  }).observe(document.body, { childList: true, subtree: true });
}

/** The watcher's result for the cue with `text`, once it appeared. */
async function cueResult(page, text, timeout = RUN_TIMEOUT_MS) {
  await page.waitForFunction((wanted) => window.__cues?.some((cue) => cue.text === wanted), text, { timeout });
  return page.evaluate((wanted) => window.__cues.find((cue) => cue.text === wanted), text);
}

async function driveState(page) {
  return page.getByTestId("drive-goal").evaluate((element) => ({
    bearing: Number(element.dataset.bearing),
    steps: Number(element.dataset.steps),
    done: element.dataset.done === "true",
    total: Number(document.querySelector('[data-testid="reward-ticker"]')?.dataset.total),
  }));
}

/** Steers by the goal arrow, like a learner would: turn toward it, then drive ahead. */
function steering(bearing) {
  if (bearing > 0.15) return "right";
  if (bearing < -0.15) return "left";
  return "ahead";
}

async function driveWithKeys(page) {
  const keys = { right: "ArrowRight", left: "ArrowLeft", ahead: "ArrowUp" };
  let held = null;
  const totals = new Set();
  const deadline = Date.now() + DRIVE_TIMEOUT_MS;
  for (let state = await driveState(page); !state.done; state = await driveState(page)) {
    assert.ok(Date.now() < deadline, "the drive must end at the goal, a wall or the time limit");
    totals.add(state.total);
    const key = keys[steering(state.bearing)];
    if (key !== held) {
      if (held) await page.keyboard.up(held);
      await page.keyboard.down(key);
      held = key;
    }
    await delay(40);
  }
  if (held) await page.keyboard.up(held);
  return totals;
}

async function driveWithStick(page, context) {
  const stick = page.getByTestId("touch-stick");
  // Without touch-action: none the browser claims the drag as a scroll and cancels the stick's pointer.
  assert.equal(await stick.evaluate((element) => getComputedStyle(element).touchAction), "none");
  const box = await stick.boundingBox();
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const radius = box.width / 2;
  const offsets = { right: { x: 0.9, y: -0.35 }, left: { x: -0.9, y: -0.35 }, ahead: { x: 0, y: -0.95 } };
  const cdp = await context.newCDPSession(page);
  const touch = (type, point) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: point ? [{ x: point.x, y: point.y, id: 1 }] : [] });
  const scrollBefore = await page.evaluate(() => window.scrollY);
  const totals = new Set();
  await touch("touchStart", centre);
  const deadline = Date.now() + DRIVE_TIMEOUT_MS;
  for (let state = await driveState(page); !state.done; state = await driveState(page)) {
    assert.ok(Date.now() < deadline, "the drive must end at the goal, a wall or the time limit");
    totals.add(state.total);
    const offset = offsets[steering(state.bearing)];
    await touch("touchMove", { x: centre.x + offset.x * radius, y: centre.y + offset.y * radius });
    await delay(40);
  }
  await touch("touchEnd", null);
  assert.equal(await page.evaluate(() => window.scrollY), scrollBefore, "dragging the touch stick must not scroll the page");
  // A cancelled stick leaves the robot standing until the time limit; a working one ends at the goal or a wall.
  assert.match(await page.locator('[data-step="drive"]').textContent(), /You reached the goal\.|You hit a wall\./, "steering with the stick alone drives the robot");
  return totals;
}

async function runLesson(browser, baseUrl, viewport) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${baseUrl}/learn`);
  const lessonLink = page.getByRole("link", { name: /Lesson 1: Trial and error/ });
  await lessonLink.waitFor();
  await delay(300);
  assert.deepEqual(await storageKeys(page), [], `${viewport.name}: visiting /learn must not write localStorage`);
  await shot(page, viewport, "01-path");

  await lessonLink.click();
  await page.waitForURL("**/learn/trial-and-error/");
  await waitForStep(page, "goal");
  // Desktop: a held key's repeats leave the done cue, a new press ends it. Phone: a pointer press ends the robot's first-goal cue.
  await page.evaluate(watchCues, viewport.input === "keys" ? { "Lesson 1 done": ["repeat", "key"] } : { "First goal!": ["pointer"] });
  await page.getByText("You only see what it sees").waitFor();
  await assertRail(page, viewport);
  await shot(page, viewport, "02-goal");
  await page.getByRole("button", { name: "Start the lesson" }).click();
  assert.deepEqual(await storageKeys(page), ["train-a-robot:course"], `${viewport.name}: starting a lesson writes the course key only`);

  await waitForStep(page, "drive");
  await page.getByTestId("drive-canvas").waitFor();
  await page.getByTestId("drive-goal").waitFor();
  await delay(500);
  assert.equal((await driveState(page)).steps, 0, `${viewport.name}: the clock waits for the first input`);
  // A learner who cannot drive (a screen reader takes the arrow keys) still gets past the drive.
  assert.ok(await page.getByRole("button", { name: "Skip the drive" }).isVisible(), `${viewport.name}: the drive can be skipped before it ends`);
  if (viewport.isMobile) {
    // The learner's first action (#128): the whole stick shows above the sticky bar, also on a short phone.
    await page.setViewportSize({ width: viewport.width, height: 620 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const stickBottom = await page.getByTestId("touch-stick").evaluate((element) => element.getBoundingClientRect().bottom);
    const barTop = await page.getByRole("button", { name: "Skip the drive" }).evaluate((element) => element.parentElement.getBoundingClientRect().top);
    assert.ok(stickBottom <= Math.min(barTop, 620), `${viewport.name}: the stick ends at ${stickBottom}px, the bar over it starts at ${barTop}px`);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
  }
  // Without a keyboard the stick is the only way to drive, on any screen.
  assert.ok(await page.getByTestId("touch-stick").isVisible(), `${viewport.name}: the stick shows`);
  await shot(page, viewport, "03-drive-start");
  const started = Date.now();
  const totals = viewport.input === "keys" ? await driveWithKeys(page) : await driveWithStick(page, context);
  const driveSeconds = (Date.now() - started) / 1000;
  const final = await driveState(page);
  assert.ok(totals.size > 3, `${viewport.name}: the reward ticker changes while driving (${[...totals].join(", ")})`);
  assert.notEqual(final.total, 0);
  const ending = await page.locator('[data-step="drive"]').textContent();
  // Steering by the goal arrow ends at the goal or a wall; standing until the time limit means the input never reached the robot.
  assert.match(ending, /You reached the goal\.|You hit a wall\./, `${viewport.name}: the ${viewport.input} drove the robot`);
  assert.match(ending, /That number is your reward/);
  const terms = await page.locator("[data-term]").allTextContents();
  assert.equal(terms.length, 4, `${viewport.name}: the ticker shows progress, time, crash and goal`);
  await shot(page, viewport, "04-drive-end");
  if (viewport.name === "phone") {
    // The phone page is taller than the screen: after the try, the arrow keys scroll it again.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction(() => window.scrollY > 0, null, { timeout: 5_000 });
    await page.evaluate(() => window.scrollTo(0, 0));
  }

  await page.getByRole("button", { name: "Next" }).click();
  await waitForStep(page, "name");
  const nameField = page.getByLabel("Give your robot a name.");
  assert.equal(await nameField.inputValue(), "", `${viewport.name}: a fresh profile has no stored name`);
  assert.equal(await nameField.getAttribute("placeholder"), "Robo", `${viewport.name}: the default name Robo is a placeholder, not a stored value`);
  await nameField.fill(ROBOT_NAME);
  await shot(page, viewport, "05-name");
  const stored = () => page.evaluate(() => JSON.parse(window.localStorage.getItem("train-a-robot:course")));
  if (viewport.input === "keys") {
    // A keyboard learner keeps their place: the next screen takes the focus the button had.
    await page.getByRole("button", { name: "Continue" }).focus();
    await page.keyboard.press("Enter");
    await waitForStep(page, "predict");
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), "rail-step-current", "desktop: the focus moves to the new step");
  } else {
    await page.getByRole("button", { name: "Continue" }).click();
  }
  assert.equal((await stored()).robotName, ROBOT_NAME, `${viewport.name}: the name is stored in the course progress`);

  await waitForStep(page, "predict");
  await page.getByText(`${ROBOT_NAME} has never driven.`).waitFor();
  const train = page.getByRole("button", { name: "Train", exact: true });
  assert.equal(await train.isDisabled(), true, `${viewport.name}: Train waits for a prediction`);
  await assertPredictFrame(page, "training", viewport.name);
  await page.getByLabel("sometimes").check();
  await shot(page, viewport, "06-predict");
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((button) => button.textContent === "Train" && !button.disabled), null, { timeout: 30_000 });
  const runStarted = Date.now();
  await train.click();
  await waitForStep(page, "run");
  // On a phone the running card shrinks to one line of why (#128) and its status, so the run text is in the page but hidden.
  const runText = page.getByText("Every try ends at the goal, at a wall, or when time runs out.");
  await runText.waitFor({ state: "attached" });
  assert.equal(await page.getByTestId("step-why").isVisible(), true, `${viewport.name}: a run says why it runs`);
  if (viewport.name === "phone") assert.equal(await runText.isVisible(), false, "phone: the running card leaves out the run text");
  // The cue shows on the arena, which a phone has at the top of the page.
  if (viewport.name === "phone") await page.evaluate(() => window.scrollTo(0, 0));
  const firstGoalCue = await cueResult(page, "First goal!");
  await shot(page, viewport, "07-first-goal-cue");
  assert.equal(firstGoalCue.hit, "page", `${viewport.name}: a click on the first-goal cue lands on the page`);
  if (viewport.name === "phone") assert.equal(firstGoalCue.pointer, "gone", "phone: a pointer press ends the cue at once");
  const firstGoal = page.getByTestId("first-goal");
  await firstGoal.waitFor();
  const firstGoalTry = Number((await firstGoal.textContent()).match(/^First goal! Try (\d+)\.$/)?.[1]);
  assert.ok(firstGoalTry > 0, `${viewport.name}: the first-goal event names the try`);
  await page.getByTestId("replay-caption").waitFor();
  assert.match(await page.getByTestId("replay-caption").textContent(), /^Try [\d,]+ of [\d,]+ · (reached the goal|hit a wall|time ran out)$/);
  await shot(page, viewport, "07-run");
  await waitForStep(page, "explain");
  const runSeconds = (Date.now() - runStarted) / 1000;
  // The run screen has no button: the focus it held moves on with the run's end.
  if (viewport.input === "keys") assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), "rail-step-current", "desktop: the explain screen takes the focus after the run");
  // #61: what the run showed comes before the verdict and the question.
  await page.getByText(`${ROBOT_NAME} is the agent, the one that acts and learns from what happens`, { exact: false }).waitFor();
  await shot(page, viewport, "07b-explain");
  await page.getByRole("button", { name: "Next" }).click();
  await waitForStep(page, "verdict");
  const verdict = await page.getByTestId("verdict-text").textContent();
  const a = Number(verdict?.match(/It reached the goal in (\d+) % of its last 100 tries\./)?.[1]);
  assert.ok(Number.isFinite(a), `${viewport.name}: the verdict shows the number (${verdict})`);
  await assertVerdictEcho(page, "sometimes", viewport.name);
  await shot(page, viewport, "08-verdict");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "check");
  await page.getByText(`Where did ${ROBOT_NAME}'s driving come from?`).waitFor();
  await page.getByLabel("It tried actions and kept what earned points").check();
  await page.getByText("It never saw your drive.").waitFor();
  await shot(page, viewport, "09-check");
  // The desktop finishes under reduced motion: the cue shows its end state, nothing moves.
  if (viewport.name === "desktop") await page.emulateMedia({ reducedMotion: "reduce" });
  // The phone's cue sits on the arena at the top of the page; the hit test needs it on screen.
  if (viewport.name === "phone") await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("button", { name: "Finish" }).click();
  await shot(page, viewport, "10-done-cue");
  const doneCue = await cueResult(page, "Lesson 1 done", 10_000);
  assert.equal(doneCue.hit, "page", `${viewport.name}: a click on the done cue lands on the page, 0 dropped`);
  if (viewport.name === "desktop") {
    assert.equal(doneCue.pageAnimations, 0, "desktop: reduced motion runs no animation");
    assert.equal(doneCue.repeat, "shown", "desktop: a repeating key leaves the cue");
    assert.equal(doneCue.key, "gone", "desktop: a key press ends the cue at once");
  } else {
    assert.ok(doneCue.animations > 0, "phone: the cue animates");
  }
  await page.getByRole("heading", { name: "Trial and error", level: 2 }).waitFor();
  await page.getByText("That loop is reinforcement learning.").waitFor();
  assert.equal(await page.getByRole("link", { name: "Start Lesson 2" }).getAttribute("href"), `/learn/${COURSE_LESSONS[1].slug}/`, `${viewport.name}: the next lesson is one press away`);
  await shot(page, viewport, "10-done");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.goto(`${baseUrl}/learn`);
  await page.getByRole("link", { name: /Lesson 1: Trial and error, done/ }).waitFor({ timeout: 15_000 });
  assert.equal(await page.getByTestId("summary-trial-and-error").textContent(), `You guessed: sometimes · ${a} %`, `${viewport.name}: the path shows the stored prediction and number`);
  await shot(page, viewport, "11-path-done");
  const progress = await stored();
  assert.equal(progress.robotName, ROBOT_NAME, `${viewport.name}: the name survives a reload`);
  assert.deepEqual(progress.lessons["trial-and-error"], { status: "done", prediction: "sometimes", before: null, after: a / 100 });
  await page.getByRole("link", { name: /Lesson 2: How big a step/ }).click();
  await page.getByText(`After each batch of tries, ${ROBOT_NAME} changes its driving a little: that is one update.`, { exact: false }).waitFor();
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
  return { a, firstGoalTry, reason: ending.match(/You reached the goal|Time ran out|You hit a wall/)[0], driveSteps: final.steps, driveSeconds, runSeconds };
}

const committed = JSON.parse(await readFile(new URL("../experiments/course/trial-and-error/results.json", import.meta.url), "utf8"));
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
    console.log(`COURSE_TRIAL ${viewport.name} drive="${result.reason}" in ${result.driveSteps} steps (${result.driveSeconds.toFixed(1)}s) run=${result.runSeconds.toFixed(1)}s success=${result.a}% firstGoal=${result.firstGoalTry}`);
    // Same seed, same config, same engine: the browser reproduces the benchmark exactly.
    assert.equal(result.a, Math.round(node1337.a.successRate * 100), `${viewport.name}: the run differs from the benchmark on seed 1337`);
    assert.equal(result.firstGoalTry, node1337.a.firstGoalTry, `${viewport.name}: the first goal differs from the benchmark on seed 1337`);
  }
  if (browserResultsPath) {
    await writeFile(browserResultsPath, `${JSON.stringify({ seed: 1337, runs: { a: { successRate: results.desktop.a / 100, seconds: results.desktop.runSeconds } } }, null, 2)}\n`);
  }
  console.log("course trial lesson smoke passed");
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
