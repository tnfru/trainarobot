// The simulation itself: observations, driving, rewards and how an episode ends.
import { DEFAULT_TRAINING_CONFIG, normalizeCustomLevel, normalizeTrainingConfig } from "../lib/config.ts";
import {
  EPISODE_STEP_REFERENCE_ARENA,
  IncompatibleRobotLevelError,
  maxEpisodeStepsForArena,
  OBSERVATION_SIZE,
  observationSize,
  RobotEnvironment,
} from "../lib/environment.ts";
import { ARENA_INSET } from "../lib/level-editor.ts";
import {
  getRobotProfile,
  getRobotSensorRig,
  POLICY_CONTROL_HZ,
  ROBOT_IDS,
  robotCollisionRadius,
} from "../lib/robots.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import type { RobotProfile } from "../lib/robots.ts";

const largeLevel = normalizeCustomLevel({
  schemaVersion: 2,
  coordinateSpace: "meters",
  arena: { widthMeters: 8, heightMeters: 5 },
  robot: { x: 0.5, y: 2.5 },
  goal: { x: 7.5, y: 2.5 },
  obstacles: [{ x: 3, y: 1.5, width: 0.6, height: 0.4, moving: true, motion: "horizontal", amplitude: 1.2, speed: 1.1 }],
});

const largeEnvironment = new RobotEnvironment("custom", () => 0.5, { level: largeLevel });
const largeObservation = largeEnvironment.reset();
const largeCustomFrame = largeEnvironment.frame();
if (largeCustomFrame.obstacles.length !== largeLevel.obstacles.length
  || largeCustomFrame.obstacles[0].width !== largeLevel.obstacles[0].width
  || largeCustomFrame.obstacles[0].height !== largeLevel.obstacles[0].height
  || largeCustomFrame.obstacles[0].amplitude !== largeLevel.obstacles[0].amplitude) {
  throw new Error("A custom level received automatically generated obstacles");
}
if (Math.abs(largeObservation[60] - 0.875) > 1e-12) throw new Error("Goal distance was not normalized by configured arena extent");
if (maxEpisodeStepsForArena(EPISODE_STEP_REFERENCE_ARENA) !== 360
  || maxEpisodeStepsForArena({ widthMeters: 8, heightMeters: 5 }, 420) <= 420) {
  throw new Error("Episode limits lost their immutable 6 × 3 m physical reference contract");
}
for (let step = 0; step < 200; step += 1) largeEnvironment.step([0, 0]);
const largeMover = largeEnvironment.frame().obstacles.find((obstacle) => obstacle.moving);
if (!largeMover || largeMover.x < ARENA_INSET || largeMover.x + largeMover.width > largeLevel.arena.widthMeters - ARENA_INSET) {
  throw new Error("Large-arena mover escaped its physical travel bounds");
}

const environment = new RobotEnvironment(3, () => 0.42);
let observation = environment.reset();
if (observation.length !== OBSERVATION_SIZE) throw new Error(`Expected ${OBSERVATION_SIZE} observations, received ${observation.length}`);

let terminated = false;
for (let step = 0; step < 500 && !terminated; step += 1) {
  const result = environment.step([0.5, 0]);
  observation = result.observation;
  terminated = result.done;
}
if (!terminated) throw new Error("Environment did not terminate within its step limit");
if (observation.some((value) => !Number.isFinite(value))) throw new Error("Environment emitted a non-finite observation");

