// The front door in headless Chromium on the built app, fresh profile, desktop and phone:
// on `/` the trained robot moves within 2 s of first paint without any worker, the primary
// action opens the first lesson of the path, a learner with progress sees "Continue", and a
// forced slow projection shows the course run's speed guard. On the desktop the arena fills the
// viewport under the header on the landing, a lesson and the lab (#52); no page scrolls sideways.
// A replay link (#3) serves its preview card in the server HTML, plays the run in a fresh
// profile, exports it as a WebM clip on the desktop, and a broken link says so.
// Needs a build (`npm run build`). Optional env: FRONT_DOOR_SCREENSHOT_DIR (PR evidence).
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { replayLink } from "../lib/replay-link.ts";
import { assertArenaFillsStage, assertNoSidewaysScroll, chromiumExecutable, delay, startServer } from "./course-browser.mjs";
import { recordEpisode } from "./recorded-episode.ts";

const screenshotDir = process.env.FRONT_DOOR_SCREENSHOT_DIR;
/** Vision §2, principle 10: a trained robot moves within 2 s. */
const MOVES_WITHIN_MS = 2_000;
const viewports = [
  { name: "desktop", width: 1440, height: 900, stage: true },
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true },
];

async function shot(page, viewport, name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, `${viewport.name}-${name}.png`) });
}

// Counts every worker the page starts, and records when the arena's replay frame first
// advances and what the canvas showed at that time, from the first parsed node on.
const PROBE = `(() => {
  window.__workers = [];
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      window.__workers.push(String(url));
      super(url, options);
    }
  };
  window.__frames = [];
  // #128: a canvas filter redrawn per frame (the robot's blurred shadow) made phones stutter.
  window.__canvasFilters = 0;
  const filter = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'filter');
  Object.defineProperty(CanvasRenderingContext2D.prototype, 'filter', { ...filter, set(value) { window.__canvasFilters += 1; filter.set.call(this, value); } });
  new MutationObserver(() => {
    const canvas = document.querySelector('.arena-canvas');
    const frame = canvas?.dataset.replayFrame;
    if (frame === undefined || window.__frames.length >= 3 || window.__frames.at(-1)?.frame === frame) return;
    window.__frames.push({ frame, at: performance.now(), pixels: canvas.toDataURL() });
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-replay-frame'] });
})()`;

function newContext(browser, viewport) {
  return browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false });
}

async function firstPathLessons(page, baseUrl) {
  await page.goto(`${baseUrl}/learn`);
  const links = page.locator("ol a[href^='/learn/']");
  await links.first().waitFor();
  await assertNoSidewaysScroll(page, "/learn/");
  return links.evaluateAll((items) => items.map((item) => ({
    href: item.getAttribute("href"),
    number: Number(item.getAttribute("aria-label").match(/^Lesson (\d+):/)[1]),
    title: item.querySelector("strong").textContent,
  })));
}

