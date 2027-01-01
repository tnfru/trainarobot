"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { LessonDefinition } from "../../lib/course/lesson";
import { COURSE_LESSONS } from "../../lib/course/registry";
import { railLineAt, railLineState, railSteps } from "../../lib/course/step-guide";
import { stageRail } from "../stage-layout";
import { LessonRow, lessonLinkLabel } from "./lesson-row";
import { PageLink } from "./page-link";
import { useCourseProgress } from "./use-course-progress";
import courseStyles from "./course.module.css";
import styles from "./course-rail.module.css";

type Props = {
  lesson: LessonDefinition;
  /** The screen on show, an index into `lesson.steps`; past the last one the lesson is done. */
  index: number;
  done: boolean;
};

/** Done lessons: the stored ones, and this one once its last screen is behind. */
function useDoneLessons(lesson: LessonDefinition, done: boolean) {
  const [progress] = useCourseProgress();
  const storedDone = (slug: string) => progress?.lessons[slug]?.status === "done";
  return {
    isDone: (slug: string) => storedDone(slug) || (done && slug === lesson.slug),
    /** Finished on this visit: its check and the line to the next lesson play once. */
    justDone: done && !storedDone(lesson.slug),
  };
}

/** Scrolls the rail just enough to show `element`; a phone's rail does not scroll. */
function reveal(rail: HTMLElement, element: HTMLElement | null) {
  if (!element || rail.scrollHeight <= rail.clientHeight) return;
  const top = element.getBoundingClientRect().top - rail.getBoundingClientRect().top + rail.scrollTop - 8;
  const bottom = top + element.offsetHeight + 16;
  if (top < rail.scrollTop) rail.scrollTop = top;
  else if (bottom > rail.scrollTop + rail.clientHeight) rail.scrollTop = Math.min(top, bottom - rail.clientHeight);
}

/**
 * The course beside the arena (issue #53): every lesson with its one plain line, this lesson
 * open with its steps, and the screen on show expanded in its step's line. `children` is that
 * screen. On a phone only this lesson's screen stays; `CourseStrip` above the arena holds the list.
 */
