import { useEffect, useMemo, useState } from "react";
import { arenaDimensionsEqual, DEFAULT_ARENA } from "../lib/arena";
import { CHECKPOINT_ROBOT, CHECKPOINT_SENSOR_RIG } from "../lib/course/checkpoints";
import { percent } from "../lib/course/lesson";
import { gradeMedal, MEDAL_TEST_SEEDS, MEDAL_TEST_TRIES, medalChallenge, NO_MEDAL, withinMedalBudget, type MedalChallenge } from "../lib/course/medals";
import type { LeaderboardPolicyArtifact } from "../lib/leaderboard";
import { obstacleLayoutModeForLesson } from "../lib/obstacle-layout";
import type { ScenarioId } from "../lib/types";
import type { CourseProgress } from "../lib/course/progress";
import { courseProgress } from "./course/course-progress";
import { useFrozenTest } from "./course/use-frozen-test";
import { MedalBadge } from "./medal-badge";
import type { TrainerSession } from "./use-trainer-session";

type Props = {
  session: Pick<TrainerSession, "scenario" | "robotId" | "sensorRigId" | "stats" | "ready" | "requestPolicySnapshot">;
  /** The stored progress the lab shows (null before hydration), and its update after a medal. */
  progress: CourseProgress | null;
  onProgress: (progress: CourseProgress) => void;
  /** Opens the best-runs dialog, the next step after a medal. */
  onOpenLeaderboard: () => void;
  /** Whether a test is running: the workspace locks the floor meanwhile. */
  onTestingChange: (testing: boolean) => void;
};

const TEST_TRIES = MEDAL_TEST_SEEDS.length * MEDAL_TEST_TRIES;

/** The medal test drives the challenge's own floor, whatever layout pool the robot trained on. */
function onChallengeFloor(challenge: MedalChallenge, artifact: LeaderboardPolicyArtifact): LeaderboardPolicyArtifact {
  return { ...artifact, environment: { ...artifact.environment, obstacleLayoutMode: obstacleLayoutModeForLesson(challenge.level, "fixed") } };
}

/** Why a session cannot take the medal test, or null when it can once paused. */
function setupProblem(scenario: ScenarioId, session: Props["session"]) {
  if (typeof scenario === "number" && NO_MEDAL[scenario]) return NO_MEDAL[scenario];
  if (session.robotId !== CHECKPOINT_ROBOT || session.sensorRigId !== CHECKPOINT_SENSOR_RIG || !arenaDimensionsEqual(session.stats.arena, DEFAULT_ARENA)) {
    return "Medals are measured for the TurtleBot3 with its stock lidar on the standard floor.";
  }
  return null;
}

/**
 * The lab's medal test (vision §4): a policy trained within the challenge's step budget drives
 * the frozen test; the medal is stored in the course progress, never sent anywhere.
 */
export function MedalTestPanel({ session, progress, onProgress, onOpenLeaderboard, onTestingChange }: Props) {
  const { scenario, stats, ready, requestPolicySnapshot } = session;
  const challenge = medalChallenge(typeof scenario === "number" ? scenario : null);
  const plan = useMemo(() => ({ seeds: MEDAL_TEST_SEEDS, tries: MEDAL_TEST_TRIES }), []);
  // The policy a test drove: its result and the best-runs button show only while that policy is on screen.
  // It is graded against the challenge it started on, whatever is on screen when it finishes.
  const [tested, setTested] = useState<{ challenge: MedalChallenge; scenario: ScenarioId; policyVersion: number; samples: number } | null>(null);
  const test = useFrozenTest(plan, (rates) => {
    if (!tested || rates.a === undefined) return;
    onProgress(courseProgress.awardMedal(tested.challenge.id, gradeMedal(tested.challenge, rates.a)));
  });
  useEffect(() => { onTestingChange(test.running); }, [onTestingChange, test.running]);
  if (scenario === "custom") return null;
  const problem = setupProblem(scenario, session);
  if (!challenge || problem) return <div className="medal-test" data-testid="medal-test"><p className="control-hint">{problem}</p></div>;

  const current = tested?.scenario === scenario && tested.policyVersion === stats.policyVersion && tested.samples === stats.samples;
  const row = current ? test.rows[0] : undefined;
  const finished = row !== undefined && row.tries === row.total && !test.running;
  const result = finished ? row.goals / row.total : null;
  const earned = result === null ? null : gradeMedal(challenge, result);
  const within = withinMedalBudget(challenge, stats.samples);
  const canTest = ready && within && stats.phase === "paused" && !test.running;
  const start = () => {
    setTested({ challenge, scenario, policyVersion: stats.policyVersion, samples: stats.samples });
    test.start([{ id: "a", label: "Your robot", artifact: async () => onChallengeFloor(challenge, await requestPolicySnapshot()) }]);
  };
  const { bronze, silver, gold } = challenge.thresholds;

  return (
    <section className="medal-test" aria-labelledby="medal-test-title" data-testid="medal-test">
      <div className="medal-test-heading">
        <h3 id="medal-test-title" className="control-label">MEDAL TEST · {challenge.name.toUpperCase()}</h3>
        <MedalBadge medal={progress?.medals[challenge.id]} />
      </div>
      <p className="control-hint">Train a fresh robot for at most {challenge.sampleBudget.toLocaleString("en-US")} steps, pause, then test it on {TEST_TRIES} new starts without learning. Bronze from {bronze} %, silver from {silver} %, gold from {gold} %.</p>
      <progress max={challenge.sampleBudget} value={Math.min(stats.samples, challenge.sampleBudget)} aria-label="Steps within the medal budget" />
      <p className="medal-test-steps" data-testid="medal-test-steps">
        {stats.samples.toLocaleString("en-US")} / {challenge.sampleBudget.toLocaleString("en-US")} steps
        {stats.samples > challenge.sampleBudget && " · past the budget: reset the policy to try for a medal"}
      </p>
      {row && <p role="status" data-testid="medal-test-result">{test.running ? `Testing… ${row.goals} goals in ${row.tries} / ${row.total} tries` : result !== null && `${percent(result)} in the test: ${earned ? `${earned} medal` : "no medal"}.`}</p>}
      {current && test.error && <p role="alert">{test.error}</p>}
      <div className="medal-test-actions">
        <button type="button" className="medal-test-start" disabled={!canTest} onClick={start}>{test.running ? "TESTING…" : "TAKE THE MEDAL TEST"}</button>
        {earned && <button type="button" className="medal-test-best-runs" onClick={onOpenLeaderboard}>TEST FOR MY BEST RUNS</button>}
      </div>
    </section>
  );
}
