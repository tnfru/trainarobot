"use client";

import { useEffect, useState } from "react";
import styles from "./success-cue.module.css";

/** A success worth a moment on the arena; a new `id` plays it again. */
export type Cue = { readonly id: string; readonly text: string };

/** How long a cue stays; reduced motion shows the same text without the animation. */
const CUE_MS = 900;

type CueState = { done: boolean; firstGoalShown: boolean; driveReachedGoal: boolean };

/** The cue the page shows now, newest success first: lesson done, the robot's first goal, the learner's own goal. */
export function successCue(lessonNumber: number, step: number, driveAttempt: number, { done, firstGoalShown, driveReachedGoal }: CueState): Cue | null {
  if (done) return { id: "done", text: `Lesson ${lessonNumber} done` };
  if (firstGoalShown) return { id: `first-goal-${step}`, text: "First goal!" };
  if (driveReachedGoal) return { id: `drive-goal-${driveAttempt}`, text: "You reached the goal!" };
  return null;
}

/**
 * A short cue over the arena that never takes input: clicks pass through it, and any key or
 * pointer press ends it early. Mount it with `key={cue.id}` so each success plays once.
 */
export function SuccessCue({ text }: { text: string }) {
  const [shown, setShown] = useState(true);

  useEffect(() => {
    const hide = () => setShown(false);
    // A held arrow key repeats while the drive ends at the goal; only a new press skips the cue.
    const press = (event: KeyboardEvent) => { if (!event.repeat) hide(); };
    const timer = window.setTimeout(hide, CUE_MS);
    // Capture, passive: the press still reaches its own target.
    window.addEventListener("pointerdown", hide, { capture: true, passive: true });
    window.addEventListener("keydown", press, { capture: true, passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", hide, { capture: true });
      window.removeEventListener("keydown", press, { capture: true });
    };
  }, []);

  if (!shown) return null;
  // Seen, not read out: the card says the same in its own status line (first goal, drive end) or takes the focus (done card).
  return <p className={styles.cue} aria-hidden="true" data-testid="success-cue">{text}</p>;
}
