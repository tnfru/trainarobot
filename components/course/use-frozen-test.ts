import { useCallback, useEffect, useRef, useState } from "react";
import { frozenTestArtifact, frozenTries } from "../../lib/course/frozen-test";
import type { LessonDefinition, LessonRunId } from "../../lib/course/lesson";
import type { LeaderboardPolicyArtifact } from "../../lib/leaderboard";

/** One robot in the test: a run of this lesson visit, its policy loaded on demand. */
export type TestedRobot = { id: LessonRunId; label: string; artifact: () => Promise<LeaderboardPolicyArtifact> };

export type TestRow = { id: LessonRunId; label: string; goals: number; tries: number; total: number };

const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/**
 * The lesson's frozen test in the page, one try per task so the page stays responsive (a try
 * costs a few milliseconds, see `useCheckpointDemo`). It runs the same tries as
 * `runFrozenTest`, so the result equals the benchmark's on the same policy.
 */
export function useFrozenTest(plan: LessonDefinition["frozenTest"], onComplete: (rates: Partial<Record<LessonRunId, number>>) => void) {
  const [rows, setRows] = useState<TestRow[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runRef = useRef(0);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => { onCompleteRef.current = onComplete; });
  useEffect(() => () => { runRef.current += 1; }, []);

  const start = useCallback((robots: readonly TestedRobot[]) => {
    if (!plan) return;
    const run = ++runRef.current;
    const total = plan.seeds.length * plan.tries;
    const current: TestRow[] = robots.map(({ id, label }) => ({ id, label, goals: 0, tries: 0, total }));
    setRows(current.map((row) => ({ ...row })));
    setError(null);
    setRunning(true);
    (async () => {
      for (const [index, robot] of robots.entries()) {
        const artifact = frozenTestArtifact(plan, await robot.artifact());
        for (const seed of plan.seeds) {
          const tries = frozenTries(artifact, seed);
          for (let attempt = 0; attempt < plan.tries; attempt += 1) {
            await nextTask();
            if (run !== runRef.current) return;
            const { success } = tries.next();
            current[index] = { ...current[index], goals: current[index].goals + (success ? 1 : 0), tries: current[index].tries + 1 };
            setRows(current.map((row) => ({ ...row })));
          }
        }
      }
      setRunning(false);
      onCompleteRef.current(Object.fromEntries(current.map(({ id, goals, total: tries }) => [id, goals / tries])));
    })().catch((reason: unknown) => {
      if (run !== runRef.current) return;
      setRunning(false);
      setError(reason instanceof Error ? reason.message : "The test could not run");
    });
  }, [plan]);

  return { rows, running, error, start };
}
