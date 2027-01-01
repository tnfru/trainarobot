import { useCallback, useEffect, useRef, useState } from "react";
import type { LeaderboardEntry, LeaderboardEvaluationResult, LeaderboardPolicyArtifact } from "../lib/leaderboard";
import type { LeaderboardTestEvent } from "../workers/leaderboard-test.worker";
import LeaderboardTestWorker from "../workers/leaderboard-test.worker?worker";
import type { LessonId } from "../lib/types";
import { localLeaderboard } from "./local-leaderboard-store";

export type LeaderboardTestState =
  | { phase: "idle" }
  | { phase: "running"; episodes: number }
  | { phase: "done"; level: LessonId; result: LeaderboardEvaluationResult; saved: boolean }
  | { phase: "failed" };

/**
 * Freezes the current policy, drives the 250-episode test in its own worker and stores the
 * result under the profile the policy was frozen with, so training and a level switch may go on.
 * `runs` are all stored runs, read after hydration so server and first client markup match.
 */
export function useLeaderboardTest(requestPolicySnapshot: () => Promise<LeaderboardPolicyArtifact>) {
  const [state, setState] = useState<LeaderboardTestState>({ phase: "idle" });
  const [runs, setRuns] = useState<readonly LeaderboardEntry[]>([]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setRuns(localLeaderboard.read()); }, []);
  const workerRef = useRef<Worker | null>(null);
  /** Only the newest test may change the state. */
  const runRef = useRef(0);

  const cancel = useCallback(() => {
    runRef.current += 1;
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  const stop = useCallback(() => {
    cancel();
    setState({ phase: "idle" });
  }, [cancel]);

  const start = useCallback(async () => {
    cancel();
    const run = runRef.current;
    setState({ phase: "running", episodes: 0 });
    const finish = (next: LeaderboardTestState) => {
      if (run !== runRef.current) return;
      cancel();
      setState(next);
    };
    try {
      const artifact = await requestPolicySnapshot();
      if (run !== runRef.current) return;
      const worker = new LeaderboardTestWorker();
      workerRef.current = worker;
      worker.onmessage = ({ data }: MessageEvent<LeaderboardTestEvent>) => {
        if (run !== runRef.current) return;
        if (data.type === "progress") setState({ phase: "running", episodes: data.episodes });
        else if (data.type === "result") {
          finish({ phase: "done", level: artifact.environment.level, result: data.result, ...localLeaderboard.add(artifact, data.result) });
          setRuns(localLeaderboard.read());
        }
        else finish({ phase: "failed" });
      };
      worker.onerror = () => finish({ phase: "failed" });
      worker.postMessage(artifact);
    } catch {
      finish({ phase: "failed" });
    }
  }, [cancel, requestPolicySnapshot]);

  return { runs, state, start, stop };
}

export type LeaderboardTest = ReturnType<typeof useLeaderboardTest>;
