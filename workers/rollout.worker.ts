import type { RolloutWorkerCommand, RolloutWorkerEvent } from "../lib/rollout-protocol";
import { RolloutSimulation } from "../lib/rollout-simulation";

const scope = self as unknown as {
  postMessage(message: RolloutWorkerEvent): void;
  onmessage: ((event: MessageEvent<RolloutWorkerCommand>) => void) | null;
};

let generation = -1;
let environmentId = -1;
let simulation: RolloutSimulation | null = null;

scope.onmessage = ({ data: command }) => {
  try {
    if (command.type === "init") {
      generation = command.generation;
      environmentId = command.environmentId;
      simulation = new RolloutSimulation(command);
      scope.postMessage({
        type: "ready",
        generation,
        environmentId,
        observation: simulation.observation,
        frame: simulation.frame(),
        officeLayoutSeed: simulation.officeLayoutSeed,
      });
      return;
    }
    if (!simulation || command.generation !== generation) return;
    scope.postMessage(simulation.step(command.action, command.requestId));
  } catch (error) {
    scope.postMessage({
      type: "error",
      generation,
      environmentId,
      reason: error instanceof Error ? error.message : "Rollout worker failed",
    });
  }
};

export {};
