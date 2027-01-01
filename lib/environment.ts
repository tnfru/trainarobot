import { DEFAULT_TRAINING_CONFIG, normalizeCustomLevel, normalizeTrainingConfig } from "./config.ts";
import { DEFAULT_ARENA, arenaDiagonal, normalizeArenaDimensions } from "./arena.ts";
import {
  DEFAULT_OBSTACLE_LAYOUT_MODE,
  fixedLessonObstacles,
  lessonObstacles,
  movingObstacle,
} from "./built-in-layouts.ts";
import {
  DEFAULT_ROBOT_ID,
  POLICY_CONTROL_HZ,
  POLICY_OBSERVATION_ORDER,
  angularSpeedLimit,
  defaultRobotSensorRigId,
  getRobotProfile,
  resolveRobotRuntime,
  robotCollisionRadius,
  robotProfileProblems,
  type RobotId,
  type RobotProfile,
  type RobotSensorRig,
} from "./robots.ts";
import type { ArenaDimensions, CustomLevelInput, LessonId, Obstacle, ObstacleLayoutMode, ReplayFrame, ScenarioId, TrainingConfig } from "./types";
import { clipAndNormalizeLidar, scanLidar } from "./lidar.ts";
import {
  firstSweptCollisionTime,
  footprintWithClearance,
  interpolatePose,
  poseCollides,
  type CollisionFootprint,
  type RobotPose,
} from "./geometry.ts";
import { GOAL_PHYSICAL_RADIUS_METERS, goalVisibleMarginMeters } from "./goal.ts";
import { SPAWN_CLEARANCE } from "./environment-constants.ts";
import { isOfficeLesson, officeLayout, type OfficeLayout } from "./office-layout.ts";
import {
  officeHeldOutEvaluationSeed,
  officeTrainingLayoutSeed,
  type OfficeSeedStream,
} from "./office-seeds.ts";
import type { SimulationProfiler } from "./simulation-profiler.ts";
import { stepRewardTerms, type RewardTerms } from "./reward-preset.ts";

const LIDAR_RAYS = 60;
export const MAX_EPISODE_STEPS = 360;
// Episode budgets scale from the current standard 6 x 3 metre training floor.
// This immutable physical reference prevents a future DEFAULT_ARENA change from
// silently changing every existing arena's time limit again.
export const EPISODE_STEP_REFERENCE_ARENA: Readonly<ArenaDimensions> = Object.freeze({
  widthMeters: 6,
  heightMeters: 3,
});

export function observationSize(lidarRays: number, lidarFrameStack = 1) {
  return lidarRays * lidarFrameStack + POLICY_OBSERVATION_ORDER.length - 1;
}

export const OBSERVATION_SIZE = observationSize(LIDAR_RAYS);

export const ROBOT_RADIUS = robotCollisionRadius(getRobotProfile(DEFAULT_ROBOT_ID));
const GOAL_RADIUS = GOAL_PHYSICAL_RADIUS_METERS;

export type { RewardTerms } from "./reward-preset.ts";

type StepResult = {
  observation: number[];
  reward: number;
  rewardTerms: RewardTerms;
  done: boolean;
  terminated: boolean;
  truncated: boolean;
  success: boolean;
  reason: "goal" | "collision" | "timeout" | null;
};

type SpawnZone = "left" | "right" | "top" | "bottom";
type Point = { x: number; y: number };

