"use client";

import type { DriveInput } from "../../lib/course/drive";
import { REPLAY_REASON_COPY } from "../../lib/replay-status";
import { TouchStick } from "./touch-stick";
import type { DriveState } from "./use-drive";
import styles from "./course.module.css";

const TERMS = [
  { key: "progress", label: "Getting closer" },
  { key: "time", label: "Time" },
  { key: "crash", label: "Crash" },
  { key: "goal", label: "Goal" },
] as const;

function points(value: number) {
  const rounded = Math.round(value * 10) / 10;
  if (rounded === 0) return "0.0";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toFixed(1)}`;
}

function goalHint({ distance, bearing }: DriveState["goal"]) {
  const degrees = Math.round((bearing * 180) / Math.PI);
  const side = Math.abs(degrees) <= 5 ? "ahead" : `${Math.abs(degrees)}° to the robot's ${degrees > 0 ? "right" : "left"}`;
  return `Goal: ${distance.toFixed(1)} m, ${side}`;
}

type Props = { after: string; state: DriveState | null; onStick: (input: DriveInput) => void };

/** The drive's card: how to steer, the reward ticker split into its terms, and the ending. */
export function DriveCard({ after, state, onStick }: Props) {
  const ticker = state?.ticker;
  return (
    <>
      {!state?.done && <p className={styles.driveHow}><span className={styles.withKeys}>Arrow keys or WASD, or drag the stick. Follow the big arrow to the goal.</span><span className={styles.withTouch}>Push the stick up to drive, sideways to turn. Follow the big arrow to the goal.</span></p>}
      <div className={styles.ticker} data-testid="reward-ticker" data-total={ticker?.total ?? 0}>
        <p className={styles.tickerTotal}><span>Reward</span> <strong>{points(ticker?.total ?? 0)}</strong></p>
        <dl className={styles.tickerTerms}>
          {TERMS.map(({ key, label }) => (
            <div key={key} data-term={key}><dt>{label}</dt><dd>{points(ticker?.[key] ?? 0)}</dd></div>
          ))}
        </dl>
      </div>
      {state && (
        <p className={styles.driveHint} data-testid="drive-goal" data-bearing={state.goal.bearing.toFixed(3)} data-steps={state.steps} data-done={state.done}>
          {goalHint(state.goal)}
        </p>
      )}
      {state?.done && state.reason && (
        <>
          <p className={state.reason === "goal" ? styles.right : styles.wrong} data-testid="drive-ending" aria-live="polite">{REPLAY_REASON_COPY[state.reason].drive}</p>
          <p>{after}</p>
        </>
      )}
      {state && !state.done && <TouchStick onChange={onStick} />}
    </>
  );
}
