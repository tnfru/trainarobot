// Lessons 7 and 8 end to end in headless Chromium on the built app, fresh profile, desktop and
// phone. Lesson 7: PPO's cone and rollout bar during run A, DQN's Q-value bars and replay
// memory during run B, the frozen test of both robots, and on the phone the speed guard's
// precomputed run B with its bundled policy. Lesson 8: the seed cards, the verdict and the
// band of five seeds. Every number on seed 1337 must equal the committed benchmark's.
// Needs a build (`npm run build`). Optional env: COURSE_SCREENSHOT_DIR (PR evidence).
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { assertPredictFrame, assertVerdictEcho, chromiumExecutable, passExplain, startServer } from "./course-browser.mjs";

const screenshotDir = process.env.COURSE_SCREENSHOT_DIR;
const RUN_TIMEOUT_MS = 900_000;
const viewports = [
  { name: "desktop", width: 1440, height: 900, fallback: false },
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true, fallback: true },
];

async function shot(page, slug, viewport, name) {
  if (!screenshotDir) return;
  await mkdir(join(screenshotDir, slug), { recursive: true });
  await page.screenshot({ path: join(screenshotDir, slug, `${viewport.name}-${name}.png`) });
}

const waitForStep = (page, expected, timeout = RUN_TIMEOUT_MS) => page.waitForSelector(`[data-step="${expected}"]`, { timeout });
const pct = (rate) => `${Math.round(rate * 100)} %`;
const results = async (slug) => JSON.parse(await readFile(new URL(`../experiments/course/${slug}/results.json`, import.meta.url), "utf8")).runs;

async function openLesson(browser, baseUrl, viewport, title, slug) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${baseUrl}/learn`);
  await page.getByRole("link", { name: new RegExp(`${title}`) }).click();
  await page.waitForURL(`**/learn/${slug}/`);
  return { context, page, errors };
}

async function startTraining(page, name) {
  await page.waitForFunction((label) => [...document.querySelectorAll("button")].some((button) => button.textContent === label && !button.disabled), name, { timeout: 30_000 });
  await page.getByRole("button", { name }).click();
}

async function dqnVsPpo(browser, baseUrl, viewport, expected) {
  const slug = "dqn-vs-ppo";
  const { context, page, errors } = await openLesson(browser, baseUrl, viewport, "Lesson 7: Learning from old experience", slug);
  await waitForStep(page, "goal");
  await page.getByRole("button", { name: "Start the lesson" }).click();
  await waitForStep(page, "predict");
  await assertPredictFrame(page, "both", `${viewport.name} dqn-vs-ppo`);
  await page.getByLabel("DQN", { exact: true }).check();
  const started = Date.now();
  await startTraining(page, "Train Run A");

  // PPO: a cone from mean and σ, and a rollout bar that never holds more than one rollout.
  await page.getByTestId("action-cone").waitFor({ timeout: RUN_TIMEOUT_MS });
  await page.getByTestId("experience-meter").getByText("Rollout").waitFor();
  const rollout = await page.getByTestId("experience-meter").locator("strong").textContent();
  assert.match(rollout, /^\d+ \/ 512 steps$/, `${viewport.name}: the rollout bar counts up to 512 (${rollout})`);
  await shot(page, slug, viewport, "01-run-a-cone");
  await waitForStep(page, "change");
  const secondsA = (Date.now() - started) / 1000;

  await page.getByRole("radio", { name: /^DQN/ }).check();
  if (viewport.fallback) await page.evaluate(() => { window.__trainARobotForceProjectedSeconds = 120; });
  const startedB = Date.now();
  await startTraining(page, "Train Run B");
  let secondsB = null;
  if (viewport.fallback) {
    // A slow device takes the robot trained ahead of time: run B finishes with the precomputed numbers.
    await page.getByRole("button", { name: "Use a robot trained for you" }).click({ timeout: 60_000 });
    await waitForStep(page, "test");
    // Lesson 7 comes before seeds are explained (Lesson 8): the note does not name one.
    await page.getByText("A robot trained for you ahead of time with the same settings, saved with the site · its numbers were measured then").waitFor();
    await shot(page, slug, viewport, "02-run-b-trained-for-you");
  } else {
    // DQN: one bar per command, the chosen one marked; ε picks are marked as random.
    await page.getByTestId("action-bars").waitFor({ timeout: RUN_TIMEOUT_MS });
    assert.equal(await page.getByTestId("action-bars").locator("[data-chosen]").count(), 1, `${viewport.name}: exactly one chosen command`);
    assert.equal(await page.getByTestId("action-bars").locator("> div").count(), 7, `${viewport.name}: one bar per discrete command`);
    await page.getByTestId("action-bars").locator("[data-random]").waitFor({ timeout: 60_000 });
    await page.getByTestId("experience-meter").getByText("Replay memory").waitFor();
    await shot(page, slug, viewport, "02-run-b-bars");
    await waitForStep(page, "test");
    secondsB = (Date.now() - startedB) / 1000;
  }

  await page.getByRole("button", { name: "Start the test" }).click();
  await page.getByRole("button", { name: "Next" }).waitFor({ timeout: 120_000 });
  for (const run of ["a", "b"]) {
    const row = await page.getByTestId(`test-${run}`).textContent();
    assert.match(row, new RegExp(`${Math.round(expected[run].frozenTest * 50)} goals in 50 / 50 tries`), `${viewport.name}: test of run ${run} differs from the benchmark (${row})`);
  }
  await shot(page, slug, viewport, "03-test");
  await page.getByRole("button", { name: "Next" }).click();

  // #61: on- and off-policy are explained after the runs and the test, before the verdict.
  await page.getByText("DQN's memory lets it replay each step about 8 times.", { exact: false }).waitFor();
  await passExplain(page, "verdict");
  const verdict = await page.getByTestId("verdict-text").textContent();
  assert.ok(verdict.includes(`DQN reached ${pct(expected.b.frozenTest)}, PPO ${pct(expected.a.frozenTest)}`), `${viewport.name}: the verdict quotes the test (${verdict})`);
  assert.ok(verdict.includes(`DQN scored only ${pct(expected.b.successRate)} in training`), `${viewport.name}: the verdict quotes DQN's training success (${verdict})`);
  await assertVerdictEcho(page, "DQN", `${viewport.name} dqn-vs-ppo`);
  await shot(page, slug, viewport, "04-verdict");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "check");
  await page.getByLabel("DQN, from its memory").check();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("heading", { name: "Learning from old experience", level: 2 }).waitFor();
  const stored = JSON.parse(await page.evaluate(() => window.localStorage.getItem("train-a-robot:course")));
  assert.deepEqual(stored.lessons[slug], { status: "done", prediction: "dqn", before: expected.a.successRate, after: expected.b.successRate }, `${viewport.name}: stored progress equals the benchmark`);
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
  return { secondsA, secondsB };
}

