import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { DEFAULT_TRAINING_CONFIG, normalizeTrainingConfig } from "../../../lib/config.ts";
import { RobotEnvironment } from "../../../lib/environment.ts";
import { seededRandom } from "../../../lib/seeded-random.ts";
import { createTrainingEngine } from "../../../lib/cpu-training-engine.ts";

const argumentsByName = Object.fromEntries(process.argv.slice(2).map((argument) => {
  const [name, value] = argument.replace(/^--/, "").split("=", 2);
  return [name, value ?? "true"];
}));
const lesson = Number(argumentsByName.level ?? 2) as 2 | 4;
const environmentCount = Number(argumentsByName.environments ?? 8) as 1 | 2 | 4 | 8;
const samples = Number(argumentsByName.samples ?? 8_192);
const arenaParts = (argumentsByName.arena ?? "6x3").split("x").map(Number);
const arena = { widthMeters: arenaParts[0], heightMeters: arenaParts[1] };
if (![2, 4].includes(lesson)) throw new Error("--level must be 2 or 4");
if (![1, 2, 4, 8].includes(environmentCount)) throw new Error("--environments must be 1, 2, 4, or 8");

const config = normalizeTrainingConfig({
  ...DEFAULT_TRAINING_CONFIG,
  rolloutEnvironments: environmentCount,
  ppoRolloutSteps: 512,
  ppoMinibatchSize: 64,
  networkPreset: "balanced",
  networkDepth: 2,
  networkWidth: 32,
});
const random = seededRandom(991);
const environments = Array.from({ length: environmentCount }, () => {
  const environment = new RobotEnvironment(lesson, random, { arena, training: config });
  return { environment, observation: environment.reset() };
});
const engine = createTrainingEngine({
  ...config,
  observationSize: environments[0].observation.length,
  driveModel: "differential",
  random,
});

function runSample(sample: number) {
  const environmentId = sample % environmentCount;
  const slot = environments[environmentId];
  const policyStarted = performance.now();
  const selectedAction = engine.selectAction(slot.observation, environmentId);
  const policyMs = performance.now() - policyStarted;
  const environmentStarted = performance.now();
  const result = slot.environment.step(selectedAction.environmentAction);
  const environmentMs = performance.now() - environmentStarted;
  const recordStarted = performance.now();
  const updated = engine.recordTransition({
    environmentId,
    observation: slot.observation,
    selectedAction,
    reward: result.reward,
    nextObservation: result.observation,
    terminated: result.terminated,
    truncated: result.truncated,
  });
  const recordMs = performance.now() - recordStarted;
  slot.observation = result.done ? slot.environment.reset() : result.observation;
  return { policyMs, environmentMs, recordMs, updated };
}

for (let sample = 0; sample < 512; sample += 1) runSample(sample);
const memoryBefore = process.memoryUsage();
let policyMs = 0;
let environmentMs = 0;
let transitionMs = 0;
let updateMs = 0;
let updates = 0;
const wallStarted = performance.now();
for (let sample = 0; sample < samples; sample += 1) {
  const result = runSample(sample);
  policyMs += result.policyMs;
  environmentMs += result.environmentMs;
  if (result.updated) {
    updateMs += result.recordMs;
    updates += 1;
  } else {
    transitionMs += result.recordMs;
  }
}
const wallMs = performance.now() - wallStarted;
const memoryAfter = process.memoryUsage();
const profile = {
  lesson,
  arena,
  environmentCount,
  samples,
  updates,
  wallSeconds: wallMs / 1_000,
  stepsPerSecond: samples / (wallMs / 1_000),
  seconds: {
    policy: policyMs / 1_000,
    environment: environmentMs / 1_000,
    transition: transitionMs / 1_000,
    update: updateMs / 1_000,
  },
  share: {
    policy: policyMs / wallMs,
    environment: environmentMs / wallMs,
    transition: transitionMs / wallMs,
    update: updateMs / wallMs,
  },
  memory: {
    rssBeforeMiB: memoryBefore.rss / 1_048_576,
    rssAfterMiB: memoryAfter.rss / 1_048_576,
    heapDeltaMiB: (memoryAfter.heapUsed - memoryBefore.heapUsed) / 1_048_576,
    arrayBufferDeltaMiB: (memoryAfter.arrayBuffers - memoryBefore.arrayBuffers) / 1_048_576,
  },
};
if (argumentsByName.output) {
  writeFileSync(resolve(argumentsByName.output), `${JSON.stringify(profile, null, 2)}\n`);
}
console.log(`JS_PROFILE ${JSON.stringify(profile)}`);
