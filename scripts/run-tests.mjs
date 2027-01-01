// The test suite. `npm test` runs every part in this order and stops at the first failure.
//   npm run test:fast      only the parts marked "fast"
//   npm test -- --list     print the commands without running them
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

const ts = (file) => `node --experimental-strip-types scripts/${file}`;
const js = (file) => `node scripts/${file}`;

// In Node, a few seconds each, half a minute at most. CI runs these.
const fast = (file) => ({ command: ts(file), fast: true });
// In Node, minutes each.
const slow = (file) => ({ command: ts(file), fast: false });
// In Chromium, against the production build.
const browser = (command) => ({ command, fast: false });

const parts = [
  fast("site-source-smoke.ts"),
  fast("arena-smoke.ts"),
  fast("built-in-layouts-smoke.ts"),
  fast("environment-smoke.ts"),
  slow("spawning-smoke.ts"),
  fast("lidar-smoke.ts"),
  fast("robot-profiles-smoke.ts"),
  fast("collision-smoke.ts"),
  fast("level-editor-smoke.ts"),
  fast("training-config-smoke.ts"),
  fast("neural-network-smoke.ts"),
  fast("ppo-smoke.ts"),
  fast("dqn-smoke.ts"),
  fast("training-engine-smoke.ts"),
  fast("trainer-worker-smoke.ts"),
  fast("reward-chart-smoke.ts"),
  fast("replay-playback-smoke.ts"),
  fast("leaderboard-window-smoke.ts"),
  fast("environment-speed-smoke.ts"),
  fast("simulation-profiler-smoke.ts"),
  fast("wasm-benchmark-contract-smoke.ts"),
  fast("first-visit-contract-smoke.ts"),
  fast("course-progress-smoke.ts"),
  fast("medals-smoke.ts"),
  fast("step-guide-smoke.ts"),
  fast("course-step-order-smoke.ts"),
  fast("lab-unlocks-smoke.ts"),
  fast("course-run-smoke.ts"),
  fast("course-drive-smoke.ts"),
  fast("gradient-check-smoke.ts"),
  fast("episode-ending-smoke.ts"),
  fast("rollout-simulation-smoke.ts"),
  fast("reward-normalization-smoke.ts"),
  fast("training-runtime-smoke.ts"),
  fast("training-speed-smoke.ts"),
  fast("discount-factor-smoke.ts"),
  fast("value-snapshot-smoke.ts"),
  fast("action-trace-smoke.ts"),
  fast("value-map-smoke.ts"),
  fast("frozen-test-smoke.ts"),
  fast("course-checkpoint-smoke.ts"),
  fast("generalization-smoke.ts"),
  fast("speed-guard-smoke.ts"),
  fast("reward-preset-smoke.ts"),
  fast("replay-share-smoke.ts"),
  fast("replay-link-smoke.ts"),
  fast("obstacle-layout-mode-smoke.ts"),
  slow("office-layout-smoke.ts"),
  fast("office-topology-split-smoke.ts"),
  fast("leaderboard-maximum-fixture-smoke.ts"),
  fast("leaderboard-evaluator-smoke.ts"),
  fast("local-leaderboard-smoke.ts"),
  fast("policy-snapshot-parity-smoke.ts"),
  fast("pending-requests-smoke.ts"),
  fast("ppo-collapse-gates-smoke.ts"),
  fast("ppo-collapse-evidence-verify.ts"),
  fast("third-party-licences-smoke.ts"),

  // Builds the site first; the parts below use the same build.
  browser("npm run test:paused-control"),
  browser(js("first-visit-smoke.mjs")),
  browser(js("course-lesson-smoke.mjs")),
  browser(ts("course-trial-lesson-smoke.mjs")),
  browser(js("course-exploration-reward-smoke.mjs")),
  browser(js("course-discount-factor-smoke.mjs")),
  browser(js("course-generalization-smoke.mjs")),
  browser(js("course-value-map-smoke.mjs")),
  browser(js("course-dqn-seeds-smoke.mjs")),
  browser(ts("course-first-challenge-smoke.mjs")),
  browser(js("lab-medals-smoke.mjs")),
  browser(ts("front-door-smoke.mjs")),
  browser(js("static-site-smoke.mjs")),
];

const { values: options } = parseArgs({ options: { fast: { type: "boolean" }, list: { type: "boolean" } } });
const selected = options.fast ? parts.filter((part) => part.fast) : parts;

if (options.list) {
  for (const { command } of selected) console.log(command);
  process.exit(0);
}

const seconds = (since) => `${((performance.now() - since) / 1_000).toFixed(1)} s`;
const suiteStarted = performance.now();
for (const [index, { command }] of selected.entries()) {
  console.log(`\n[${index + 1}/${selected.length}] ${command}`);
  const started = performance.now();
  const { status, signal, error } = spawnSync(command, { shell: true, stdio: "inherit" });
  if (status !== 0) {
    console.error(`\nFAILED after ${seconds(started)}: ${command}${signal ? ` (${signal})` : ""}${error ? ` (${error.message})` : ""}`);
    process.exit(status ?? 1);
  }
  console.log(`passed in ${seconds(started)}`);
}
console.log(`\nAll ${selected.length} parts passed in ${seconds(suiteStarted)}.`);
