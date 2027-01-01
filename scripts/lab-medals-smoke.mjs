// The lab's soft lock and medals in headless Chromium on the built app (vision §4 and §10).
// A fresh profile (the old tutorial seeded "skipped", which marks nothing) sees every setting
// under "All settings", the taught ones with "Learn this in Lesson {n}", and can still change
// them; loading the lab writes nothing. A profile with seeded progress sees the settings of its
// finished lessons first and its medals on the challenge cards and on the path. Then a fresh
// policy on Stone garden trains, pauses within the budget and takes the medal test.
// Needs a build (`npm run build`). Optional env: COURSE_SCREENSHOT_DIR (PR evidence).
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { chromiumExecutable, delay, startServer } from "./course-browser.mjs";

const screenshotDir = process.env.COURSE_SCREENSHOT_DIR;
const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true },
];
const LESSON_HINTS = { algorithmId: 7, learningRate: 2, exploration: 3, rewardPreset: 4 };
const done = { status: "done", prediction: null, before: null, after: null };
const SEEDED = {
  version: 1,
  robotName: "Rover",
  lessons: { "learning-rate": done, exploration: done, "reward-hacking": done, "discount-factor": done, "dqn-vs-ppo": done },
  medals: { "stone-garden": "gold", "open-mat": "bronze" },
};

async function shot(page, viewport, name) {
  if (!screenshotDir) return;
  await mkdir(join(screenshotDir, "lab"), { recursive: true });
  await page.screenshot({ path: join(screenshotDir, "lab", `${viewport.name}-${name}.png`), fullPage: viewport.isMobile ?? false });
}

async function openLab(browser, baseUrl, viewport, storage) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });
  await context.addInitScript((entries) => {
    // Only on the first load of this context: the test reads what the page writes afterwards.
    if (window.sessionStorage.getItem("seeded")) return;
    window.sessionStorage.setItem("seeded", "1");
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
  }, storage);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${baseUrl}/lab`);
  await page.locator(".train-button").waitFor();
  return { context, page, errors };
}

const parameters = (page, group) => page.locator(`[data-testid="${group}"] [data-parameter]`).evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-parameter")));

async function freshProfile(browser, baseUrl, viewport) {
  const { context, page, errors } = await openLab(browser, baseUrl, viewport, { "train-a-robot:tutorial": "skipped" });
  await page.locator("#workspace-tab-tune").click();
  await page.getByTestId("settings-all").waitFor();
  assert.equal(await page.getByTestId("settings-learned").count(), 0, `${viewport.name}: nothing learned, nothing first`);
  for (const [parameter, lesson] of Object.entries(LESSON_HINTS)) {
    const hint = page.locator(`[data-testid="settings-all"] [data-parameter="${parameter}"] .setting-lesson-hint`);
    assert.equal(await hint.textContent(), `Learn this in Lesson ${lesson}`, `${viewport.name}: ${parameter} names its lesson`);
  }
  await page.locator("#workspace-panel-tune .advanced-training > summary").click();
  assert.equal(await page.locator('[data-parameter="discountFactor"] .setting-lesson-hint').textContent(), "Learn this in Lesson 5", `${viewport.name}: γ names Lesson 5 under advanced`);
  await shot(page, viewport, "01-fresh-soft-lock");
  // Soft lock: the setting stays usable.
  const learningRate = page.getByRole("slider", { name: "LEARNING RATE" });
  assert.equal(await learningRate.isDisabled(), false, `${viewport.name}: the learning rate is usable without its lesson`);
  await learningRate.focus();
  await learningRate.press("ArrowRight");
  await page.getByText(/1 CHANGE STAGED/).waitFor();
  await page.locator('[data-parameter="algorithmId"] button', { hasText: "DQN" }).click();
  assert.equal(await page.locator('[data-parameter="algorithmId"] button[aria-pressed="true"]').textContent(), "DQN", `${viewport.name}: the algorithm is usable without Lesson 7`);
  const keys = await page.evaluate(() => Object.keys(window.localStorage).sort());
  assert.deepEqual(keys, ["train-a-robot:tutorial"], `${viewport.name}: the lab writes no course progress on its own`);
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
}

async function seededProfile(browser, baseUrl, viewport) {
  const { context, page, errors } = await openLab(browser, baseUrl, viewport, { "train-a-robot:course": JSON.stringify(SEEDED) });
  const cards = page.locator(".level-card");
  await page.locator('.level-card:has-text("Stone garden") [data-testid="medal-badge"]').waitFor();
  assert.equal(await cards.filter({ hasText: "Stone garden" }).getByTestId("medal-badge").getAttribute("data-medal"), "gold");
  assert.equal(await cards.filter({ hasText: "Open mat" }).getByTestId("medal-badge").getAttribute("data-medal"), "bronze");
  assert.equal(await page.getByTestId("medal-test").getByTestId("medal-badge").getAttribute("data-medal"), "gold", `${viewport.name}: the medal test shows the medal of the chosen challenge`);
  await shot(page, viewport, "02-seeded-medals");
  await page.locator("#workspace-tab-tune").click();
  await page.getByTestId("settings-learned").waitFor();
  assert.deepEqual(await parameters(page, "settings-learned"), ["learningRate", "exploration", "rewardPreset", "discountFactor", "algorithmId"], `${viewport.name}: the finished lessons' settings first, in lesson order`);
  assert.equal(await page.locator('[data-testid="settings-learned"] .setting-lesson-hint').count(), 0, `${viewport.name}: no hint on a learned setting`);
  assert.ok(!(await parameters(page, "settings-all")).includes("learningRate"), `${viewport.name}: a learned setting is not repeated`);
  await shot(page, viewport, "03-seeded-unlocked");
  await page.goto(`${baseUrl}/learn`);
  await page.getByTestId("challenge-2").getByTestId("medal-badge").waitFor();
  assert.equal(await page.getByTestId("challenge-2").getByTestId("medal-badge").getAttribute("data-medal"), "gold");
  assert.match(await page.getByTestId("challenges-without-medal").textContent(), /Switchbacks/, `${viewport.name}: Switchbacks has no medal`);
  await shot(page, viewport, "04-path-challenges");
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
}

