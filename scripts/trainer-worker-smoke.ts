// One long session of the real trainer worker: settings, algorithm, robot, floor and arena change
// while the policy is paused or running. Each change must keep or replace exactly what it promises.
import assert from "node:assert/strict";
import { getAlgorithmProfile } from "../lib/algorithms.ts";
import { arenaDimensionsEqual, DEFAULT_ARENA } from "../lib/arena.ts";
import { DEFAULT_CUSTOM_LEVEL, selectTrainingAlgorithm } from "../lib/config.ts";
import { environmentLayoutFingerprint } from "../lib/environment-identity.ts";
import { observationSize } from "../lib/environment.ts";
import { officeSeedDomain } from "../lib/office-seeds.ts";
import { DEFAULT_ROBOT_ID, defaultRobotSensorRigId, getRobotProfile, ROBOT_IDS } from "../lib/robots.ts";
import { DEFAULT_ROLLOUT_ENVIRONMENTS } from "../lib/training-parameters.ts";
import type { TrainerEvent, TrainerStats, TrainingConfig } from "../lib/types.ts";
import { startTrainerWorker } from "./trainer-worker-harness.ts";

const trainer = await startTrainerWorker();
const { events, send, request } = trainer;

function expectType<Type extends TrainerEvent["type"]>(event: TrainerEvent | undefined, type: Type, message: string) {
  assert.equal(event?.type, type, message);
  return event as Extract<TrainerEvent, { type: Type }>;
}
const resume = async (config: TrainingConfig, stats: TrainerStats, message: string) => expectType(await trainer.resume(config, stats), "resumed", message);
const pause = async (message: string) => expectType(await trainer.pause(), "paused", message);

