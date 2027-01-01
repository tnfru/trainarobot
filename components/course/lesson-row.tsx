import type { ReactNode } from "react";
import type { LessonDefinition } from "../../lib/course/lesson";
import styles from "./course.module.css";

/** How a lesson link reads to a screen reader, on the path and in the rail. */
export const lessonLinkLabel = (lesson: LessonDefinition, done: boolean) => `Lesson ${lesson.number}: ${lesson.title}${done ? ", done" : ""}`;

/** A lesson's line on the path and in the rail: its number or check, its title and the lines under it. */
export function LessonRow({ lesson, done, detail, children }: { lesson: LessonDefinition; done: boolean; detail: string; children?: ReactNode }) {
  return (
    <>
      <span className={styles.check} aria-hidden="true">{done ? "✓" : lesson.number}</span>
      <span className={styles.lessonText}>
        <strong>{lesson.title}</strong>
        <small>{detail}</small>
        {children}
      </span>
    </>
  );
}
