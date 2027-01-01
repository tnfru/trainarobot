import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { labPageSource } from "./lab-page-source.ts";

const guideSource = readFileSync(new URL("../components/first-visit-guide.tsx", import.meta.url), "utf8");
const guideStyles = readFileSync(new URL("../components/first-visit-guide.module.css", import.meta.url), "utf8");
const pageSource = labPageSource;
const canvasSource = readFileSync(new URL("../components/arena-canvas.tsx", import.meta.url), "utf8");

for (const copyContract of [
  "Reach the goal. Avoid obstacles.",
  "The robot learns by trial and error.",
  "<strong>Start Training</strong>",
]) {
  assert.ok(guideSource.includes(copyContract), `first-visit guide is missing: ${copyContract}`);
}

assert.ok(guideSource.includes("<section"), "first-visit guidance must use section semantics");
assert.ok(guideSource.includes('aria-labelledby="first-visit-title"'), "first-visit guidance must have an accessible name");
assert.ok(guideSource.includes('<h2 id="first-visit-title">'), "first-visit guidance must follow the page heading hierarchy");
assert.ok(guideSource.split("<p>").length === 2, "the first-visit guide must stay at one explanatory sentence pair");
assert.ok(guideSource.includes('id="first-visit-explanation"'), "the arena must be able to reference the explanation");
assert.equal(/<(button|a|input|select|textarea)\b/.test(guideSource), false, "the guide must not duplicate controls or add a keyboard stop");
assert.equal(/localStorage|sessionStorage|useState|useEffect/.test(guideSource), false, "the compact guide must not add persisted onboarding state");

const guideIndex = pageSource.indexOf('{statusSlot === "first-visit" && <FirstVisitGuide />}');
const simulatorStatusIndex = pageSource.indexOf('"simulator-status-row is-idle"');
const replayStatusIndex = pageSource.indexOf('className="replay-status"');
assert.ok(simulatorStatusIndex >= 0 && simulatorStatusIndex < guideIndex && guideIndex < replayStatusIndex, "the guide must occupy the status slot that the replay status takes over after the first episode");
assert.ok(pageSource.includes('role="region"'), "the labeled arena must expose region semantics");
assert.ok(pageSource.includes('aria-describedby={statusSlot === "first-visit" ? "first-visit-explanation" : undefined}'), "the training arena must reference the guide that is rendered");
assert.ok(pageSource.includes('const untrained = stats.episode === 0 && stats.phase === "idle";'), "the landing state must derive from runtime state, not persisted onboarding flags");
assert.ok(pageSource.includes('const statusSlot = isEditing ? null : untrained ? "first-visit" : "replay";'), "the compact guide must show from first paint and leave once the first episode exists");
for (const runOnlyContract of [
  '{!untrained && <div className="metric-strip">',
  '{!untrained && <div className="episode-pill">',
  '{!untrained && <div className="control-section compact training-summary">',
  '<div className="reset-slot">{!untrained && <button',
]) {
  assert.ok(pageSource.includes(runOnlyContract), `run-only UI must wait for the first episode: ${runOnlyContract.slice(0, 40)}`);
}
assert.equal(pageSource.includes('className="panel-heading"'), false, "the workspace heading and algorithm badge must not compete with the start action");
const ctaIndex = pageSource.indexOf("{!isStackedWorkspace && trainingAction}");
const tabsIndex = pageSource.indexOf('className="workspace-tabs"');
const disclosuresIndex = pageSource.indexOf('className="training-disclosures"');
assert.ok(ctaIndex >= 0 && ctaIndex < tabsIndex, "the desktop start action must lead the control panel");
assert.ok(disclosuresIndex > pageSource.indexOf("</aside>"), "privacy and safety notes belong in the page footer, not between the start action and the challenges");
assert.ok(pageSource.includes('<details className="advanced-training setup-options">'), "robot presets, sensor rig and obstacle layout must sit behind one disclosure");

assert.ok(guideStyles.includes("grid-template-columns: repeat(auto-fit"), "the guide must adapt without changing CTA breakpoints");
assert.ok(guideStyles.includes("var(--surface)"), "the guide must use theme-aware surface tokens");
assert.ok(guideStyles.includes("var(--action-positive)"), "the first action must use the accessible theme token");
assert.equal(/position:\s*(fixed|absolute)/.test(guideStyles), false, "the guide must not cover or block the simulator");
assert.equal(/backdrop/.test(guideStyles), false, "the guide must not introduce a modal backdrop");

assert.ok(canvasSource.includes("const ariaLabel = replay"), "canvas accessibility copy must distinguish a replay from the initial preview");
assert.ok(canvasSource.includes('role="img"'), "the labeled canvas must expose image semantics");
assert.ok(canvasSource.includes("Preview of the selected robot, goal, and obstacles"), "the initial canvas label must describe the preview truthfully");
assert.ok(canvasSource.includes("Animated replay of completed training episode"), "completed episodes must retain truthful replay copy");

// The lab has no guided first run (#29): Lesson 2 teaches what the old tutorial did, and the
// whole workspace is open from the start.
assert.equal(/tutorial/i.test(pageSource), false, "the lab must not carry the removed tutorial");
assert.ok(pageSource.includes("CHALLENGE ${scenario}"), "levels are called challenges in the lab's copy");
assert.equal(/`LESSON \$\{/.test(pageSource), false, "the lab must not call a level a lesson");

// Links that leave a route are plain anchors: vinext 1.0.0-beta.3's <Link> does nothing in the built app
// (AGENTS.md), and since #29 the lab and the landing are different routes.
assert.equal(/from "next\/link"/.test(pageSource), false, "the lab must link to other routes with plain anchors");
const legalSource = readFileSync(new URL("../components/legal-page.tsx", import.meta.url), "utf8");
assert.ok(legalSource.includes('<a className="legal-back-link" href="/lab/">OPEN THE LAB</a>'), "the lab link opens the lab");

console.log("first-visit contract smoke passed");