const cards = (page) => page.locator("button.level-card");
const steps = async (page) => Number((await page.getByTestId("medal-test-steps").textContent()).replace(/,/g, "").match(/^(\d+)/)[1]);

async function medalTest(browser, baseUrl, viewport) {
  const { context, page, errors } = await openLab(browser, baseUrl, viewport, {});
  const panel = page.getByTestId("medal-test");
  await panel.getByText("MEDAL TEST · STONE GARDEN").waitFor();
  const take = page.getByRole("button", { name: "TAKE THE MEDAL TEST" });
  assert.equal(await take.isDisabled(), true, `${viewport.name}: an untrained policy takes no test`);
  await page.locator(".train-button").click();
  const until = Date.now() + 120_000;
  while (await steps(page) < 3_000) {
    if (Date.now() > until) throw new Error("The lab did not train");
    await delay(100);
  }
  await page.locator(".train-button").click();
  await page.locator(".paused-policy-note").waitFor({ timeout: 30_000 });
  const trained = await steps(page);
  assert.ok(trained > 0 && trained <= 100_000, `${viewport.name}: paused within the budget (${trained})`);
  await take.waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((button) => button.textContent === "TAKE THE MEDAL TEST" && !button.disabled), null, { timeout: 30_000 });
  await take.click();
  // The test grades the challenge it started on: no level switch until it is done.
  // The lock follows the test's first render by one commit (the panel reports it in an effect).
  await page.getByText(/^Testing…/).waitFor();
  await cards(page).filter({ hasText: "Open mat" }).and(page.locator(":disabled")).waitFor({ timeout: 10_000 });
  assert.match(await page.getByTestId("medal-test-result").textContent(), /^Testing…/, `${viewport.name}: the level is locked while the medal test runs`);
  const result = page.getByTestId("medal-test-result");
  await result.filter({ hasText: /in the test/ }).waitFor({ timeout: 120_000 });
  const text = await result.textContent();
  const match = text.match(/^(\d+) % in the test: (bronze medal|silver medal|gold medal|no medal)\.$/);
  assert.ok(match, `${viewport.name}: the test result (${text})`);
  const stored = JSON.parse(await page.evaluate(() => window.localStorage.getItem("train-a-robot:course") ?? "null"));
  if (match[2] === "no medal") {
    assert.equal(stored, null, `${viewport.name}: no medal writes nothing`);
    assert.equal(await page.getByRole("button", { name: "TEST FOR MY BEST RUNS" }).count(), 0);
  } else {
    assert.equal(stored.medals["stone-garden"], match[2].split(" ")[0], `${viewport.name}: the medal is stored`);
    await page.getByRole("button", { name: "TEST FOR MY BEST RUNS" }).click();
    await page.getByRole("dialog", { name: "My best runs." }).waitFor();
  }
  await shot(page, viewport, "05-medal-test");
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
  return { trained, text };
}

const { server, url } = await startServer();
const browser = await chromium.launch({ executablePath: await chromiumExecutable() });
try {
  for (const viewport of viewports) {
    await freshProfile(browser, url, viewport);
    await seededProfile(browser, url, viewport);
  }
  const { trained, text } = await medalTest(browser, url, viewports[0]);
  console.log(`LAB_MEDAL_TEST steps=${trained} result="${text}"`);
  console.log("lab medals smoke passed");
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