const driveLevel = { robot: { x: 0.5, y: 0.5 }, goal: { x: 0.9, y: 0.5 }, obstacles: [] };
const timeObservationEnvironment = new RobotEnvironment("custom", () => 0.5, { level: driveLevel });
const initialTimeObservation = timeObservationEnvironment.reset();
const timeObservationMaximumSteps = maxEpisodeStepsForArena(timeObservationEnvironment.arena, 420);
timeObservationEnvironment.steps = timeObservationMaximumSteps - 2;
const penultimateTimeObservation = timeObservationEnvironment.step([0, 0]);
const timeoutTimeObservation = timeObservationEnvironment.step([0, 0]);
if (initialTimeObservation.length !== OBSERVATION_SIZE
  || Math.abs(initialTimeObservation.at(-1)! - 1) > 1e-12
  || penultimateTimeObservation.done
  || Math.abs(penultimateTimeObservation.observation.at(-1)! - 1 / timeObservationMaximumSteps) > 1e-12
  || timeoutTimeObservation.reason !== "timeout"
  || Math.abs(timeoutTimeObservation.observation.at(-1)!) > 1e-12) {
  throw new Error("Time-remaining observations diverged from the episode timeout contract");
}
const turtleDynamics = new RobotEnvironment("custom", () => 0.5, { level: driveLevel, robotId: "turtlebot3" });
const turtleDynamicsStart = turtleDynamics.frame();
turtleDynamics.step([20, 20]);
const turtleDynamicsEnd = turtleDynamics.frame();
const turtleControlPeriod = 1 / POLICY_CONTROL_HZ;
const turtleDrive = getRobotProfile("turtlebot3").simulationSpec.drive;
if (turtleDrive.model !== "differential") throw new Error("TurtleBot 3 lost differential drive");
const turtleExpectedHeading = Math.tanh(20) * turtleDrive.maximumAngularSpeedRadiansPerSecond * turtleControlPeriod;
const turtleExpectedDistance = Math.tanh(20) * turtleDrive.maximumLinearSpeedMetersPerSecond * turtleControlPeriod;
if (Math.abs(turtleDynamicsEnd.heading - turtleExpectedHeading) > 1e-12) throw new Error("TurtleBot angular dynamics changed");
if (Math.abs(Math.hypot(turtleDynamicsEnd.x - turtleDynamicsStart.x, turtleDynamicsEnd.y - turtleDynamicsStart.y) - turtleExpectedDistance) > 1e-12) {
  throw new Error("TurtleBot linear dynamics changed");
}

const piCarVirtualLidar = getRobotSensorRig("picar-x", "picar-virtual-lidar");
const piCarStockSensors = getRobotSensorRig("picar-x", "picar-stock-sensors");
if (piCarVirtualLidar?.installation !== "simulation-only"
  || piCarVirtualLidar.policyCompatibility !== "compatible"
  || piCarStockSensors?.installation !== "stock"
  || piCarStockSensors.policyCompatibility !== "incompatible"
  || piCarStockSensors.lidarRaycast !== null) {
  throw new Error("PiCar-X must distinguish its virtual lidar from its real stock sensors");
}

const reverseEnvironment = new RobotEnvironment("custom", () => 0.5, { level: driveLevel });
const reverseStart = reverseEnvironment.frame();
reverseEnvironment.step([-20, 0]);
if (reverseEnvironment.frame().x >= reverseStart.x) throw new Error("Negative linear action did not drive backward");

const rotateEnvironment = new RobotEnvironment("custom", () => 0.5, { level: driveLevel });
const rotateStart = rotateEnvironment.frame();
rotateEnvironment.step([0, 20]);
const rotateEnd = rotateEnvironment.frame();
if (rotateEnd.x !== rotateStart.x || rotateEnd.y !== rotateStart.y || rotateEnd.heading === rotateStart.heading) {
  throw new Error("Zero linear action did not rotate in place");
}

const oversizedProfile: RobotProfile = {
  ...getRobotProfile("turtlebot3"),
  physicalSpec: {
    ...getRobotProfile("turtlebot3").physicalSpec,
    operationalFootprint: {
      shape: "circle",
      radius: { value: 0.21, unit: "m", sourceId: "robotis-opencr-model-info", sourceField: "unsupported test radius" },
      note: "Unsupported test footprint",
    },
  },
  simulationSpec: {
    ...getRobotProfile("turtlebot3").simulationSpec,
    modelVersion: "unsupported-test",
    collisionFootprint: { shape: "circle", diameter: 0.42 },
  },
};
let rejectedOversizedProfile = false;
try {
  new RobotEnvironment(1, () => 0.5, { robotProfile: oversizedProfile });
} catch (error) {
  rejectedOversizedProfile = error instanceof IncompatibleRobotLevelError;
}
if (!rejectedOversizedProfile) throw new Error("Unsupported robot geometry was not reported as incompatible");

