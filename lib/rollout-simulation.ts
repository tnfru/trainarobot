import { RobotEnvironment } from "./environment.ts";
import { getRobotProfile } from "./robots.ts";
import type { RolloutStepResult, RolloutWorkerInit } from "./rollout-protocol.ts";
import { seededRandom } from "./seeded-random.ts";
import { SimulationProfiler } from "./simulation-profiler.ts";

/** Every second step is drawn, and always the last one of a try. */
const FRAME_STRIDE = 2;

/**
 * One robot on one floor, a new try as soon as the last one ends. The rollout worker and the
 * trainer's fallback without workers both step this class, so they train on the same data.
 */
export class RolloutSimulation {
  /** What the robot sees at the start of its first try. */
  readonly observation: number[];
  private readonly environment: RobotEnvironment;
  private readonly profiler: SimulationProfiler | undefined;
  private readonly generation: number;
  private readonly environmentId: number;

  constructor(command: RolloutWorkerInit) {
    this.generation = command.generation;
    this.environmentId = command.environmentId;
    this.profiler = command.profiling ? new SimulationProfiler() : undefined;
    this.environment = new RobotEnvironment(command.lesson, seededRandom(command.seed), {
      level: command.customLevel,
      arena: command.arena,
      training: command.trainingConfig,
      robotProfile: getRobotProfile(command.robotId),
      sensorRigId: command.sensorRigId,
      obstacleLayoutMode: command.obstacleLayoutMode,
      seed: command.seed,
      profiler: this.profiler,
    });
    this.observation = this.environment.reset();
  }

  get officeLayoutSeed() {
    return this.environment.currentOfficeLayoutSeed;
  }

  frame() {
    return this.environment.frame();
  }

  step(action: number[], requestId: number): RolloutStepResult {
    const profileBaseline = this.profiler?.snapshot();
    const { observation, reward, done, terminated, truncated, success, reason } = this.environment.step(action);
    // Read before the reset below, which starts the next try.
    const steps = this.environment.steps;
    const frame = done || steps % FRAME_STRIDE === 0 ? this.environment.frame() : null;
    const collectorObservation = done ? this.environment.reset() : observation;
    return {
      type: "step-result",
      generation: this.generation,
      requestId,
      environmentId: this.environmentId,
      nextObservation: observation,
      collectorObservation,
      reward,
      done,
      terminated,
      truncated,
      success,
      reason,
      steps,
      frame,
      resetFrame: done ? this.environment.frame() : null,
      resetOfficeLayoutSeed: done ? this.environment.currentOfficeLayoutSeed : null,
      ...(this.profiler && profileBaseline ? { profile: this.profiler.deltaSince(profileBaseline) } : {}),
    };
  }
}
