import type { RewardTerms } from "../environment.ts";
import { POLICY_CONTROL_HZ, type RobotId } from "../robots.ts";
import { environmentSeed } from "../trainer-seeds.ts";
import type { LessonId, ReplayFrame, TrainingConfig } from "../types.ts";
import { createCourseEnvironment } from "./course-environment.ts";

/** The learner drives at the robot's own control rate, so one key step is one policy step. */
export const DRIVE_STEP_MS = 1000 / POLICY_CONTROL_HZ;
/** tanh of the policy output sets the wheel command; this keeps full stick inside the finite range. */
const FULL_COMMAND = 0.999;

/** forward: +1 full ahead, -1 full reverse. turn: +1 full right (clockwise on screen). */
export type DriveInput = { readonly forward: number; readonly turn: number };

export const IDLE_INPUT: DriveInput = { forward: 0, turn: 0 };

const FORWARD_KEYS = new Set(["ArrowUp", "KeyW"]);
const REVERSE_KEYS = new Set(["ArrowDown", "KeyS"]);
const LEFT_KEYS = new Set(["ArrowLeft", "KeyA"]);
const RIGHT_KEYS = new Set(["ArrowRight", "KeyD"]);

/** Keys the drive listens to (`KeyboardEvent.code`, so WASD sits in the same place on every layout). */
export function isDriveKey(code: string) {
  return FORWARD_KEYS.has(code) || REVERSE_KEYS.has(code) || LEFT_KEYS.has(code) || RIGHT_KEYS.has(code);
}

const pressedIn = (pressed: ReadonlySet<string>, keys: ReadonlySet<string>) => [...keys].some((key) => pressed.has(key));

export function keysToInput(pressed: ReadonlySet<string>): DriveInput {
  return {
    forward: Number(pressedIn(pressed, FORWARD_KEYS)) - Number(pressedIn(pressed, REVERSE_KEYS)),
    turn: Number(pressedIn(pressed, RIGHT_KEYS)) - Number(pressedIn(pressed, LEFT_KEYS)),
  };
}

/**
 * Held keys plus keys tapped since the last step: the drive samples keys once per step, so a
 * tap shorter than a step would otherwise never reach the robot.
 */
export function createDriveKeys() {
  const held = new Set<string>();
  const tapped = new Set<string>();
  return {
    press(code: string) {
      held.add(code);
      tapped.add(code);
    },
    release(code: string) {
      held.delete(code);
    },
    clear() {
      held.clear();
      tapped.clear();
    },
    /** The keys' input for the next step, or null when no key counts. */
    take(): DriveInput | null {
      const pressed = new Set([...held, ...tapped]);
      tapped.clear();
      return pressed.size ? keysToInput(pressed) : null;
    },
  };
}

/** Stick offset in units of its radius, screen axes (y down). Outside the ring counts as full. */
export function stickToInput(x: number, y: number): DriveInput {
  const length = Math.hypot(x, y);
  const scale = length > 1 ? 1 / length : 1;
  return { forward: -y * scale, turn: x * scale };
}

const clampUnit = (value: number) => Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;

/** The policy's raw action for an input: the environment applies tanh to each part. */
export function driveAction(input: DriveInput): [number, number] {
  return [Math.atanh(clampUnit(input.forward) * FULL_COMMAND), Math.atanh(clampUnit(input.turn) * FULL_COMMAND)];
}

/** The reward so far, term by term; `total` is what the robot would have earned. */
export type DriveTicker = RewardTerms & { readonly total: number };

const EMPTY_TICKER: DriveTicker = { progress: 0, time: 0, crash: 0, goal: 0, total: 0 };

export type DriveStep = {
  readonly terms: RewardTerms;
  readonly reward: number;
  readonly done: boolean;
  readonly reason: "goal" | "collision" | "timeout" | null;
};

export type DriveSessionOptions = {
  scenario: LessonId;
  robotId: RobotId;
  /** Already normalized, e.g. by `courseRunConfig`: the reward the robot trains with. */
  config: TrainingConfig;
  /** The lesson seed. The drive starts where the first training environment starts. */
  seed: number;
};

/**
 * One try driven by the learner: the product environment and reward, stepped on the main
 * thread, one step per `DRIVE_STEP_MS`. The ticker sums the reward terms the environment
 * reports, so it shows exactly the points training would give.
 */
export function createDriveSession({ scenario, robotId, config, seed }: DriveSessionOptions) {
  const environment = createCourseEnvironment(scenario, robotId, config, environmentSeed(seed, 0));
  // The trainer resets each environment once more after building it; so does the drive.
  environment.reset();
  let ticker = EMPTY_TICKER;
  let last: DriveStep | null = null;

  return {
    arena: environment.arena,
    robotProfile: environment.robotProfile,
    /** What the drawn rays mean: the policy's readings are normalized to this range. */
    lidar: {
      rangeMeters: environment.sensorRig.policyClippingRangeMeters,
      fieldOfViewRadians: environment.sensorRig.lidarRaycast.fieldOfViewRadians,
    },
    get ticker() {
      return ticker;
    },
    get steps() {
      return environment.steps;
    },
    get done() {
      return last?.done ?? false;
    },
    get reason() {
      return last?.reason ?? null;
    },
    step(input: DriveInput): DriveStep {
      if (last?.done) return last;
      const result = environment.step(driveAction(input));
      const { rewardTerms: terms } = result;
      ticker = {
        progress: ticker.progress + terms.progress,
        time: ticker.time + terms.time,
        crash: ticker.crash + terms.crash,
        goal: ticker.goal + terms.goal,
        total: ticker.total + result.reward,
      };
      last = { terms, reward: result.reward, done: result.done, reason: result.reason };
      return last;
    },
    frame(): ReplayFrame {
      return environment.frame();
    },
    /** Where the goal arrow points: distance in meters and bearing from the heading, + is right. */
    goal() {
      const dx = environment.goalX - environment.x;
      const dy = environment.goalY - environment.y;
      const bearing = Math.atan2(dy, dx) - environment.heading;
      return { distance: Math.hypot(dx, dy), bearing: Math.atan2(Math.sin(bearing), Math.cos(bearing)) };
    },
  };
}

export type DriveSession = ReturnType<typeof createDriveSession>;