async function landing(browser, baseUrl, viewport) {
  const context = await newContext(browser, viewport);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(PROBE);

  const markup = await (await fetch(`${baseUrl}/`)).text();
  assert.ok(markup.includes('data-scenario="1"'), `${viewport.name}: the landing must render the Open mat from first paint`);
  await page.goto(`${baseUrl}/`);
  await page.waitForFunction(() => window.__frames.length >= 3, null, { timeout: 15_000 });
  const timing = await page.evaluate(() => ({
    firstPaint: performance.getEntriesByName("first-paint")[0]?.startTime ?? null,
    frames: window.__frames,
  }));
  assert.ok(timing.firstPaint !== null, `${viewport.name}: no first paint recorded`);
  const moved = timing.frames[2];
  const movedAfter = moved.at - timing.firstPaint;
  assert.ok(movedAfter <= MOVES_WITHIN_MS, `${viewport.name}: the robot moved ${Math.round(movedAfter)} ms after first paint`);
  assert.notEqual(timing.frames[0].pixels, moved.pixels, `${viewport.name}: two replay frames drew the same canvas`);
  await delay(1_000);
  assert.deepEqual(await page.evaluate(() => window.__workers), [], `${viewport.name}: the landing must not start a worker`);
  assert.equal(await page.evaluate(() => window.__canvasFilters), 0, `${viewport.name}: the arena must not draw through a canvas filter`);
  assert.equal(await page.locator('a[href="https://github.com/tnfru/trainarobot"]').count(), 2, `${viewport.name}: the card and the footer link the code`);
  assert.equal(await page.getByRole("link", { name: "Train a Robot home" }).isVisible(), true, `${viewport.name}: the header leads home`);
  assert.equal(await page.getByRole("heading", { level: 1 }).textContent(), "Build. Tune. Train. Watch it learn.");
  assert.ok((await page.getByTestId("demo-caption").textContent()).includes("trained for you"), `${viewport.name}: the demo robot must be labelled as a checkpoint`);
  assert.deepEqual(await page.evaluate(() => Object.keys(window.localStorage)), [], `${viewport.name}: the landing must not write localStorage`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `${viewport.name}: horizontal overflow ${overflow}px`);
  if (viewport.stage) await assertArenaFillsStage(page, `${viewport.name} landing`);
  await shot(page, viewport, "01-landing");
  // #128: the card stands beside the floor, so the robot never drives behind it, and no stage cuts the card off.
  if (viewport.stage) {
    for (const size of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }, { width: 1280, height: 600 }, { width: 920, height: 700 }, { width: viewport.width, height: viewport.height }]) {
      await page.setViewportSize(size);
      await delay(150);
      const { card, floor, stage } = await page.evaluate(() => {
        const box = (element) => element.getBoundingClientRect().toJSON();
        const title = document.querySelector("#landing-title");
        return { card: box(title.parentElement), floor: box(document.querySelector(".arena-viewport")), stage: box(title.closest("section, [aria-labelledby]")) };
      });
      assert.ok(card.right <= floor.left, `landing at ${size.width}x${size.height}: the card ends at ${card.right}px, over the floor that starts at ${floor.left}px`);
      assert.ok(card.top >= stage.top && card.bottom <= stage.bottom, `landing at ${size.width}x${size.height}: the card (${card.top} to ${card.bottom}px) is cut by the stage (${stage.top} to ${stage.bottom}px)`);
    }
  }

  // #128: a hidden floor has no size (the lab's stage while it changes tabs); the drawing must survive it.
  const canvas = page.locator("canvas.arena-canvas");
  await canvas.evaluate((element) => { element.style.display = "none"; });
  await delay(200);
  const hiddenAt = await canvas.getAttribute("data-replay-frame");
  await canvas.evaluate((element) => { element.style.display = ""; });
  await page.waitForFunction((frame) => document.querySelector("canvas.arena-canvas").dataset.replayFrame !== frame, hiddenAt, { timeout: 3_000 });
  assert.deepEqual(errors, [], `${viewport.name}: a hidden floor must not throw`);

  const lab = page.getByTestId("landing-lab");
  assert.equal(await lab.textContent(), "I know RL: open the lab");
  assert.equal(await lab.getAttribute("href"), "/lab/", `${viewport.name}: the expert exit opens the lab`);

  const path = await firstPathLessons(await context.newPage(), baseUrl);
  const first = path[0];
  const primary = page.getByTestId("landing-primary");
  assert.match(await primary.textContent(), new RegExp(`^Start Lesson ${first.number} · \\d+ min$`), `${viewport.name}: a fresh visitor starts the first lesson`);
  await primary.click();
  await page.waitForURL(`**${first.href}`);
  await page.locator('[data-step="goal"]').waitFor();
  await assertNoSidewaysScroll(page, `${viewport.name} ${first.href}`);
  if (viewport.stage) await assertArenaFillsStage(page, `${viewport.name} ${first.href}`);
  assert.deepEqual(errors, [], `${viewport.name}: page errors`);
  await context.close();
  return { movedAfterMs: Math.round(movedAfter), firstPaintMs: Math.round(timing.firstPaint) };
}

async function returningLearner(browser, baseUrl, viewport) {
  const context = await newContext(browser, viewport);
  const page = await context.newPage();
  const [first] = await firstPathLessons(page, baseUrl);
  const slug = first.href.split("/").at(-2);
  await page.evaluate((lesson) => window.localStorage.setItem("train-a-robot:course", JSON.stringify({
    version: 1, robotName: null, medals: {}, lessons: { [lesson]: { status: "started", prediction: null, before: null, after: null } },
  })), slug);
  await page.goto(`${baseUrl}/`);
  const primary = page.getByTestId("landing-primary");
  await page.waitForFunction(() => document.querySelector('[data-testid="landing-primary"]')?.textContent.startsWith("Continue"), null, { timeout: 10_000 });
  assert.equal(await primary.textContent(), `Continue: Lesson ${first.number} · ${first.title}`, `${viewport.name}: a returning learner continues the path`);
  assert.equal(await primary.getAttribute("href"), first.href);
  await shot(page, viewport, "02-continue");
  await context.close();
}