for (const robotId of ROBOT_IDS) {
  const profile = getRobotProfile(robotId);
  const radius = robotCollisionRadius(profile);
  const edgeLevel = normalizeCustomLevel({ robot: { x: 0.001, y: 0.999 }, goal: { x: 0.8, y: 0.2 }, obstacles: [] }, robotId);
  if (edgeLevel.robot.x <= radius || edgeLevel.robot.y >= 1 - radius) {
    throw new Error(`${robotId} custom level bounds did not include its footprint`);
  }
  const edgeEnvironment = new RobotEnvironment("custom", () => 0.5, { level: edgeLevel, robotId });
  if (edgeEnvironment.step([0, 0]).reason === "collision") {
    throw new Error(`${robotId} spawned against the custom arena boundary`);
  }
}

const movingEnvironment = new RobotEnvironment(4, seededRandom(11));
const movingBefore = movingEnvironment.frame().obstacles.filter((obstacle) => obstacle.moving).map(({ x, y }) => [x, y]);
for (let step = 0; step < 8; step += 1) movingEnvironment.step([-10, 0]);
const movingAfter = movingEnvironment.frame().obstacles.filter((obstacle) => obstacle.moving).map(({ x, y }) => [x, y]);
if (movingBefore.every((position, index) => position[0] === movingAfter[index][0] && position[1] === movingAfter[index][1])) {
  throw new Error("Lesson 4 obstacles did not move");
}

const customLevel = normalizeCustomLevel({
  robot: { x: 0.1, y: 0.5 },
  goal: { x: 0.9, y: 0.5 },
  obstacles: [{ x: 0.36, y: 0.42, width: 0.12, height: 0.16 }],
});
const customEnvironment = new RobotEnvironment("custom", () => 0.5, {
  level: customLevel,
  training: { ...DEFAULT_TRAINING_CONFIG, lidarRays: 24 },
});
const customObservation = customEnvironment.reset();
const customFrame = customEnvironment.frame();
if (customObservation.length !== observationSize(24)) throw new Error(`Custom lidar configuration emitted ${customObservation.length} observations`);
if (customFrame.x !== customLevel.robot.x || customFrame.goalX !== customLevel.goal.x) throw new Error("Custom level positions were not applied");

const collisionLevel = {
  robot: { x: 0.08, y: 0.5 },
  goal: { x: 0.9, y: 0.5 },
  obstacles: [{ x: 0.12, y: 0.44, width: 0.1, height: 0.12 }],
};
const softCollision = new RobotEnvironment("custom", () => 0.5, {
  level: collisionLevel,
  training: { ...DEFAULT_TRAINING_CONFIG, collisionPenalty: 5 },
}).step([20, 0]);
const hardCollision = new RobotEnvironment("custom", () => 0.5, {
  level: collisionLevel,
  training: { ...DEFAULT_TRAINING_CONFIG, collisionPenalty: 25 },
}).step([20, 0]);
if (softCollision.reason !== "collision" || hardCollision.reason !== "collision"
  || !softCollision.terminated || softCollision.truncated) throw new Error("Collision reward smoke did not terminate");
if (Math.abs((softCollision.reward - hardCollision.reward) - 20) > 1e-9) throw new Error("Collision penalty did not affect the environment reward");

const denseProgress = new RobotEnvironment("custom", () => 0.5, {
  level: driveLevel,
  training: { ...DEFAULT_TRAINING_CONFIG, rewardPreset: "product" },
}).step([20, 0]);
const sparseProgress = new RobotEnvironment("custom", () => 0.5, {
  level: driveLevel,
  training: { ...DEFAULT_TRAINING_CONFIG, rewardPreset: "sparse" },
}).step([20, 0]);
if (denseProgress.done || denseProgress.reward === 0) throw new Error("Dense reward did not preserve progress shaping");
if (sparseProgress.done || sparseProgress.reward !== 0) throw new Error("Sparse reward emitted a non-terminal reward");

