import { useCallback, useEffect, useRef, useState } from "react";
import type { ArenaReplay } from "../arena-canvas";
import { loadBundledPolicy, type BundledPolicy } from "../../lib/course/checkpoints";
import { frozenTries } from "../../lib/course/frozen-test";
import { withTrail, type Trail } from "../../lib/course/trails";

type DemoTries = ReturnType<typeof frozenTries>;

const errorMessage = (reason: unknown) => reason instanceof Error ? reason.message : "The trained robot could not be loaded";

/**
 * A bundled policy (a course checkpoint, or a lesson run trained ahead of time) driving on its demo floor, try after try, evaluation only: no trainer
 * worker, no learning, no action noise. One try costs a few milliseconds of main-thread time
 * (measured in Node: 6 to 30 ms for 140 to 310 steps), less than starting a worker would.
 */
export function useCheckpointDemo(policy: BundledPolicy | null) {
  const triesRef = useRef<DemoTries | null>(null);
  const robotRef = useRef<Pick<ArenaReplay, "robotId" | "sensorRigId" | "arena"> | null>(null);
  const [replay, setReplay] = useState<ArenaReplay | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The paths of the tries already played; the one on screen joins them when the next starts.
  const [trails, setTrails] = useState<Trail[]>([]);
  const playingRef = useRef<Trail | null>(null);

  // Inference can throw (a non-finite action): the demo stops with a message instead of crashing the page.
  function playNext() {
    const tries = triesRef.current;
    const robot = robotRef.current;
    if (!tries || !robot) return;
    try {
      const played = tries.next();
      const finished = playingRef.current;
      if (finished) setTrails((all) => withTrail(all, finished));
      playingRef.current = { points: played.frames.map(({ x, y }) => ({ x, y })), success: played.success };
      setReplay({ ...robot, frames: played.frames });
    } catch (reason) {
      triesRef.current = null;
      setError(errorMessage(reason));
    }
  }

  useEffect(() => {
    if (!policy) return;
    const controller = new AbortController();
    loadBundledPolicy(policy, controller.signal).then((checkpoint) => {
      if (controller.signal.aborted) return;
      triesRef.current = frozenTries(checkpoint, policy.demoSeed);
      robotRef.current = { robotId: checkpoint.environment.robotId, sensorRigId: checkpoint.environment.sensorRigId, arena: checkpoint.environment.arena };
      playNext();
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      setError(errorMessage(reason));
    });
    return () => {
      controller.abort();
      triesRef.current = null;
      playingRef.current = null;
      setReplay(null);
      setError(null);
      setTrails([]);
    };
  }, [policy]);

  /** The next try on the same floor; the arena calls it when a try has played. */
  const next = useCallback(() => playNext(), []);

  return { replay, error, next, trails };
}
