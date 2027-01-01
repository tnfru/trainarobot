import type { RolloutStepResult, RolloutWorkerEvent, RolloutWorkerInit } from "../lib/rollout-protocol";
import { RolloutSimulation } from "../lib/rollout-simulation";
import type { MaybePromise } from "../lib/runtime-training-engine";
import type { ReplayFrame } from "../lib/types";
import RolloutWorker from "./rollout.worker?worker";

const ROLLOUT_READY_TIMEOUT_MS = 5_000;

export type RolloutClient = {
  readonly environmentId: number;
  readonly workerBacked: boolean;
  readonly observation: number[];
  readonly initialFrame: ReplayFrame;
  readonly officeLayoutSeed: number | null;
  step(action: number[]): MaybePromise<RolloutStepResult>;
  terminate(): void;
};

/** The collector was replaced while its answer was under way; the answer no longer counts. */
export class StaleCollectorError extends Error {}

/** Physics inside the trainer worker, for browsers without nested workers. */
export class InlineRolloutClient implements RolloutClient {
  readonly workerBacked = false;
  readonly environmentId: number;
  readonly observation: number[];
  readonly initialFrame: ReplayFrame;
  readonly officeLayoutSeed: number | null;
  private readonly simulation: RolloutSimulation;
  private requestId = 0;

  constructor(command: RolloutWorkerInit) {
    this.environmentId = command.environmentId;
    this.simulation = new RolloutSimulation(command);
    this.observation = this.simulation.observation;
    this.initialFrame = this.simulation.frame();
    this.officeLayoutSeed = this.simulation.officeLayoutSeed;
  }

  step(action: number[]): RolloutStepResult {
    return this.simulation.step(action, this.requestId += 1);
  }

  terminate() {}
}

/** Physics in a worker of its own. */
export class WorkerRolloutClient implements RolloutClient {
  readonly workerBacked = true;
  readonly environmentId: number;
  observation: number[] = [];
  initialFrame!: ReplayFrame;
  officeLayoutSeed: number | null = null;
  private readonly generation: number;
  private readonly worker: Worker;
  private requestId = 0;
  private pendingStep: { requestId: number; resolve: (result: RolloutStepResult) => void; reject: (error: Error) => void } | null = null;
  private readyResolve!: () => void;
  private readyReject!: (error: Error) => void;
  private readonly readyPromise: Promise<void>;
  private ready = false;
  private closed = false;
  private failure: Error | null = null;

  constructor(command: RolloutWorkerInit) {
    this.environmentId = command.environmentId;
    this.generation = command.generation;
    this.worker = new RolloutWorker({
      name: `train-a-robot-rollout-${command.environmentId}`,
    });
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    this.worker.onmessage = (event: MessageEvent<RolloutWorkerEvent>) => this.handleEvent(event.data);
    this.worker.onerror = (event) => this.fail(new Error(event.message || "Rollout worker crashed"));
    this.worker.postMessage(command);
  }

  async waitUntilReady() {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error(`Rollout worker ${this.environmentId} did not become ready`)), ROLLOUT_READY_TIMEOUT_MS);
    });
    try {
      await Promise.race([this.readyPromise, timeout]);
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
  }

  step(action: number[]) {
    if (this.failure) return Promise.reject(this.failure);
    if (!this.ready || this.closed) return Promise.reject(new StaleCollectorError("Rollout worker is not active"));
    if (this.pendingStep) return Promise.reject(new Error(`Rollout worker ${this.environmentId} received overlapping steps`));
    const requestId = ++this.requestId;
    return new Promise<RolloutStepResult>((resolve, reject) => {
      this.pendingStep = { requestId, resolve, reject };
      this.worker.postMessage({ type: "step", generation: this.generation, requestId, action });
    });
  }

  terminate() {
    if (this.closed) return;
    this.closed = true;
    const stale = new StaleCollectorError("Rollout worker was replaced");
    if (!this.ready) this.readyReject(stale);
    this.pendingStep?.reject(stale);
    this.pendingStep = null;
    this.worker.terminate();
  }

  private handleEvent(event: RolloutWorkerEvent) {
    if (this.closed || event.generation !== this.generation || event.environmentId !== this.environmentId) return;
    if (event.type === "error") {
      this.fail(new Error(event.reason));
      return;
    }
    if (event.type === "ready") {
      this.observation = event.observation;
      this.initialFrame = event.frame;
      this.officeLayoutSeed = event.officeLayoutSeed;
      this.ready = true;
      this.readyResolve();
      return;
    }
    if (!this.pendingStep || event.requestId !== this.pendingStep.requestId) return;
    const pending = this.pendingStep;
    this.pendingStep = null;
    pending.resolve(event);
  }

  private fail(error: Error) {
    this.failure = error;
    if (!this.ready) this.readyReject(error);
    this.pendingStep?.reject(error);
    this.pendingStep = null;
  }
}