/** Lesson 2 has no bundled fallback run: the guard shows the projection with "Keep training" only. */
async function speedGuard(browser, baseUrl, viewport) {
  const context = await newContext(browser, viewport);
  await context.addInitScript(() => { window.__trainARobotForceProjectedSeconds = 120; });
  const page = await context.newPage();
  await page.goto(`${baseUrl}/learn/learning-rate`);
  await page.getByRole("button", { name: "Start the lesson" }).click();
  await page.getByLabel("learn faster").check();
  const train = page.getByRole("button", { name: "Train Run A" });
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((button) => button.textContent?.includes("Train Run A") && !button.disabled), null, { timeout: 30_000 });
  await train.click();
  const guard = page.getByTestId("speed-guard");
  await guard.waitFor({ timeout: 15_000 });
  assert.match(await guard.textContent(), /about 2 min/, `${viewport.name}: the guard shows the projected time`);
  assert.equal(await page.getByRole("button", { name: "Use a robot trained for you" }).count(), 0, `${viewport.name}: Lesson 2 declares no fallback run`);
  await shot(page, viewport, "03-speed-guard");
  await page.getByRole("button", { name: "Keep training" }).click();
  await guard.waitFor({ state: "detached" });
  const before = Number(await page.locator("progress").getAttribute("value"));
  await delay(1_500);
  assert.ok(Number(await page.locator("progress").getAttribute("value")) > before, `${viewport.name}: keep training must keep the run going`);
  await context.close();
}

/** #128: the second tap on RESET must hit CONFIRM: the longer word may not push the button out from under the finger. */
async function resetStaysUnderTheFinger(browser, baseUrl, viewport) {
  const context = await newContext(browser, viewport);
  const moved = await Promise.all([320, 344, 352, 375].map(async (width) => {
    const page = await context.newPage();
    await page.setViewportSize({ width, height: viewport.height });
    await page.goto(`${baseUrl}/lab/`);
    await page.getByRole("button", { name: /start training/i }).first().click();
    const reset = page.locator(".reset-button");
    await page.getByRole("button", { name: /pause training/i }).first().click();
    await reset.waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    const before = await reset.boundingBox();
    await reset.click();
    await page.getByText("CONFIRM").waitFor();
    const after = await reset.boundingBox();
    const centre = before.x + before.width / 2;
    return after.y === before.y && after.x <= centre && after.x + after.width >= centre ? null : width;
  }));
  assert.deepEqual(moved.filter(Boolean), [], "the widths where CONFIRM leaves RESET's place");
  await context.close();
}

/** The lab shares the landing's stage: the arena fills the desktop viewport, nothing scrolls sideways. */
async function labStage(browser, baseUrl, viewport) {
  const context = await newContext(browser, viewport);
  const page = await context.newPage();
  await page.goto(`${baseUrl}/lab`);
  await page.locator(".arena-canvas").waitFor();
  await delay(300);
  await assertNoSidewaysScroll(page, `${viewport.name} /lab`);
  if (viewport.stage) await assertArenaFillsStage(page, `${viewport.name} /lab`);
  // #128: the way home stays on the small common phones too.
  await page.setViewportSize({ width: 360, height: viewport.height });
  await page.locator(".dojo-shell .brand").waitFor({ timeout: 2_000 });
  await assertNoSidewaysScroll(page, `${viewport.name} /lab at 360px`);
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await shot(page, viewport, "04-lab");
  // The leaderboard drawer opens over the control-panel rail, not under it.
  await page.locator(".leaderboard-trigger").click();
  const dialog = page.locator(".leaderboard-dialog");
  await dialog.waitFor();
  const onTop = await dialog.evaluate((element) => {
    const panel = document.querySelector(".control-panel").getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const x = Math.max(box.left, panel.left) + 20;
    const y = Math.max(box.top, panel.top) + 60;
    return element.contains(document.elementFromPoint(x, y));
  });
  assert.equal(onTop, true, `${viewport.name}: the control panel covers the leaderboard drawer`);
  await page.keyboard.press("Escape");
  // #128: the custom level opens with its tools, and the keyboard stays with them.
  await page.getByRole("button", { name: /Build your own/ }).click();
  assert.equal(await page.getByRole("button", { name: /WALL$/ }).first().isVisible(), true, `${viewport.name}: building a level shows the wall button`);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "workspace-tab-build", `${viewport.name}: the focus moves to the Build tab`);
  await context.close();
}

/** A solved Moving forms run (seed 3002 of the recorder): movers and a robot that reaches the goal. */
const sharedRun = recordEpisode(3, 3002);
assert.ok(sharedRun.success, "the shared run must be a solved one");