const sparseCollision = new RobotEnvironment("custom", () => 0.5, {
  level: collisionLevel,
  training: { ...DEFAULT_TRAINING_CONFIG, rewardPreset: "sparse", collisionPenalty: 25 },
}).step([20, 0]);
if (sparseCollision.reason !== "collision" || sparseCollision.reward !== -25) {
  throw new Error(`Sparse collision reward was ${sparseCollision.reward}`);
}

const sparseGoal = new RobotEnvironment("custom", () => 0.5, {
  level: { robot: { x: 0.5, y: 0.5 }, goal: { x: 0.56, y: 0.5 }, obstacles: [] },
  training: { ...DEFAULT_TRAINING_CONFIG, rewardPreset: "sparse", goalReward: 23 },
}).step([20, 0]);
if (sparseGoal.reason !== "goal" || sparseGoal.reward !== 23 || !sparseGoal.terminated || sparseGoal.truncated) {
  throw new Error(`Sparse goal reward was ${sparseGoal.reward}`);
}

const sparseTimeoutEnvironment = new RobotEnvironment("custom", () => 0.5, {
  level: driveLevel,
  training: { ...DEFAULT_TRAINING_CONFIG, rewardPreset: "sparse" },
});
let sparseTimeout = sparseTimeoutEnvironment.step([0, 0]);
for (let step = 1; step < 420; step += 1) sparseTimeout = sparseTimeoutEnvironment.step([0, 0]);
if (sparseTimeout.reason !== "timeout" || sparseTimeout.reward !== -2
  || sparseTimeout.terminated || !sparseTimeout.truncated || !sparseTimeout.done) {
  throw new Error(`Sparse timeout reward was ${sparseTimeout.reward}`);
}
const standardTimeoutEnvironment = new RobotEnvironment(1, () => 0.5, {
  arena: EPISODE_STEP_REFERENCE_ARENA,
});
let standardTimeout = standardTimeoutEnvironment.step([0, 0]);
for (let step = 1; step < 360; step += 1) {
  if (standardTimeout.done) throw new Error(`6 × 3 m episode ended before step 360: ${standardTimeout.reason}`);
  standardTimeout = standardTimeoutEnvironment.step([0, 0]);
}
if (standardTimeout.reason !== "timeout" || !standardTimeout.truncated || standardTimeout.terminated) {
  throw new Error("6 × 3 m episode did not truncate exactly at its current 360-step limit");
}

const stackedObservationConfig = normalizeTrainingConfig({ ...DEFAULT_TRAINING_CONFIG, lidarFrameStack: 3 });
const stackedObservationEnvironment = new RobotEnvironment("custom", () => 0.5, {
  level: { robot: { x: 0.2, y: 0.5 }, goal: { x: 0.9, y: 0.5 }, obstacles: [] },
  training: stackedObservationConfig,
});
const stackedInitialObservation = stackedObservationEnvironment.reset();
const stackedRayCount = stackedObservationConfig.lidarRays;
if (stackedInitialObservation.length !== observationSize(stackedRayCount, 3)
  || JSON.stringify(stackedInitialObservation.slice(0, stackedRayCount)) !== JSON.stringify(stackedInitialObservation.slice(stackedRayCount, stackedRayCount * 2))
  || JSON.stringify(stackedInitialObservation.slice(0, stackedRayCount)) !== JSON.stringify(stackedInitialObservation.slice(stackedRayCount * 2, stackedRayCount * 3))) {
  throw new Error("LiDAR reset did not fill each history slot from the initial scan");
}
stackedObservationEnvironment.frame();
const stackedNextObservation = stackedObservationEnvironment.step([1, 0]).observation;
if (JSON.stringify(stackedNextObservation.slice(stackedRayCount, stackedRayCount * 2)) !== JSON.stringify(stackedInitialObservation.slice(0, stackedRayCount))
  || JSON.stringify(stackedNextObservation.slice(stackedRayCount * 2, stackedRayCount * 3)) !== JSON.stringify(stackedInitialObservation.slice(0, stackedRayCount))) {
  throw new Error("LiDAR history was not newest-first or a read rotated it");
}

console.log("Environment passed");
