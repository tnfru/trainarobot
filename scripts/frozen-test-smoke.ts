// The course's frozen test: the same snapshot on the same seeds gives the same result twice,
// nothing learns while it runs, and it drives by the rule of the 250-episode test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { checkpointArtifact, COURSE_TEST_SEEDS } from "../lib/course/checkpoints.ts";
import { frozenTries, runFrozenTest } from "../lib/course/frozen-test.ts";
import { courseRunConfig } from "../lib/course/run-config.ts";
import { observationSize } from "../lib/environment.ts";
import type { LeaderboardPolicyArtifact } from "../lib/leaderboard.ts";
import { getRobotProfile } from "../lib/robots.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import { evaluateLeaderboardPolicy } from "../lib/leaderboard-evaluator.ts";
import { createTrainingEngine } from "../lib/cpu-training-engine.ts";
import type { AlgorithmId } from "../lib/algorithms.ts";

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** A fresh lab engine and the artifact the trainer worker would export from it. */
function engineArtifact(algorithmId: AlgorithmId) {
  const config = courseRunConfig({ algorithmId }, "turtlebot3");
  const engine = createTrainingEngine({
    ...config,
    observationSize: observationSize(config.lidarRays, config.lidarFrameStack),
    driveModel: getRobotProfile("turtlebot3").simulationSpec.drive.model,
    random: seededRandom(7),
  });
  const artifact = checkpointArtifact(1, config, engine.policySnapshot());
  return { engine, artifact };
}

// 1. A trained checkpoint: identical twice, and it reaches the goal (so the check is not vacuous).
const checkpoint = deepFreeze(JSON.parse(readFileSync(new URL("../public/checkpoints/open-mat.policy.json", import.meta.url), "utf8")) as LeaderboardPolicyArtifact);
const options = { checkpoint, seeds: COURSE_TEST_SEEDS, tries: 4 };
const first = runFrozenTest(options);
const second = runFrozenTest(options);
assert.deepEqual(second, first, "the same snapshot and seeds must give the same frozen-test result");
assert.equal(first.tries, COURSE_TEST_SEEDS.length * 4, "every seed drives its tries");
assert.equal(first.goals, first.seeds.reduce((sum, seed) => sum + seed.goals, 0), "the total adds up the seeds");
assert.ok(first.successRate > 0.5, `the Open mat checkpoint must reach the goal, saw ${first.successRate}`);
assert.ok(new Set(first.seeds.map((seed) => seed.tries.map((entry) => entry.steps).join(","))).size > 1, "different seeds must give different tries");

// 2. Nothing learns. The runner only ever gets a snapshot, so the proof is structural: nothing it
// imports can train, and a deep-frozen snapshot (any weight write would throw) gives the same result.
const trainingModules = /training-engine|trainer|\/ppo|\/dqn|optimizer/;
const visited = new Set<string>();
const pending = [new URL("../lib/course/frozen-test.ts", import.meta.url)];
while (pending.length > 0) {
  const url = pending.pop()!;
  if (visited.has(url.href)) continue;
  visited.add(url.href);
  assert.doesNotMatch(url.pathname, trainingModules, `the frozen test must not import a training module: ${url.pathname}`);
  for (const [, specifier] of readFileSync(url, "utf8").matchAll(/^import (?!type )[^;]*? from "(\.[^"]+)";$/gm)) pending.push(new URL(specifier, url));
}
assert.ok(visited.size > 3, "the import scan must follow the runner's imports");
// And the engine a snapshot came from makes no update while its snapshot is tested.
for (const algorithmId of ["ppo", "dqn"] as const) {
  const { engine, artifact } = engineArtifact(algorithmId);
  const before = JSON.stringify(engine.policySnapshot());
  const a = runFrozenTest({ checkpoint: deepFreeze(artifact), seeds: [1337, 17], tries: 2 });
  const b = runFrozenTest({ checkpoint: artifact, seeds: [1337, 17], tries: 2 });
  assert.deepEqual(b, a, `${algorithmId}: same snapshot and seeds, same result`);
  assert.equal(engine.updateCount, 0, `${algorithmId}: the frozen test must not update the trainer`);
  assert.equal(JSON.stringify(engine.policySnapshot()), before, `${algorithmId}: the frozen test must not change the weights`);
}

// 3. The leaderboard's rule: one try per seed equals the 250-episode test on those seeds.
const seeds = [...COURSE_TEST_SEEDS];
const leaderboard = evaluateLeaderboardPolicy(checkpoint, seeds);
const frozen = runFrozenTest({ checkpoint, seeds, tries: 1 });
assert.equal(frozen.successRate, leaderboard.successRate, "one try per seed must match the 250-episode test");

// 4. Tries one at a time, with frames for the arena: the same tries as the test.
const tries = frozenTries(checkpoint, COURSE_TEST_SEEDS[0]);
const played = [tries.next(), tries.next(), tries.next(), tries.next()];
assert.deepEqual(played.map(({ success, reason, steps }) => ({ success, reason, steps })), first.seeds[0].tries, "played tries must be the tested tries");
assert.ok(played.every((entry) => entry.frames.length >= 2 && entry.frames.length <= entry.steps / 2 + 2), "a played try carries its frames");

// 5. Bad input is refused, not guessed.
assert.throws(() => runFrozenTest({ checkpoint, seeds: [], tries: 1 }), /seed/);
assert.throws(() => runFrozenTest({ checkpoint, seeds: [1], tries: 0 }), /try/);

console.log(`FROZEN_TEST ok · open-mat ${first.goals}/${first.tries} on seeds ${COURSE_TEST_SEEDS.join(",")}`);
