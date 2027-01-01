import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DEFAULT_TRAINING_CONFIG } from "../../../lib/config.ts";
import { fixedLessonObstacles } from "../../../lib/built-in-layouts.ts";
import { RobotEnvironment } from "../../../lib/environment.ts";
import { seededRandom } from "../../../lib/seeded-random.ts";
import type { ArenaDimensions, Obstacle, ReplayFrame } from "../../../lib/types.ts";

type ExplicitState = {
  x: number;
  y: number;
  heading: number;
  goalX: number;
  goalY: number;
  steps: number;
  elapsed: number;
  lastLinear: number;
  lastAngular: number;
};

type StepResult = ReturnType<RobotEnvironment["step"]>;

/** One recorded step. The first entry is the start state, so it has no reward and no reason. */
type TraceStep = Pick<StepResult, "observation" | "done" | "success" | "reason"> & {
  state: ExplicitState;
  frame: ReplayFrame;
  reward: number | null;
};

const ARENAS = {
  legacy: { widthMeters: 1, heightMeters: 1 },
  legacyWide: { widthMeters: 1.6, heightMeters: 1 },
  compact: { widthMeters: 4, heightMeters: 2 },
  standard: { widthMeters: 6, heightMeters: 3 },
} as const satisfies Record<string, ArenaDimensions>;

// Bracket access is TypeScript's checked way to read private members.
function environmentState(environment: RobotEnvironment): ExplicitState {
  return {
    x: environment.x,
    y: environment.y,
    heading: environment.heading,
    goalX: environment.goalX,
    goalY: environment.goalY,
    steps: environment.steps,
    elapsed: environment["elapsed"],
    lastLinear: environment.lastLinear,
    lastAngular: environment.lastAngular,
  };
}

function applyState(environment: RobotEnvironment, state: ExplicitState, baseObstacles: Obstacle[]) {
  Object.assign(environment, state);
  environment["obstacles"] = baseObstacles.map((obstacle) => ({ ...obstacle }));
  environment["obstacles"] = environment["movingObstaclesAt"](state.elapsed);
  environment["resetLidarHistory"]();
}

function naturalCase(
  name: string,
  lesson: 2 | 4,
  arena: ArenaDimensions,
  seed: number,
  actions: number[][],
) {
  const environment = new RobotEnvironment(lesson, seededRandom(seed), {
    arena,
    training: DEFAULT_TRAINING_CONFIG,
    robotId: "turtlebot3",
  });
  const initial = environmentState(environment);
  const baseObstacles = fixedLessonObstacles(lesson, arena);
  applyState(environment, initial, baseObstacles);
  return traceCase(name, lesson, arena, initial, baseObstacles, actions, environment);
}

function explicitCase(
  name: string,
  lesson: 2 | 4,
  arena: ArenaDimensions,
  state: ExplicitState,
  actions: number[][],
) {
  const environment = new RobotEnvironment(lesson, seededRandom(91), {
    arena,
    training: DEFAULT_TRAINING_CONFIG,
    robotId: "turtlebot3",
  });
  const baseObstacles = fixedLessonObstacles(lesson, arena);
  applyState(environment, state, baseObstacles);
  return traceCase(name, lesson, arena, state, baseObstacles, actions, environment);
}

function traceCase(
  name: string,
  lesson: 2 | 4,
  arena: ArenaDimensions,
  initial: ExplicitState,
  baseObstacles: Obstacle[],
  actions: number[][],
  environment: RobotEnvironment,
) {
  const trace: TraceStep[] = [{
    state: environmentState(environment),
    observation: environment["observe"](),
    frame: environment.frame(),
    reward: null,
    done: false,
    success: false,
    reason: null,
  }];
  for (const action of actions) {
    const result = environment.step(action);
    trace.push({
      state: environmentState(environment),
      observation: result.observation,
      frame: environment.frame(),
      reward: result.reward,
      done: result.done,
      success: result.success,
      reason: result.reason,
    });
    if (result.done) break;
  }
  return {
    name,
    lesson,
    arena,
    config: {
      lidarRays: DEFAULT_TRAINING_CONFIG.lidarRays,
      goalReward: DEFAULT_TRAINING_CONFIG.goalReward,
      collisionPenalty: DEFAULT_TRAINING_CONFIG.collisionPenalty,
      sparseReward: DEFAULT_TRAINING_CONFIG.rewardPreset === "sparse",
    },
    initial,
    baseObstacles,
    actions,
    trace,
  };
}

const naturalActions = Array.from({ length: 24 }, (_, index) => [
  index < 8 ? 0.8 : index < 16 ? 0.35 : -0.25,
  Math.sin(index * 0.47) * 0.65,
]);

const data = {
  schemaVersion: 1,
  contract: {
    robotId: "turtlebot3",
    sensorRigId: "tb3-lds-02",
    controlHz: 12.5,
    lidarRangeMeters: 8,
    collisionDiameterMeters: 0.21,
    maximumLinearSpeedMetersPerSecond: 0.22,
    maximumAngularSpeedRadiansPerSecond: 2.84,
    goalRadiusMeters: 0.052,
  },
  arenas: ARENAS,
  scenarios: Object.fromEntries(Object.entries(ARENAS).flatMap(([arenaId, arena]) => (
    ([2, 4] as const).map((lesson) => [
      `${arenaId}-level-${lesson}`,
      { lesson, arena, obstacles: fixedLessonObstacles(lesson, arena) },
    ])
  ))),
  cases: [
    naturalCase("legacy-l2-natural", 2, ARENAS.legacy, 101, naturalActions),
    naturalCase("legacy-l4-movers", 4, ARENAS.legacy, 104, naturalActions),
    naturalCase("standard-l2-natural", 2, ARENAS.standard, 202, naturalActions),
    naturalCase("standard-l4-movers", 4, ARENAS.standard, 204, naturalActions),
    explicitCase("standard-l2-wall-contact", 2, ARENAS.standard, {
      x: 0.12,
      y: 2.75,
      heading: Math.PI,
      goalX: 5.4,
      goalY: 2.6,
      steps: 0,
      elapsed: 0,
      lastLinear: 0,
      lastAngular: 0,
    }, [[2, 0], [2, 0]]),
    explicitCase("standard-l2-crash-inside-goal", 2, ARENAS.standard, {
      x: 0.12,
      y: 2.75,
      heading: Math.PI,
      goalX: 0.1,
      goalY: 2.75,
      steps: 0,
      elapsed: 0,
      lastLinear: 0,
      lastAngular: 0,
    }, [[2, 0], [2, 0]]),
    explicitCase("standard-l2-goal", 2, ARENAS.standard, {
      x: 0.5,
      y: 2.7,
      heading: 0,
      goalX: 0.53,
      goalY: 2.7,
      steps: 0,
      elapsed: 0,
      lastLinear: 0,
      lastAngular: 0,
    }, [[0, 0]]),
  ],
};

const output = resolve(process.argv[2] ?? "fixtures/golden-traces.json");
await writeFile(output, `${JSON.stringify(data, null, 2)}\n`);
console.log(`WROTE_GOLDEN ${output} (${data.cases.length} cases)`);