try {
  const ready = await trainer.load();
  assert.equal(ready.stats.algorithmId, "ppo");
  assert.equal(ready.stats.phase, "idle");
  assert.equal(ready.stats.configVersion, 1);
  assert.equal(ready.stats.configAppliedAtSample, 0);
  assert.equal(ready.stats.rewardMeanMinimum, null);
  assert.equal(ready.stats.rewardMeanMaximum, null);

  // Resume without a change, and the same commands delivered twice.
  const unchanged = await resume(ready.config, ready.stats, "a resume without changes must be accepted");
  assert.equal(unchanged.transition.changes.length, 0);
  assert.equal(unchanged.stats.sessionId, ready.stats.sessionId);
  assert.equal(unchanged.stats.configVersion, ready.stats.configVersion);
  let eventCount = events.length;
  send({
    type: "resume",
    requestId: unchanged.requestId,
    expectedSessionId: ready.stats.sessionId,
    expectedConfigVersion: ready.stats.configVersion,
    config: ready.config,
  });
  assert.equal(events.length, eventCount + 1);
  assert.equal(events.at(-1)?.type, "resumed", "a repeated resume must be answered again and do nothing");

  const ppoEpisode = await trainer.nextEpisode(ready.stats.sessionId);
  const paused = await pause("the worker must confirm a pause");
  assert.equal(paused.stats.phase, "paused");
  eventCount = events.length;
  send({ type: "pause", requestId: paused.requestId });
  assert.equal(events.length, eventCount + 1);
  assert.equal(events.at(-1)?.type, "paused", "a repeated pause must be answered again and do nothing");
  assert.equal(ppoEpisode.replay.runtimeBackend, "js-cpu");
  assert.equal(ppoEpisode.replay.schemaVersion, 4);
  assert.equal(ppoEpisode.replay.coordinateSpace, "meters");
  assert.ok(ppoEpisode.replay.policyMetadata.environment.arena);
  assert.ok(ppoEpisode.replay.policyMetadata.environment.layoutFingerprint);
  const { rewardMeanMinimum, rewardMeanMaximum } = ppoEpisode.stats;
  assert.ok(rewardMeanMinimum !== null && rewardMeanMaximum !== null && rewardMeanMinimum <= rewardMeanMaximum,
    "an episode must report the lowest and highest mean reward");

  // Settings that keep the policy.
  const hotConfig = { ...ready.config, learningRate: 0.00055, maxGradientNorm: 1.1, learningRateSchedule: "linear-100k" as const };
  const hot = await resume(hotConfig, paused.stats, "settings that apply at once must be accepted");
  assert.equal(hot.transition.startsFreshPolicy, false);
  assert.equal(hot.transition.resetsOptimizer, false);
  assert.equal(hot.stats.sessionId, ready.stats.sessionId);
  assert.equal(hot.stats.configVersion, 2);
  assert.equal(hot.stats.configAppliedAtSample, paused.stats.samples);
  assert.equal(hot.stats.configEvents.at(-1)?.sample, paused.stats.samples);
  assert.equal(hot.stats.rewardMeanMinimum, paused.stats.rewardMeanMinimum);
  assert.equal(hot.stats.rewardMeanMaximum, paused.stats.rewardMeanMaximum);
  const hotPaused = await pause("the worker must pause after a settings change");

  const eightRobotsConfig = { ...hotConfig, rolloutEnvironments: 8 as const };
  const eightRobots = await resume(eightRobotsConfig, hotPaused.stats, "another number of robots must be accepted");
  assert.equal(eightRobots.transition.resetsCollectors, true);
  assert.equal(eightRobots.transition.resetsExperience, false);
  assert.equal(eightRobots.stats.environmentCount, 8);
  const { replay: eightRobotsReplay } = await trainer.nextEpisode(ready.stats.sessionId);
  const eightRobotsPaused = await pause("the worker must pause with eight robots");
  assert.equal(eightRobotsReplay.environmentCount, 8);
  assert.ok(eightRobotsReplay.environmentId >= 0 && eightRobotsReplay.environmentId <= 7);
  assert.equal(eightRobotsReplay.configAppliedAtSample, eightRobots.stats.configAppliedAtSample);

  const optimizerConfig = { ...eightRobotsConfig, optimizerId: "rmsprop" as const };
  const optimizer = await resume(optimizerConfig, eightRobotsPaused.stats, "another optimizer must be accepted");
  assert.equal(optimizer.transition.resetsOptimizer, true);
  assert.equal(optimizer.transition.startsFreshPolicy, false);
  const optimizerPaused = await pause("the worker must pause after an optimizer change");

  const corrected = await resume(
    { ...optimizerConfig, maxGradientNorm: 99, rolloutEnvironments: 3 as unknown as 4 },
    optimizerPaused.stats,
    "settings out of range must be corrected, not rejected",
  );
  assert.equal(corrected.config.maxGradientNorm, 2);
  assert.equal(corrected.config.rolloutEnvironments, DEFAULT_ROLLOUT_ENVIRONMENTS);
  const correctedPaused = await pause("the worker must pause after corrected settings");
  const stale = expectType(
    await trainer.resume(corrected.config, { ...correctedPaused.stats, configVersion: 999 }),
    "command-rejected",
    "a resume for an outdated configuration must be rejected",
  );
  assert.equal(stale.stats.phase, "paused");

  // PPO to DQN: a new policy.
  const dqnExploration = 0.8;
  const dqn = await resume(
    selectTrainingAlgorithm(corrected.config, "dqn", DEFAULT_ROBOT_ID, dqnExploration, getAlgorithmProfile("dqn").network.defaultPreset),
    stale.stats,
    "another algorithm must be accepted",
  );
  assert.equal(dqn.transition.startsFreshPolicy, true);
  assert.equal(dqn.stats.algorithmId, "dqn");
  assert.equal(dqn.stats.sessionId, ready.stats.sessionId + 1);
  assert.equal(dqn.stats.policyVersion, ready.stats.policyVersion + 1);
  assert.equal(dqn.stats.samples, 0);
  assert.equal(dqn.stats.configVersion, 1);
  assert.equal(dqn.stats.configAppliedAtSample, 0);
  assert.equal(dqn.stats.rewardMeanMinimum, null);
  assert.equal(dqn.stats.rewardMeanMaximum, null);
  const { replay: dqnReplay } = await trainer.nextEpisode(dqn.stats.sessionId);
  const dqnPaused = await pause("the worker must pause DQN");
  assert.equal(dqnReplay.algorithmId, "dqn");
  assert.equal(dqnReplay.policyMetadata.networkPreset, dqn.config.networkPreset);

  send({ type: "pause", requestId: Number.NaN });
  assert.equal(events.at(-1)?.type, "command-rejected", "an invalid request id must be rejected");
  await resume(dqn.config, dqnPaused.stats, "an invalid request id must not block later requests");
  await pause("the worker must pause after an invalid request id");

  // Another robot: a new policy with the same settings.
  for (const robotId of [...ROBOT_IDS.filter((id) => id !== DEFAULT_ROBOT_ID), DEFAULT_ROBOT_ID]) {
    const sensorRigId = defaultRobotSensorRigId(robotId);
    const { stats, config } = expectType(await request({ type: "robot", robotId, sensorRigId }), "reset", `${robotId} must be accepted`);
    assert.equal(stats.policyMetadata.environment.robotId, robotId);
    assert.equal(stats.policyMetadata.environment.sensorRigId, sensorRigId);
    assert.equal(stats.policyMetadata.driveModel, getRobotProfile(robotId).simulationSpec.drive.model);
    assert.equal(stats.policyMetadata.observationSize, observationSize(dqn.config.lidarRays));
    assert.equal(stats.policyMetadata.actionSize, 7);
    assert.equal(stats.rewardMeanMinimum, null);
    assert.equal(stats.rewardMeanMaximum, null);
    assert.deepEqual(config, dqn.config, `${robotId} must keep the settings`);
  }
  const withoutLidar = expectType(
    await request({ type: "robot", robotId: "picar-x", sensorRigId: "picar-stock-sensors" }),
    "command-rejected",
    "a robot without a laser scanner must be rejected",
  );
  assert.ok(withoutLidar.reason.includes("2-D lidar"), "the reason must name the missing sensor");
  assert.equal(withoutLidar.stats.policyMetadata.environment.robotId, DEFAULT_ROBOT_ID);

  // Level 1 has no random floor: it must report the fixed one everywhere.
  const randomized = expectType(await request({ type: "obstacle-layout", mode: "randomized" }), "reset", "random obstacles must be accepted");
  assert.equal(randomized.stats.policyMetadata.environment.obstacleLayoutMode, "randomized");
  const levelOne = expectType(await request({ type: "lesson", lesson: 1 }), "reset", "level 1 must be accepted");
  const levelOneFingerprint = environmentLayoutFingerprint(1, DEFAULT_CUSTOM_LEVEL, "fixed");
  assert.equal(levelOne.stats.policyMetadata.environment.obstacleLayoutMode, "fixed");
  assert.equal(levelOne.stats.policyMetadata.environment.layoutFingerprint, levelOneFingerprint);
  const levelOneResumed = await resume(levelOne.config, levelOne.stats, "level 1 must train");
  const { replay: levelOneReplay } = await trainer.nextEpisode(levelOneResumed.stats.sessionId);
  const beforeFloors = await pause("the worker must pause on level 1");
  assert.equal(levelOneReplay.obstacleLayoutMode, "fixed");
  assert.equal(levelOneReplay.policyMetadata.environment.obstacleLayoutMode, "fixed");
  assert.equal(levelOneReplay.policyMetadata.environment.layoutFingerprint, levelOneFingerprint);

  // Another floor: the policy stays, paused or running.
  const policyFingerprint = beforeFloors.stats.policyStateFingerprint;
  assert.ok(policyFingerprint, "the CPU worker must report a fingerprint of the policy");
  const pausedFloor = expectType(await request({ type: "lesson", lesson: 3 }), "reset", "a floor change while paused must be accepted");
  assert.equal(pausedFloor.stats.sessionId, beforeFloors.stats.sessionId);
  assert.equal(pausedFloor.stats.policyVersion, beforeFloors.stats.policyVersion);
  assert.equal(pausedFloor.stats.policyStateFingerprint, policyFingerprint);
  assert.equal(pausedFloor.stats.phase, "paused");
  assert.equal(pausedFloor.stats.rewardMeanMinimum, beforeFloors.stats.rewardMeanMinimum);
  assert.equal(pausedFloor.stats.rewardMeanMaximum, beforeFloors.stats.rewardMeanMaximum);
  assert.equal(pausedFloor.stats.episode, beforeFloors.stats.episode);
  assert.equal(pausedFloor.stats.challengeStatsStartEpisode, beforeFloors.stats.episode, "the floor's own statistics must start again");
  assert.equal(pausedFloor.stats.policyMetadata.environment.scenario, 3);

  await resume(pausedFloor.config, pausedFloor.stats, "the policy must train on the new floor");
  const runningFloor = expectType(await request({ type: "lesson", lesson: 4 }), "reset", "a floor change while running must be accepted");
  assert.equal(runningFloor.stats.sessionId, pausedFloor.stats.sessionId);
  assert.equal(runningFloor.stats.policyVersion, pausedFloor.stats.policyVersion);
  assert.equal(runningFloor.stats.policyStateFingerprint, policyFingerprint);
  assert.equal(runningFloor.stats.phase, "running");
  assert.equal(runningFloor.stats.policyMetadata.environment.scenario, 4);
  await pause("the worker must pause after a floor change while running");

  const switchbacks = expectType(await request({ type: "lesson", lesson: 7 }), "reset", "the Switchbacks floor must be accepted");
  assert.equal(switchbacks.stats.phase, "paused");
  assert.equal(switchbacks.stats.policyStateFingerprint, policyFingerprint);
  const switchbacksResumed = await resume(switchbacks.config, switchbacks.stats, "Switchbacks must train");
  const { replay: switchbacksReplay } = await trainer.nextEpisode(switchbacksResumed.stats.sessionId);
  const beforeArena = await pause("the worker must pause on Switchbacks");
  for (const { environment } of [switchbacks.stats.policyMetadata, switchbacksReplay.policyMetadata]) {
    assert.equal(environment.scenario, 7);
    assert.equal(environment.obstacleLayoutMode, "switchbacks");
    assert.equal(environment.layoutFingerprint, "builtin:v8:lesson-7");
  }
  assert.equal(switchbacksReplay.lesson, 7);
  assert.equal(switchbacksReplay.obstacleLayoutMode, "switchbacks");
  assert.equal(switchbacksReplay.schemaVersion, 4);
  assert.ok(switchbacksReplay.officeLayoutSeed !== undefined);
  assert.equal(officeSeedDomain(switchbacksReplay.officeLayoutSeed), "training", "training must not use a seed of the frozen test");
  assert.ok(switchbacksReplay.frames.every((frame) => frame.obstacles.every((obstacle) => !obstacle.moving)));

  // Another arena: the policy stays, only the floor's statistics start again.
  const arenaPolicy = beforeArena.stats.policyStateFingerprint;
  assert.ok(arenaPolicy);
  const largeArena = { widthMeters: 8, heightMeters: 5 };
  const large = expectType(await request({ type: "arena", arena: largeArena }), "reset", "another arena must be accepted");
  assert.equal(large.stats.sessionId, beforeArena.stats.sessionId);
  assert.equal(large.stats.policyVersion, beforeArena.stats.policyVersion);
  assert.equal(large.stats.policyStateFingerprint, arenaPolicy);
  assert.equal(large.stats.configVersion, beforeArena.stats.configVersion);
  assert.equal(large.stats.samples, beforeArena.stats.samples);
  assert.equal(large.stats.episode, beforeArena.stats.episode);
  assert.equal(large.stats.challengeStatsStartEpisode, beforeArena.stats.episode);
  assert.equal(large.stats.phase, "paused");
  assert.equal(large.stats.seed, 1337);
  assert.ok(arenaDimensionsEqual(large.stats.arena, largeArena));
  const largeEnvironment = large.stats.policyMetadata.environment;
  assert.ok(arenaDimensionsEqual(largeEnvironment.arena, largeArena));
  assert.equal(largeEnvironment.scenario, 7);
  assert.equal(largeEnvironment.layoutFingerprint, environmentLayoutFingerprint(7, DEFAULT_CUSTOM_LEVEL));
  assert.equal(largeEnvironment.robotId, DEFAULT_ROBOT_ID);
  assert.equal(largeEnvironment.seed, 1337);
  assert.equal(largeEnvironment.observationNormalizationVersion, 2);
  assert.equal(largeEnvironment.rewardContractVersion, 2);

  eventCount = events.length;
  send({ type: "arena", requestId: large.requestId, arena: largeArena });
  assert.equal(events.length, eventCount + 1);
  const repeated = expectType(events.at(-1), "reset", "a repeated arena change must be answered again");
  assert.equal(repeated.requestId, large.requestId);
  assert.equal(repeated.stats.sessionId, large.stats.sessionId);

  const defaultArena = expectType(await request({ type: "arena", arena: DEFAULT_ARENA }), "reset", "the default arena must be accepted");
  assert.equal(defaultArena.stats.sessionId, large.stats.sessionId);
  assert.ok(arenaDimensionsEqual(defaultArena.stats.arena, DEFAULT_ARENA));
  assert.ok(arenaDimensionsEqual(defaultArena.stats.policyMetadata.environment.arena, DEFAULT_ARENA));

  const reset = expectType(await request({ type: "reset" }), "reset", "a reset must be accepted");
  assert.equal(reset.stats.sessionId, defaultArena.stats.sessionId + 1);
  assert.equal(reset.stats.policyVersion, defaultArena.stats.policyVersion + 1);
  assert.notEqual(reset.stats.policyStateFingerprint, arenaPolicy, "a reset must create a new policy");
  assert.equal(reset.stats.phase, "idle");
  assert.equal(reset.stats.rewardMeanMinimum, null);
  assert.equal(reset.stats.rewardMeanMaximum, null);
  console.log("Trainer worker passed: settings, algorithm, robot, floor and arena changes");
} finally {
  await trainer.close();
}
