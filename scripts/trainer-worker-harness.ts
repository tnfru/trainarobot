// Runs the real trainer worker inside Node: Vite loads it, this file plays the page.
import type { TrainerCommand, TrainerEvent, TrainerStats, TrainingConfig } from "../lib/types.ts";

const POLL_MS = 5;
const ATTEMPTS = 400;

// `Omit` on a union keeps only the common fields, so it has to be applied to each member.
type WithoutRequestId<Command> = Command extends { requestId: number } ? Omit<Command, "requestId"> : never;

export async function startTrainerWorker() {
  const events: TrainerEvent[] = [];
  const workerScope = {
    onmessage: null as ((event: MessageEvent<TrainerCommand>) => void) | null,
    postMessage: (event: TrainerEvent) => { events.push(event); },
  };
  const previousSelf = Object.getOwnPropertyDescriptor(globalThis, "self");
  Object.defineProperty(globalThis, "self", { configurable: true, value: workerScope });
  const { createServer } = await import("vite");
  const vite = await createServer({
    root: process.cwd(),
    configFile: false,
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  let lastRequestId = 0;

  const send = (command: TrainerCommand) => {
    if (!workerScope.onmessage) throw new Error("The trainer worker did not install a command handler");
    workerScope.onmessage({ data: command } as MessageEvent<TrainerCommand>);
  };
  const waitFor = async <Event extends TrainerEvent>(label: string, afterEvent: number, matches: (event: TrainerEvent) => event is Event) => {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const event = events.slice(afterEvent).find(matches);
      if (event) return event;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new Error(`The trainer worker did not answer: ${label}`);
  };
  /** Sends a command under the next request id and returns the worker's answer to it. */
  const request = async (command: WithoutRequestId<TrainerCommand>) => {
    const requestId = lastRequestId += 1;
    const afterEvent = events.length;
    send({ ...command, requestId });
    return waitFor(command.type, afterEvent, (event): event is TrainerEvent & { requestId: number } => "requestId" in event && event.requestId === requestId);
  };

  return {
    events,
    send,
    request,
    resume: (config: TrainingConfig, stats: TrainerStats) => request({
      type: "resume",
      expectedSessionId: stats.sessionId,
      expectedConfigVersion: stats.configVersion,
      config,
    }),
    pause: () => request({ type: "pause" }),
    nextEpisode: (sessionId: number, afterEvent = events.length) => waitFor(
      `an episode of session ${sessionId}`,
      afterEvent,
      (event): event is Extract<TrainerEvent, { type: "episode" }> => event.type === "episode" && event.replay.sessionId === sessionId,
    ),
    /** Loads the worker and returns its first event. */
    load: async () => {
      await vite.ssrLoadModule(`/workers/trainer.worker.ts?smoke=${Date.now()}`);
      return waitFor("ready", 0, (event): event is Extract<TrainerEvent, { type: "ready" }> => event.type === "ready");
    },
    close: async () => {
      await vite.close();
      if (previousSelf) Object.defineProperty(globalThis, "self", previousSelf);
      else Reflect.deleteProperty(globalThis, "self");
    },
  };
}
