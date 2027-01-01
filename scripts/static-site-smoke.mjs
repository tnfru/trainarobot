// The whole site from finished files (#125), headless Chromium on a plain file server: a
// visitor learns Lesson 2, trains in the lab, tests the robot over 250 episodes, reloads and
// finds the run again. Old addresses open the right page. The network log of every page holds
// no call to `/api/`, none to another host, and nothing but GET.
// Needs a build (`npm run build`). Optional env: COURSE_SCREENSHOT_DIR (PR evidence).
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromiumExecutable, delay, passExplain, screenshot, startServer } from "./course-browser.mjs";

const screenshotDir = process.env.COURSE_SCREENSHOT_DIR;
const RUN_TIMEOUT_MS = 180_000;
const TEST_TIMEOUT_MS = 180_000;

async function learnLesson(page, url) {
  await page.goto(`${url}/learn/learning-rate`);
  await page.getByRole("button", { name: "Start the lesson" }).click();
  await page.getByLabel("learn faster").check();
  await page.getByRole("button", { name: "Train Run A" }).click({ timeout: 30_000 });
  await page.waitForSelector('[data-step="change"]', { timeout: RUN_TIMEOUT_MS });
  const slider = page.getByRole("slider");
  await slider.focus();
  await slider.press("ArrowRight");
  await page.getByRole("button", { name: "Train Run B" }).click();
  await page.waitForSelector('[data-step="explain"]', { timeout: RUN_TIMEOUT_MS });
  await passExplain(page, "verdict");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByLabel("Lower the learning rate").check();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("heading", { name: "How big a step", level: 2 }).waitFor();
  await page.goto(`${url}/learn/`);
  await page.getByRole("link", { name: /Lesson 2: How big a step, done/ }).waitFor();
}

const dialogOf = (page) => page.getByRole("dialog", { name: "My best runs." });
const testButton = (page) => dialogOf(page).getByRole("button", { name: "TEST ON 250 EPISODES" });

async function openBestRuns(page) {
  await page.getByRole("button", { name: "Open my best runs" }).click();
  await dialogOf(page).waitFor();
}

async function trainAndTest(page, url) {
  await page.goto(`${url}/lab`);
  await openBestRuns(page);
  assert.equal(await testButton(page).isDisabled(), true, "an untrained robot takes no test");
  await dialogOf(page).getByText("No tested run yet.").waitFor();
  await page.getByRole("button", { name: "Close my best runs" }).click();

  await page.locator(".train-button").click();
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="medal-test-steps"]')?.textContent?.replace(/,/g, "").match(/^\d+/)?.[0]) >= 3_000, null, { timeout: RUN_TIMEOUT_MS });
  await page.locator(".train-button").click();
  await page.locator(".paused-policy-note").waitFor({ timeout: 30_000 });

  // A stopped test stores nothing; a closed dialog does not stop one.
  await openBestRuns(page);
  await testButton(page).click();
  await dialogOf(page).getByRole("button", { name: "STOP THE TEST" }).click();
  await testButton(page).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("train-a-robot:best-runs")), null, "a stopped test stores nothing");
  await testButton(page).click();
  await dialogOf(page).getByText(/^Testing… \d+ \/ 250 episodes/).waitFor();
  await page.getByRole("button", { name: "Close my best runs" }).click();
  await page.waitForFunction(() => localStorage.getItem("train-a-robot:best-runs") !== null, null, { timeout: TEST_TIMEOUT_MS });
  await openBestRuns(page);
  await dialogOf(page).getByText(/^Your last test, on level \d: \d+% success and -?[\d.]+ mean reward over 250 episodes\./).waitFor();
  return bestRun(page);
}

async function bestRun(page) {
  const run = dialogOf(page).getByTestId("leaderboard-run");
  await run.first().waitFor();
  assert.equal(await run.count(), 1);
  const text = await run.textContent();
  assert.match(text, /^1\d+% success-?[\d.]+ rewardTested /);
  return text;
}

async function oldAddresses(page, url) {
  for (const [path, landsOn] of [["/lab", "/lab/"], ["/learn", "/learn/"], ["/learn/trial-and-error", "/learn/trial-and-error/"], ["/datenschutz", "/datenschutz/"]]) {
    const response = await page.goto(`${url}${path}`);
    assert.equal(response.status(), 200, path);
    assert.equal(new URL(page.url()).pathname, landsOn);
  }
  for (const path of ["/contact", "/impressum"]) {
    const html = await (await fetch(`${url}${path}`)).text();
    assert.match(html, /<meta http-equiv="refresh" content="0;url=https:\/\/lars\.ai\/en\/imprint"/i, `${path} must lead to the imprint on lars.ai`);
  }
  // front-door-smoke.mjs plays a real old replay link; a cut one says what is wrong.
  await page.goto(`${url}/replay/3-42-turtlebot3#cut`);
  await page.getByRole("heading", { name: "This replay link is broken" }).waitFor();
  const missing = await page.goto(`${url}/no-such-page`);
  assert.equal(missing.status(), 404);
  await page.getByRole("heading", { name: "Page not found" }).waitFor();
}

const { server, url } = await startServer();
const browser = await chromium.launch({ executablePath: await chromiumExecutable() });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const requests = [];
  // The context sees every page's requests, its workers' included.
  context.on("request", (request) => requests.push({ method: request.method(), url: request.url() }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(url);
  await page.getByTestId("landing-primary").waitFor();
  await learnLesson(page, url);
  const tested = await trainAndTest(page, url);
  await screenshot(page, screenshotDir, "best-runs-tested");
  await page.reload();
  await page.getByTestId("challenge-best").waitFor();
  await openBestRuns(page);
  assert.equal(await bestRun(page), tested, "the reloaded lab shows the same run");
  await screenshot(page, screenshotDir, "best-runs-reloaded");
  await oldAddresses(page, url);
  await delay(500);

  const sent = requests.filter((request) => /^https?:/.test(request.url));
  assert.ok(sent.some((request) => request.url.includes("worker")), "the log must see the workers' files");
  assert.deepEqual(sent.filter((request) => new URL(request.url).origin !== url), [], "a request left for another host");
  assert.deepEqual(sent.filter((request) => new URL(request.url).pathname.startsWith("/api/")), [], "a request went to /api/");
  assert.deepEqual(sent.filter((request) => request.method !== "GET"), [], "the site only reads files");
  assert.deepEqual(errors, [], "page errors");
  console.log(`STATIC_SITE requests=${sent.length} otherHosts=0 api=0 run="${tested}"`);
  console.log("static site smoke passed");
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