async function sharedReplay(browser, baseUrl, viewport) {
  const link = new URL(await replayLink(baseUrl, sharedRun));
  const headline = `A TurtleBot 3 solved Moving forms (level 3) in ${sharedRun.steps} steps`;
  // The host never sees the fragment: every replay link shows the same card.
  const html = await (await fetch(new URL(link.pathname, baseUrl))).text();
  for (const tag of [`<meta property="og:title" content="A robot&#x27;s replay · Train a Robot"`, '<meta property="og:description"', '<meta name="twitter:card" content="summary_large_image"', '<meta property="og:image"']) {
    assert.ok(html.includes(tag), `${viewport.name}: the replay page's HTML must carry ${tag}`);
  }
  // og:url would send a card click to the path alone, which has no run in it.
  // Neither og:url nor a canonical link: a crawler would take either as the shared URL, without the run.
  assert.equal(html.includes('property="og:url"'), false, `${viewport.name}: the replay card must not name an og:url without the run`);
  assert.equal(html.includes('rel="canonical"'), false, `${viewport.name}: the replay page must not name a canonical URL without the run`);

  const context = await newContext(browser, viewport);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(PROBE);
  await page.goto(link.toString());
  await page.getByRole("heading", { name: headline }).waitFor();
  await page.waitForFunction(() => window.__frames.length >= 3, null, { timeout: 10_000 });
  assert.notEqual(await page.evaluate(() => window.__frames[0].pixels), await page.evaluate(() => window.__frames[2].pixels), `${viewport.name}: the replay must play`);
  await assertNoSidewaysScroll(page, `${viewport.name} ${link.pathname}`);
  // #128: whatever the floor's shape, the way to an own robot is in the first screen, also on a laptop.
  for (const size of [{ width: viewport.width, height: viewport.height }, viewport.isMobile ? { width: 390, height: 667 } : { width: 1366, height: 768 }]) {
    await page.setViewportSize(size);
    for (const ratio of ["6 / 3", "3 / 6"]) {
      const bottom = await page.locator(".arena-viewport").evaluate((element, shape) => {
        window.scrollTo(0, 0);
        const stage = element.parentElement;
        const own = stage.style.aspectRatio;
        stage.style.aspectRatio = shape;
        const { bottom } = [...document.querySelectorAll("a, button")].find((entry) => entry.textContent.includes("TRAIN YOUR OWN ROBOT")).getBoundingClientRect();
        stage.style.aspectRatio = own;
        return bottom;
      }, ratio);
      assert.ok(bottom <= size.height, `${size.width}x${size.height}, floor ${ratio}: the button ends at ${bottom}px`);
    }
  }
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await shot(page, viewport, "05-replay-link");

  if (viewport.name === "desktop") {
    const download = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: "EXPORT CLIP" }).click();
    const clipPath = await (await download).path();
    const clip = await readFile(clipPath);
    // EBML magic: every WebM file starts with these four bytes.
    assert.deepEqual([...clip.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], "the exported clip must be a WebM file");
    assert.ok(clip.length > 10_000, `the exported clip holds only ${clip.length} bytes`);
    if (screenshotDir) await (await download).saveAs(join(screenshotDir, "replay-link-clip.webm"));
  }

  // A changed fragment alone is a same-document navigation: the page must follow it, both ways
  // (a link pasted whole into the tab of a cut one, back and forward).
  await page.goto(`${link.origin}${link.pathname}#${link.hash.slice(2)}`);
  await page.getByRole("heading", { name: "This replay link is broken" }).waitFor();
  assert.equal(await page.getByRole("alert").getByRole("link").getAttribute("href"), "/lab/", `${viewport.name}: a broken link must point to the lab`);
  await shot(page, viewport, "06-replay-link-broken");
  await page.goto(link.toString());
  await page.getByRole("heading", { name: headline }).waitFor();

  // A link shared before the site had no server names level, steps and robot in its path.
  await page.goto(new URL(`/replay/3-${sharedRun.steps}-turtlebot3${link.hash}`, baseUrl).toString());
  await page.getByRole("heading", { name: headline }).waitFor();
  assert.equal(page.url(), link.toString(), `${viewport.name}: an old replay link opens on the replay page`);

  // A browser without DecompressionStream is told so, instead of blaming the link.
  const old = await context.newPage();
  old.on("pageerror", (error) => errors.push(error.message));
  await old.addInitScript(() => { delete window.DecompressionStream; });
  await old.goto(link.toString());
  await old.getByRole("heading", { name: "This browser cannot play replay links" }).waitFor();
  assert.deepEqual(errors, [], `${viewport.name}: page errors on the replay page`);
  await context.close();
}

const { server, url } = await startServer();
const browser = await chromium.launch({ executablePath: await chromiumExecutable() });
try {
  for (const viewport of viewports) {
    const result = await landing(browser, url, viewport);
    await returningLearner(browser, url, viewport);
    await speedGuard(browser, url, viewport);
    await labStage(browser, url, viewport);
    if (viewport.isMobile) await resetStaysUnderTheFinger(browser, url, viewport);
    await sharedReplay(browser, url, viewport);
    console.log(`FRONT_DOOR ${viewport.name} firstPaint=${result.firstPaintMs}ms robotMoved=+${result.movedAfterMs}ms workers=0`);
  }
  console.log("front-door smoke passed");
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