function wrapAngle(value: number) {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

function pointInObstacle(x: number, y: number, obstacle: Obstacle, padding = 0) {
  return (
    x >= obstacle.x - padding &&
    x <= obstacle.x + obstacle.width + padding &&
    y >= obstacle.y - padding &&
    y <= obstacle.y + obstacle.height + padding
  );
}

function isBlocked(x: number, y: number, obstacles: Obstacle[], arena: ArenaDimensions, padding = 0) {
  if (x < padding || x > arena.widthMeters - padding || y < padding || y > arena.heightMeters - padding) return true;
  return obstacles.some((obstacle) => pointInObstacle(x, y, obstacle, padding));
}

/** Whether a goal may not sit at (x, y): off the floor or within its radius of a block. */
export function goalBlocked(goal: Point, obstacles: Obstacle[], arena: ArenaDimensions) {
  return isBlocked(goal.x, goal.y, obstacles, arena, GOAL_RADIUS);
}

export type EnvironmentOptions = {
  level?: CustomLevelInput;
  arena?: ArenaDimensions;
  training?: TrainingConfig;
  robotId?: RobotId;
  robotProfile?: RobotProfile;
  sensorRigId?: string;
  obstacleLayoutMode?: ObstacleLayoutMode;
  /** Explicit collector seed used to derive the office episode stream. */
  seed?: number;
  officeSeedStream?: OfficeSeedStream;
  /** Required for fixed mode; useful for deterministic replay and evaluation. */
  officeLayoutSeed?: number;
  /** First fixed held-out seed index. Subsequent resets advance through the set. */
  officeEvaluationOffset?: number;
  /** Opt-in benchmark instrumentation. Omit this on normal simulation paths. */
  profiler?: SimulationProfiler;
};

export class IncompatibleRobotLevelError extends Error {
  constructor(robot: RobotProfile, lesson: ScenarioId) {
    super(`${robot.name} cannot spawn safely in ${lesson === "custom" ? "the custom level" : `lesson ${lesson}`}.`);
    this.name = "IncompatibleRobotLevelError";
  }
}

export class RobotEnvironment {
  readonly lesson: ScenarioId;
  x = 0.13;
  y = 0.5;
  heading = 0;
  goalX = 0.88;
  goalY = 0.5;
  steps = 0;
  lastLinear = 0;
  lastAngular = 0;
  private elapsed = 0;
  private readonly maximumEpisodeSteps: number;
  private readonly random: () => number;
  private readonly customLevel: ReturnType<typeof normalizeCustomLevel> | null;
  private readonly training: TrainingConfig;
  readonly robotProfile: RobotProfile;
  readonly sensorRig: RobotSensorRig & { lidarRaycast: NonNullable<RobotSensorRig["lidarRaycast"]>; policyClippingRangeMeters: number };
  readonly arena: ArenaDimensions;
  private obstacles: Obstacle[] = [];
  private office: OfficeLayout | null = null;
  readonly obstacleLayoutMode: ObstacleLayoutMode;
  private readonly officeSeedRoot: number;
  private readonly officeSeedStream: OfficeSeedStream;
  private readonly fixedOfficeLayoutSeed: number | null;
  private readonly officeEvaluationOffset: number;
  private officeEpisodeIndex = 0;
  private readonly profiler: SimulationProfiler | null;
  currentOfficeLayoutSeed: number | null = null;
  /** Newest scan first. This is mutated only by reset and step, never by reads. */
  private lidarHistory: number[][] = [];

  constructor(lesson: ScenarioId, random = Math.random, options: EnvironmentOptions = {}) {
    this.lesson = lesson;
    this.random = random;
    this.profiler = options.profiler ?? null;
    const selectedProfile = options.robotProfile ?? getRobotProfile(options.robotId ?? DEFAULT_ROBOT_ID);
    const runtime = resolveRobotRuntime(selectedProfile, options.sensorRigId ?? defaultRobotSensorRigId(selectedProfile));
    this.robotProfile = runtime.profile;
    this.sensorRig = runtime.sensorRig;
    if (robotProfileProblems(this.robotProfile).length) throw new IncompatibleRobotLevelError(this.robotProfile, lesson);
    this.customLevel = lesson === "custom" && options.level ? normalizeCustomLevel(options.level, this.robotProfile.id) : null;
    this.arena = this.customLevel?.arena ?? normalizeArenaDimensions(options.arena ?? DEFAULT_ARENA);
    const baseEpisodeSteps = isOfficeLesson(lesson)
      ? 540
      : lesson === 4 || lesson === "custom"
        ? 420
        : MAX_EPISODE_STEPS;
    this.maximumEpisodeSteps = maxEpisodeStepsForArena(this.arena, baseEpisodeSteps);
    this.training = normalizeTrainingConfig(options.training ?? DEFAULT_TRAINING_CONFIG, this.robotProfile.id);
    this.obstacleLayoutMode = options.obstacleLayoutMode ?? DEFAULT_OBSTACLE_LAYOUT_MODE;
    this.officeSeedStream = options.officeSeedStream ?? (options.officeLayoutSeed === undefined ? "training" : "fixed");
    this.fixedOfficeLayoutSeed = options.officeLayoutSeed === undefined ? null : Math.trunc(options.officeLayoutSeed) >>> 0;
    this.officeEvaluationOffset = Number.isFinite(options.officeEvaluationOffset)
      ? Math.max(0, Math.trunc(options.officeEvaluationOffset as number))
      : 0;
    this.officeSeedRoot = Number.isFinite(options.seed)
      ? Math.trunc(options.seed as number) >>> 0
      : isOfficeLesson(lesson) ? Math.floor(this.random() * 4294967296) >>> 0 : 0;
    if (this.officeSeedStream === "fixed" && this.fixedOfficeLayoutSeed === null) {
      throw new Error("Fixed office generation requires an explicit officeLayoutSeed");
    }
    this.reset();
  }

  reset() {
    const profileStarted = this.profiler?.start();
    this.steps = 0;
    this.elapsed = 0;
    this.lastLinear = 0;
    this.lastAngular = 0;
    this.obstacles = this.baseObstacles();
    this.obstacles = this.movingObstaclesAt(this.elapsed);
    this.placeRobotAndGoal();
    this.resetLidarHistory();
    const observation = this.observe();
    if (profileStarted !== undefined) this.profiler!.finish("environmentReset", profileStarted);
    return observation;
  }

  step(rawAction: number[]): StepResult {
    const stepProfileStarted = this.profiler?.start();
    const deltaTime = 1 / POLICY_CONTROL_HZ;
    const oldDistance = Math.hypot(this.goalX - this.x, this.goalY - this.y);
    const firstPose = { x: this.x, y: this.y, heading: this.heading };
    const firstElapsed = this.elapsed;
    const drive = this.robotProfile.simulationSpec.drive;
    const linear = Math.tanh(rawAction[0]) * drive.maximumLinearSpeedMetersPerSecond;
    const angular = drive.model === "differential"
      ? Math.tanh(rawAction[1]) * drive.maximumAngularSpeedRadiansPerSecond
      : linear / drive.wheelbaseMeters * Math.tan(Math.tanh(rawAction[1]) * drive.maximumSteeringAngleRadians);
    this.lastLinear = linear;
    this.lastAngular = angular;
    this.steps += 1;
    const physicsProfileStarted = this.profiler?.start();
    const moverDurationBeforePhysics = this.profiler?.durationMs("moverInterpolation") ?? 0;
    const targetElapsed = firstElapsed + deltaTime;
    const targetObstacles = this.movingObstaclesAt(targetElapsed);
    const targetHeading = wrapAngle(this.heading + angular * deltaTime);
    const targetPose = {
      x: this.x + Math.cos(targetHeading) * linear * deltaTime,
      y: this.y + Math.sin(targetHeading) * linear * deltaTime,
      heading: targetHeading,
    };
    const collisionTime = firstSweptCollisionTime(
      this.robotProfile.simulationSpec.collisionFootprint,
      firstPose,
      targetPose,
      {
        at: (progress) => this.movingObstaclesAt(firstElapsed + deltaTime * progress),
        maximumCenterSpeeds: this.movingObstacleSpeeds(deltaTime),
      },
      this.arena,
    );
    const collision = collisionTime !== null;
    if (collisionTime === null) {
      this.x = targetPose.x;
      this.y = targetPose.y;
      this.heading = targetPose.heading;
      this.obstacles = targetObstacles;
      this.elapsed = targetElapsed;
    } else {
      const contactPose = interpolatePose(firstPose, targetPose, collisionTime);
      this.x = contactPose.x;
      this.y = contactPose.y;
      this.heading = contactPose.heading;
      this.elapsed = firstElapsed + deltaTime * collisionTime;
      this.obstacles = this.movingObstaclesAt(this.elapsed);
    }
    if (physicsProfileStarted !== undefined) {
      const nestedMoverDuration = this.profiler!.durationMs("moverInterpolation") - moverDurationBeforePhysics;
      this.profiler!.finish("collisionPhysics", physicsProfileStarted, nestedMoverDuration);
    }

    const newDistance = Math.hypot(this.goalX - this.x, this.goalY - this.y);
    const success = !collision && newDistance <= GOAL_RADIUS;
    const timeout = this.steps >= this.maximumEpisodeSteps;

    const reason: StepResult["reason"] = collision ? "collision" : success ? "goal" : timeout ? "timeout" : null;
    const { reward, terms: rewardTerms } = stepRewardTerms(this.training, {
      oldDistance,
      newDistance,
      angular,
      arenaDiagonal: arenaDiagonal(this.arena),
      ending: reason,
    });

    const terminated = collision || success;
    const truncated = timeout && !terminated;
    this.advanceLidarHistory();
    const result = {
      observation: this.observe(),
      reward,
      rewardTerms,
      done: terminated || truncated,
      terminated,
      truncated,
      success,
      reason,
    };
    if (stepProfileStarted !== undefined) this.profiler!.finish("environmentStep", stepProfileStarted);
    return result;
  }

  /**
   * Puts the robot at `pose` and the goal at `goal` as a try starts (full time left, no
   * speed, a fresh LiDAR history) and returns that observation; null when the robot would
   * touch a wall or a block there. Draws no random numbers. Only Lesson 6's probes call it
   * (`lib/course/value-map.ts`, `lib/course/routes.ts`), on an environment of their own.
   */
  placeRobot(pose: RobotPose, goal: Point): number[] | null {
    this.elapsed = 0;
    this.obstacles = this.movingObstaclesAt(0);
    if (poseCollides(this.robotProfile.simulationSpec.collisionFootprint, pose, this.obstacles, this.arena)) return null;
    this.steps = 0;
    this.lastLinear = 0;
    this.lastAngular = 0;
    this.x = pose.x;
    this.y = pose.y;
    this.heading = pose.heading;
    this.goalX = goal.x;
    this.goalY = goal.y;
    this.resetLidarHistory();
    return this.observe();
  }

  frame(): ReplayFrame {
    const profileStarted = this.profiler?.start();
    const frame = {
      x: this.x,
      y: this.y,
      heading: this.heading,
      goalX: this.goalX,
      goalY: this.goalY,
      lidar: this.lidar(),
      obstacles: this.obstacles.map((obstacle) => ({ ...obstacle })),
    };
    if (profileStarted !== undefined) this.profiler!.finish("environmentFrame", profileStarted);
    return frame;
  }

  private placeRobotAndGoal() {
    if (this.customLevel) {
      this.x = this.customLevel.robot.x;
      this.y = this.customLevel.robot.y;
      this.goalX = this.customLevel.goal.x;
      this.goalY = this.customLevel.goal.y;
      this.heading = Math.atan2(this.goalY - this.y, this.goalX - this.x) + (this.random() - 0.5) * 1.8;
      return;
    }

    if (this.office) {
      this.x = this.office.robot.x;
      this.y = this.office.robot.y;
      this.goalX = this.office.goal.x;
      this.goalY = this.office.goal.y;
      this.heading = this.office.heading + (this.random() - 0.5) * 0.28;
      return;
    }

    const availablePairs: [SpawnZone, SpawnZone][] = this.lesson === 3
      ? [["left", "right"]]
      : [["left", "right"], ["top", "bottom"]];
    const selectedPairIndex = Math.floor(this.random() * availablePairs.length);
    const orderedPairs = [
      availablePairs[selectedPairIndex],
      ...availablePairs.filter((_, index) => index !== selectedPairIndex),
    ];
    const initiallyReversed = this.random() < 0.5;
    const footprint = this.robotProfile.simulationSpec.collisionFootprint;
    const dimensions = footprint.shape === "circle"
      ? { length: footprint.diameter, width: footprint.diameter }
      : footprint;
    const robotPadding = Math.max(dimensions.length, dimensions.width) / 2 + SPAWN_CLEARANCE;
    const minimumSpawnDistance = Math.max(0.2, Math.min(this.arena.widthMeters, this.arena.heightMeters) * 0.58);
    for (const pair of orderedPairs) {
      for (const reversed of [initiallyReversed, !initiallyReversed]) {
        const robotZone = reversed ? pair[1] : pair[0];
        const goalZone = reversed ? pair[0] : pair[1];
        for (let attempt = 0; attempt < 60; attempt += 1) {
          const robot = this.sampleZone(robotZone, robotPadding);
          const goal = this.sampleZone(goalZone, goalVisibleMarginMeters(this.arena));
          const heading = Math.atan2(goal.y - robot.y, goal.x - robot.x) + (this.random() - 0.5) * 1.8;
          const farEnough = Math.hypot(goal.x - robot.x, goal.y - robot.y) >= minimumSpawnDistance;
          const safe = farEnough
            && !poseCollides(footprintWithClearance(footprint, SPAWN_CLEARANCE), { ...robot, heading }, this.obstacles, this.arena)
            && !goalBlocked(goal, this.obstacles, this.arena);
          if (!safe) continue;
          this.x = robot.x;
          this.y = robot.y;
          this.goalX = goal.x;
          this.goalY = goal.y;
          this.heading = heading;
          return;
        }
      }
    }

    for (const pair of orderedPairs) {
      for (const reversed of [initiallyReversed, !initiallyReversed]) {
        const safePair = this.findSafeZonePair(reversed ? pair[1] : pair[0], reversed ? pair[0] : pair[1], robotPadding, minimumSpawnDistance, footprint);
        if (!safePair) continue;
        const heading = Math.atan2(safePair.goal.y - safePair.robot.y, safePair.goal.x - safePair.robot.x);
        this.x = safePair.robot.x;
        this.y = safePair.robot.y;
        this.goalX = safePair.goal.x;
        this.goalY = safePair.goal.y;
        this.heading = heading;
        return;
      }
    }
    throw new IncompatibleRobotLevelError(this.robotProfile, this.lesson);
  }

  private sampleZone(zone: SpawnZone, padding: number): Point {
    const margin = Math.max(0.08, padding);
    const horizontal = zone === "left" || zone === "right";
    const depth = horizontal ? this.arena.widthMeters : this.arena.heightMeters;
    const span = horizontal ? this.arena.heightMeters : this.arena.widthMeters;
    const edgeMaximum = Math.max(margin, Math.min(margin + 0.1, depth * 0.42));
    const edge = margin + this.random() * Math.max(0.02, edgeMaximum - margin);
    const alongEdge = margin + this.random() * Math.max(0, span - margin * 2);
    if (zone === "left") return { x: edge, y: alongEdge };
    if (zone === "right") return { x: this.arena.widthMeters - edge, y: alongEdge };
    if (zone === "top") return { x: alongEdge, y: edge };
    return { x: alongEdge, y: this.arena.heightMeters - edge };
  }

  private findSafeZonePair(
    robotZone: SpawnZone,
    goalZone: SpawnZone,
    robotPadding: number,
    minimumDistance: number,
    footprint: CollisionFootprint,
  ) {
    const robotCandidates = this.zoneGrid(robotZone, robotPadding);
    const goalCandidates = this.zoneGrid(goalZone, goalVisibleMarginMeters(this.arena));
    for (const robot of robotCandidates) {
      for (const goal of goalCandidates) {
        if (Math.hypot(goal.x - robot.x, goal.y - robot.y) < minimumDistance) continue;
        const heading = Math.atan2(goal.y - robot.y, goal.x - robot.x);
        if (!poseCollides(footprintWithClearance(footprint, SPAWN_CLEARANCE), { ...robot, heading }, this.obstacles, this.arena)
          && !goalBlocked(goal, this.obstacles, this.arena)) return { robot, goal };
      }
    }
    return null;
  }

  private zoneGrid(zone: SpawnZone, padding: number) {
    const edgeMinimum = Math.max(0.08, padding);
    const horizontal = zone === "left" || zone === "right";
    const depth = horizontal ? this.arena.widthMeters : this.arena.heightMeters;
    const span = horizontal ? this.arena.heightMeters : this.arena.widthMeters;
    const edgeMaximum = Math.max(edgeMinimum, Math.min(depth * 0.42, edgeMinimum + 0.08));
    const alongMinimum = Math.max(0.08, padding);
    const alongMaximum = span - alongMinimum;
    const points: Point[] = [];
    for (let edgeIndex = 0; edgeIndex <= 4; edgeIndex += 1) {
      const edge = edgeMinimum + (edgeMaximum - edgeMinimum) * (edgeIndex / 4);
      for (let alongIndex = 0; alongIndex <= 16; alongIndex += 1) {
        const along = alongMinimum + (alongMaximum - alongMinimum) * (alongIndex / 16);
        if (zone === "left") points.push({ x: edge, y: along });
        else if (zone === "right") points.push({ x: this.arena.widthMeters - edge, y: along });
        else if (zone === "top") points.push({ x: along, y: edge });
        else points.push({ x: along, y: this.arena.heightMeters - edge });
      }
    }
    return points;
  }

  private movingObstaclesAt(elapsed: number) {
    const profileStarted = this.profiler?.start();
    const obstacles = this.obstacles.map((obstacle) => {
      if (!obstacle.moving) return obstacle;
      const wave = Math.sin(elapsed * (obstacle.speed ?? 1) + (obstacle.phase ?? 0)) * (obstacle.amplitude ?? 0.18);
      if (obstacle.motion === "horizontal") return { ...obstacle, x: (obstacle.originX ?? obstacle.x) + wave };
      return { ...obstacle, y: (obstacle.originY ?? obstacle.y) + wave };
    });
    if (profileStarted !== undefined) this.profiler!.finish("moverInterpolation", profileStarted);
    return obstacles;
  }

  private movingObstacleSpeeds(deltaTime: number) {
    return this.obstacles.map((obstacle) => obstacle.moving
      ? Math.abs((obstacle.amplitude ?? 0.18) * (obstacle.speed ?? 1) * deltaTime)
      : 0);
  }

  private observe() {
    const profileStarted = this.profiler?.start();
    const lidar = this.lidarHistory.flat();
    const dx = this.goalX - this.x;
    const dy = this.goalY - this.y;
    const distance = Math.hypot(dx, dy);
    const relativeGoal = wrapAngle(Math.atan2(dy, dx) - this.heading);
    const observation = [
      ...lidar,
      Math.min(distance / Math.max(this.arena.widthMeters, this.arena.heightMeters), 1),
      Math.sin(relativeGoal),
      Math.cos(relativeGoal),
      this.lastLinear / this.robotProfile.simulationSpec.drive.maximumLinearSpeedMetersPerSecond,
      this.lastAngular / angularSpeedLimit(this.robotProfile),
      1 - this.steps / this.maximumEpisodeSteps,
    ];
    if (profileStarted !== undefined) this.profiler!.finish("observationAssembly", profileStarted);
    return observation;
  }

  private lidar() {
    const profileStarted = this.profiler?.start();
    const simulatedLidar = this.sensorRig.lidarRaycast;
    const clippingRange = this.sensorRig.policyClippingRangeMeters;
    const simulatedReadings = scanLidar(
      this.x,
      this.y,
      this.heading,
      this.obstacles,
      this.training.lidarRays,
      simulatedLidar.maximumRangeMeters,
      simulatedLidar.fieldOfViewRadians,
      this.arena,
    );
    const readings = clipAndNormalizeLidar(simulatedReadings, simulatedLidar.maximumRangeMeters, clippingRange);
    if (profileStarted !== undefined) this.profiler!.finish("lidar", profileStarted);
    return readings;
  }

  private resetLidarHistory() {
    const initialScan = this.lidar();
    this.lidarHistory = Array.from(
      { length: this.training.lidarFrameStack },
      () => [...initialScan],
    );
  }

  private advanceLidarHistory() {
    const newest = this.lidar();
    this.lidarHistory = [newest, ...this.lidarHistory]
      .slice(0, this.training.lidarFrameStack)
      .map((scan) => [...scan]);
  }

  private baseObstacles() {
    this.office = null;
    this.currentOfficeLayoutSeed = null;
    let obstacles: Obstacle[];
    if (this.customLevel) {
      obstacles = this.customLevel.obstacles;
    } else {
      const lesson = this.lesson as LessonId;
      if (isOfficeLesson(lesson)) {
        const officeSeed = this.officeSeedStream === "fixed"
          ? this.fixedOfficeLayoutSeed!
          : this.officeSeedStream === "held-out"
            ? officeHeldOutEvaluationSeed(this.officeEvaluationOffset + this.officeEpisodeIndex)
            : officeTrainingLayoutSeed(this.officeSeedRoot, this.officeEpisodeIndex);
        this.officeEpisodeIndex += 1;
        this.currentOfficeLayoutSeed = officeSeed;
        this.office = officeLayout(lesson, this.arena, this.robotProfile, officeSeed);
        obstacles = this.office.obstacles;
      } else {
        const seed = Math.floor(this.random() * 4294967296) >>> 0;
        obstacles = this.obstacleLayoutMode === "fixed"
          ? fixedLessonObstacles(lesson, this.arena, { robotProfile: this.robotProfile })
          : lessonObstacles(lesson, this.arena, { seed, robotProfile: this.robotProfile });
      }
    }
    return obstacles.map((obstacle) => obstacle.moving ? movingObstacle({ ...obstacle }) : { ...obstacle });
  }
}

export function maxEpisodeStepsForArena(arena: ArenaDimensions, baseSteps = MAX_EPISODE_STEPS) {
  return Math.ceil(baseSteps * Math.max(1, arenaDiagonal(arena) / arenaDiagonal(EPISODE_STEP_REFERENCE_ARENA)));
}
