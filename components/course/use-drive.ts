import { useCallback, useEffect, useRef, useState } from "react";
import type { LessonDefinition, LessonRunDefinition } from "../../lib/course/lesson";
import { lessonRunConfig } from "../../lib/course/lesson-runs";
import { createDriveKeys, createDriveSession, DRIVE_STEP_MS, IDLE_INPUT, isDriveKey, type DriveInput, type DriveSession, type DriveTicker } from "../../lib/course/drive";
import type { ReplayFrame } from "../../lib/types";

export type DriveState = {
  /** The clock starts with the first key or stick move, so the learner can read first. */
  readonly started: boolean;
  readonly ticker: DriveTicker;
  readonly steps: number;
  readonly done: boolean;
  readonly reason: DriveSession["reason"];
  readonly goal: { readonly distance: number; readonly bearing: number };
};

/** The two newest frames and when the newer one arrived, so the canvas can move smoothly between steps. */
export type DriveFrames = { previous: ReplayFrame; current: ReplayFrame; at: number };

export type DriveView = {
  readonly session: DriveSession | null;
  readonly frames: DriveFrames | null;
};

function snapshot(session: DriveSession, started: boolean): DriveState {
  return { started, ticker: session.ticker, steps: session.steps, done: session.done, reason: session.reason, goal: session.goal() };
}

const typingTarget = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * Lesson 1's drive on the main thread: one environment step per `DRIVE_STEP_MS` with the
 * held keys (arrows, WASD) or the touch stick. `attempt` restarts the try from its start.
 */
export function useDrive(lesson: LessonDefinition, run: LessonRunDefinition, active: boolean, attempt: number) {
  const viewRef = useRef<DriveView>({ session: null, frames: null });
  const keysRef = useRef(createDriveKeys());
  const stickRef = useRef<DriveInput>(IDLE_INPUT);
  const [state, setState] = useState<DriveState | null>(null);

  useEffect(() => {
    if (!active) return;
    const session = createDriveSession({
      scenario: lesson.scenario,
      robotId: lesson.robot,
      config: lessonRunConfig(lesson, run, lesson.control?.suggested ?? null),
      seed: lesson.seed,
    });
    const frame = session.frame();
    viewRef.current = { session, frames: { previous: frame, current: frame, at: performance.now() } };
    keysRef.current.clear();
    stickRef.current = IDLE_INPUT;
    // A new attempt starts from a fresh session; the state follows it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(snapshot(session, false));

    let started = false;
    const input = (): DriveInput => keysRef.current.take() ?? stickRef.current;
    const timer = window.setInterval(() => {
      const next = input();
      if (!started && next.forward === 0 && next.turn === 0) return;
      started = true;
      const previous = viewRef.current.frames?.current ?? session.frame();
      session.step(next);
      viewRef.current = { session, frames: { previous, current: session.frame(), at: performance.now() } };
      setState(snapshot(session, true));
      if (session.done) window.clearInterval(timer);
    }, DRIVE_STEP_MS);

    const down = (event: KeyboardEvent) => {
      // Once the try ended, the arrow keys scroll the page again.
      if (session.done || !isDriveKey(event.code) || typingTarget(event.target) || event.altKey || event.ctrlKey || event.metaKey) return;
      // Arrow keys would scroll the page while driving.
      event.preventDefault();
      keysRef.current.press(event.code);
    };
    const up = (event: KeyboardEvent) => {
      // macOS sends no keyup for keys released while Cmd is held: releasing Cmd releases them all.
      if (event.key === "Meta") keysRef.current.clear();
      keysRef.current.release(event.code);
    };
    const release = () => keysRef.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", release);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
      viewRef.current = { session: null, frames: null };
    };
  }, [active, attempt, lesson, run]);

  const setStick = useCallback((next: DriveInput) => {
    stickRef.current = next;
  }, []);

  return { state: active ? state : null, viewRef, setStick };
}
