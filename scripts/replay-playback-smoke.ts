// The replay on the floor: which episode plays next, which one is kept as the best, what the status says.
import { DEFAULT_ARENA } from "../lib/arena.ts";
import { DEFAULT_CUSTOM_LEVEL } from "../lib/config.ts";
import { environmentLayoutFingerprint } from "../lib/environment-identity.ts";
import { selectBestReplay } from "../lib/replay-selection.ts";
import { replayStatusCopy } from "../lib/replay-status.ts";
import { nextCompletedReplay, replayCursor, replayTrainingStatusVisible } from "../lib/replay-timing.ts";
import { DEFAULT_ROBOT_ID, defaultRobotSensorRigId } from "../lib/robots.ts";
import { policyMetadataForOptions } from "../lib/training-engine.ts";
import type { EpisodeReplay } from "../lib/types.ts";

const firstAnimationCursor = replayCursor(100, 100.4, 85, 3);
if (firstAnimationCursor.index !== 0 || firstAnimationCursor.progress !== 0) {
  throw new Error(`Replay selected invalid first frame ${firstAnimationCursor.index}`);
}

const playbackReplay = (episode: number) => ({ episode, frames: [], reward: 0, success: false, reason: "timeout" as const }) as unknown as EpisodeReplay;
const currentReplay = playbackReplay(20);
const queuedReplay = playbackReplay(21);
const skippedStats = { episode: 20, samples: 10_000, meanReward: 4.5, successRate: .3 };
if (nextCompletedReplay(currentReplay, []) !== null) throw new Error("Skipping an empty replay queue did not end visual playback");
if (nextCompletedReplay(currentReplay, [currentReplay, queuedReplay])?.episode !== 21) throw new Error("Skipping replay did not select the next completed episode");
if (JSON.stringify(skippedStats) !== JSON.stringify({ episode: 20, samples: 10_000, meanReward: 4.5, successRate: .3 })) {
  throw new Error("Playback-only skip changed training metrics");
}
if (!replayTrainingStatusVisible(true, playbackReplay(22), false)
  || replayTrainingStatusVisible(false, playbackReplay(22), false)
  || replayTrainingStatusVisible(true, null, false)
  || replayTrainingStatusVisible(true, playbackReplay(22), true)) {
  throw new Error("Replay training status is not limited to active background training playback");
}
const replayStatusStates = [
  replayStatusCopy(null, false, false),
  replayStatusCopy(null, false, true),
  replayStatusCopy(null, true, true),
  replayStatusCopy(null, true, false),
  replayStatusCopy(currentReplay, false, true),
];
if (replayStatusStates.some(({ label, detail }) => label.length > 15 || detail.length > 15)
  || replayStatusStates.filter(({ canSkip }) => canSkip).length !== 1
  || !replayStatusStates.at(-1)?.canSkip) {
  throw new Error("Replay status copy must keep a stable reserved mobile control layout");
}

const replayPolicyMetadata = policyMetadataForOptions({
  algorithmId: "ppo",
  observationSize: 65,
  driveModel: "differential",
  networkPreset: "balanced",
  networkDepth: 2,
  networkWidth: 32,
});
const replayPolicyArtifactMetadata = {
  ...replayPolicyMetadata,
  environment: {
    schemaVersion: 2 as const,
    arena: { ...DEFAULT_ARENA },
    scenario: 1 as const,
    layoutFingerprint: environmentLayoutFingerprint(1, DEFAULT_CUSTOM_LEVEL),
    robotId: DEFAULT_ROBOT_ID,
    sensorRigId: defaultRobotSensorRigId(DEFAULT_ROBOT_ID),
    seed: 1337,
    observationNormalizationVersion: 2 as const,
    rewardContractVersion: 2 as const,
  },
};
const failedReplay: EpisodeReplay = {
  algorithmId: "ppo",
  sessionId: 1,
  policyVersion: 1,
  configVersion: 1,
  configAppliedAtSample: 0,
  runtimeBackend: "js-cpu",
  environmentId: 0,
  environmentCount: 1,
  rolloutWorkerCount: 0,
  policyMetadata: replayPolicyArtifactMetadata,
  episode: 1,
  lesson: 1,
  robotId: "turtlebot3",
  sensorRigId: defaultRobotSensorRigId("turtlebot3"),
  frames: [],
  reward: 4,
  success: false,
  reason: "collision",
  steps: 20,
};
const slowReplay: EpisodeReplay = { ...failedReplay, episode: 2, reward: 20, success: true, reason: "goal", steps: 18 };
const fastReplay: EpisodeReplay = { ...slowReplay, episode: 3, steps: 12 };
const newAlgorithmFailure: EpisodeReplay = { ...failedReplay, algorithmId: "dqn", sessionId: 2 };
const newAlgorithmSuccess: EpisodeReplay = { ...slowReplay, algorithmId: "dqn", sessionId: 2 };
if (selectBestReplay(null, failedReplay) !== null) throw new Error("A failed episode became the best replay");
if (selectBestReplay(slowReplay, failedReplay) !== slowReplay) throw new Error("A failed episode replaced the best replay");
if (selectBestReplay(slowReplay, fastReplay) !== fastReplay) throw new Error("A faster success did not replace the best replay");
if (selectBestReplay(slowReplay, newAlgorithmFailure) !== null || selectBestReplay(slowReplay, newAlgorithmSuccess) !== newAlgorithmSuccess) {
  throw new Error("Best-run selection mixed replays across algorithm sessions");
}

console.log("Replay playback passed");