async function seeds(browser, baseUrl, viewport, expected) {
  const slug = "seeds";
  const { context, page, errors } = await openLesson(browser, baseUrl, viewport, "Lesson 8: One run lies", slug);
  await waitForStep(page, "goal");
  await page.getByRole("button", { name: "Start the lesson" }).click();
  await waitForStep(page, "predict");
  await assertPredictFrame(page, "training", `${viewport.name} seeds`);
  await page.getByLabel("No", { exact: true }).check();
  const started = Date.now();
  await startTraining(page, "Train Run A");
  await waitForStep(page, "change");
  const secondsA = (Date.now() - started) / 1000;
  assert.equal(await page.getByTestId("seed-band").count(), 0, `${viewport.name}: the band waits for its step`);
  const trainB = page.getByRole("button", { name: "Train Run B" });
  assert.equal(await trainB.isDisabled(), true, `${viewport.name}: run B needs a new seed`);
  await page.getByRole("radio", { name: "Seed 17" }).check();
  await shot(page, slug, viewport, "01-seed-cards");
  await startTraining(page, "Train Run B");
  await passExplain(page, "verdict", RUN_TIMEOUT_MS);
  const verdict = await page.getByTestId("verdict-text").textContent();
  assert.equal(verdict, `Seed 17: ${pct(expected[17].b.successRate)} against ${pct(expected[1337].a.successRate)} on seed 1337. Nothing changed but the dice.`, `${viewport.name}: the verdict equals the benchmark`);
  await assertVerdictEcho(page, "No", `${viewport.name} seeds`);
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "band");
  await page.getByTestId("seed-band").waitFor();
  assert.equal(await page.getByTestId("seed-band").locator("path").count(), 5, `${viewport.name}: one thin line per course seed`);
  const finals = Object.values(expected).map((runs) => runs.b.successRate);
  const band = await page.locator('[data-step="band"]').textContent();
  assert.ok(band.includes(`from ${pct(Math.min(...finals))} to ${pct(Math.max(...finals))}`), `${viewport.name}: the band quotes the benchmark's spread (${band})`);
  await shot(page, slug, viewport, "02-band");
  await page.getByRole("button", { name: "Next" }).click();

  await waitForStep(page, "check");
  await page.getByLabel("Run both on several seeds first").check();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("heading", { name: "One run lies", level: 2 }).waitFor();
  const stored = JSON.parse(await page.evaluate(() => window.localStorage.getItem("train-a-robot:course")));
  assert.deepEqual(stored.lessons[slug], { status: "done", prediction: "no", before: expected[1337].a.successRate, after: expected[17].b.successRate }, `${viewport.name}: stored progress equals the benchmark`);
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
  return { secondsA };
}

const dqnExpected = (await results("dqn-vs-ppo"))["1337"];
const seedsExpected = await results("seeds");
const { server, url } = await startServer();
const browser = await chromium.launch({ executablePath: await chromiumExecutable() });
try {
  for (const viewport of viewports) {
    const seven = await dqnVsPpo(browser, url, viewport, dqnExpected);
    console.log(`COURSE_LESSON dqn-vs-ppo ${viewport.name} runA=${seven.secondsA.toFixed(1)}s runB=${seven.secondsB === null ? "trained for you" : `${seven.secondsB.toFixed(1)}s`}`);
    const eight = await seeds(browser, url, viewport, seedsExpected);
    console.log(`COURSE_LESSON seeds ${viewport.name} runA=${eight.secondsA.toFixed(1)}s`);
  }
  console.log("course dqn and seeds smoke passed");
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
