import type { ArenaDimensions, CustomLevel, EpisodeReplay, ObstacleLayoutMode, ReplayFrame, ScenarioId, TrainingConfig } from "./types.ts";
import type { RobotId } from "./robots.ts";
import type { SimulationProfileSnapshot } from "./simulation-profiler.ts";

export type RolloutWorkerInit = {
  type: "init";
  generation: number;
  environmentId: number;
  lesson: ScenarioId;
  customLevel: CustomLevel;
  arena: ArenaDimensions;
  trainingConfig: TrainingConfig;
  robotId: RobotId;
  sensorRigId: string;
  obstacleLayoutMode: ObstacleLayoutMode;
  seed: number;
  /** Enables per-response simulation timing deltas for benchmark callers. */
  profiling?: boolean;
};

export type RolloutWorkerStep = {
  type: "step";
  generation: number;
  requestId: number;
  action: number[];
};

export type RolloutWorkerCommand = RolloutWorkerInit | RolloutWorkerStep;

export type RolloutWorkerReady = {
  type: "ready";
  generation: number;
  environmentId: number;
  observation: number[];
  frame: ReplayFrame;
  officeLayoutSeed: number | null;
};

export type RolloutStepResult = {
  type: "step-result";
  generation: number;
  requestId: number;
  environmentId: number;
  nextObservation: number[];
  collectorObservation: number[];
  reward: number;
  done: boolean;
  terminated: boolean;
  truncated: boolean;
  success: boolean;
  reason: EpisodeReplay["reason"] | null;
  steps: number;
  frame: ReplayFrame | null;
  resetFrame: ReplayFrame | null;
  resetOfficeLayoutSeed: number | null;
  /** Present only when the matching init command requested profiling. */
  profile?: SimulationProfileSnapshot;
};

export type RolloutWorkerFailure = {
  type: "error";
  generation: number;
  environmentId: number;
  reason: string;
};

export type RolloutWorkerEvent = RolloutWorkerReady | RolloutStepResult | RolloutWorkerFailure;