export function CourseRail({ lesson, index, done, compact, screen, skipped, children }: Props & { compact: "run" | "drive" | null; screen: string; skipped: ReadonlySet<number>; children: ReactNode }) {
  const steps = railSteps(lesson);
  const line = railLineAt(steps, index);
  const { isDone, justDone } = useDoneLessons(lesson, done);
  const position = COURSE_LESSONS.findIndex((entry) => entry.slug === lesson.slug);
  const railRef = useRef<HTMLElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  // The step on show, or the done card: each new screen mounts fresh, so it takes the focus its button had.
  const shownRef = useRef<HTMLElement | null>(null);
  const showScreen = (element: HTMLElement | null) => { shownRef.current = element; };
  const shownBefore = useRef<HTMLElement | null>(null);
  // The screen shown last; StrictMode runs the effect twice on one screen, which is no change.
  const screenBefore = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (railRef.current) reveal(railRef.current, headRef.current);
  }, []);
  useLayoutEffect(() => {
    const shown = shownRef.current;
    if (railRef.current) reveal(railRef.current, shown);
    // Lost: the focused button went with its screen, or the focus stayed on the step just left (a run has no button).
    const active = document.activeElement;
    const left = shownBefore.current;
    const lost = active === null || active === document.body || (left !== shown && left?.contains(active) === true);
    const key = `${index}-${screen}`;
    if (screenBefore.current !== null && screenBefore.current !== key && lost) shown?.focus({ preventScroll: true });
    shownBefore.current = shown;
    screenBefore.current = key;
  }, [index, screen]);

  return (
    <aside ref={railRef} className={`${stageRail} ${courseStyles.card} ${styles.rail}${compact ? ` ${courseStyles.cardRunning} ${styles.running}${compact === "run" ? ` ${styles.training}` : ""}` : ""}`} aria-labelledby="lesson-title" data-testid="course-rail">
      <p className={`${courseStyles.kicker} ${styles.railHead}`}>The course</p>
      <ol className={styles.lessons}>
        {COURSE_LESSONS.map((entry, at) => {
          const entryDone = isDone(entry.slug);
          const lineDone = entryDone ? ` ${styles.lineDone}${justDone && at === position ? ` ${styles.lineFilling}` : ""}` : "";
          if (entry.slug !== lesson.slug) {
            const unlocked = justDone && at === position + 1 ? ` ${styles.unlocked}` : "";
            return (
              <li key={entry.slug} className={`${styles.lesson}${entryDone ? ` ${courseStyles.lessonDone}` : ""}${lineDone}${unlocked}`} data-testid="rail-lesson">
                <PageLink href={`/learn/${entry.slug}/`} aria-label={lessonLinkLabel(entry, entryDone)}>
                  <LessonRow lesson={entry} done={entryDone} detail={entry.concept} />
                </PageLink>
              </li>
            );
          }
          return (
            <li key={entry.slug} className={`${styles.lesson} ${styles.current}${entryDone ? ` ${courseStyles.lessonDone}` : ""}${lineDone}`} aria-current="page" data-testid="rail-lesson">
              <div ref={headRef} className={styles.currentHead}>
                <span className={`${courseStyles.check}${justDone ? ` ${styles.checkPop}` : ""}`} aria-hidden="true">{entryDone ? "✓" : entry.number}</span>
                <div>
                  <p className={courseStyles.kicker}>Lesson {entry.number} · {entry.concept}</p>
                  <h1 id="lesson-title">{entry.title}</h1>
                </div>
              </div>
              <ol className={styles.steps} aria-label="Steps">
                {steps.map((step, at) => {
                  if (at !== line) {
                    const state = railLineState(step, at, line, skipped);
                    return <li key={step.index} className={state === "done" ? styles.stepDone : styles.stepAhead} data-state={state}>{step.label}{state !== "ahead" && <span className="sr-only">, {state}</span>}</li>;
                  }
                  return (
                    <li key={step.index} ref={showScreen} tabIndex={-1} className={styles.stepCurrent} aria-current="step" data-testid="rail-step-current">
                      <span className={styles.stepLabel}>{step.label}</span>
                      {step.why && <p className={styles.why} data-testid="step-why">{step.why}</p>}
                      <div key={`${index}-${screen}`} className={styles.body}>{children}</div>
                    </li>
                  );
                })}
              </ol>
              {done && <div ref={showScreen} tabIndex={-1} className={styles.body}>{children}</div>}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

/** The phone's course: a strip above the arena with where the learner is, opening the lesson list. */
export function CourseStrip({ lesson, index, done }: Props) {
  const [open, setOpen] = useState(false);
  const { isDone } = useDoneLessons(lesson, done);
  const steps = railSteps(lesson);
  const line = railLineAt(steps, index);
  return (
    <nav className={styles.strip} aria-label="Course progress" data-testid="course-strip">
      <button type="button" className={styles.stripButton} aria-expanded={open} aria-controls="course-strip-list" onClick={() => setOpen((shown) => !shown)}>
        <span>Lesson {lesson.number} of {COURSE_LESSONS.length}</span>
        <span className={styles.stripStep}>{done ? "Done" : `${steps[line]?.label} · ${line + 1}/${steps.length}`}</span>
      </button>
      <ol className={styles.stripTrack} aria-hidden="true">
        {COURSE_LESSONS.map((entry) => <li key={entry.slug} className={isDone(entry.slug) ? styles.trackDone : entry.slug === lesson.slug ? styles.trackCurrent : undefined} />)}
      </ol>
      <ol id="course-strip-list" className={styles.stripList} hidden={!open}>
        {COURSE_LESSONS.map((entry) => {
          const entryDone = isDone(entry.slug);
          return (
            <li key={entry.slug} className={entryDone ? courseStyles.lessonDone : undefined} data-testid="strip-lesson">
              <PageLink href={`/learn/${entry.slug}/`} aria-label={lessonLinkLabel(entry, entryDone)} aria-current={entry.slug === lesson.slug ? "page" : undefined}>
                <LessonRow lesson={entry} done={entryDone} detail={entry.concept} />
              </PageLink>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
