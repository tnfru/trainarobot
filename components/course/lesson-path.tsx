"use client";

import { useEffect, useState } from "react";
import { DEFAULT_ARENA } from "../../lib/arena";
import { lessonProgressSummary } from "../../lib/course/lesson-summary";
import type { CourseProgress } from "../../lib/course/progress";
import { COURSE_LESSONS } from "../../lib/course/registry";
import { ChallengeMedals } from "./challenge-medals";
import { CourseFooter } from "./course-footer";
import { CourseHeader } from "./course-header";
import { courseProgress } from "./course-progress";
import { LessonRow, lessonLinkLabel } from "./lesson-row";
import { PageLink } from "./page-link";
import { ArenaStage, StageLayout, stageRail } from "../stage-layout";
import { useDemoFloor } from "./demo-floor";
import styles from "./course.module.css";

/** The path: registered lessons in order with checkmark, title, concept and minutes. Reads, never writes. */
export function LessonPath() {
  const [progress, setProgress] = useState<CourseProgress | null>(null);
  const demo = useDemoFloor();

  useEffect(() => {
    // Stored progress is read after hydration so server and first client markup match.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setProgress(courseProgress.read());
  }, []);

  return (
    <main className={styles.page}>
      <CourseHeader />
      <StageLayout rail className={styles.pathStage}>
        <ArenaStage arena={DEFAULT_ARENA} floor={demo.floor} />
        <section className={`${stageRail} ${styles.path}`} aria-labelledby="path-title">
          <div className={styles.pathHead}>
            <p className={styles.kicker}>The learning path</p>
            <h1 id="path-title">Teach a robot to drive, one idea at a time</h1>
            <p className={styles.pathIntro}>Each lesson is one idea. You watch the robot train, see why it learns what it does, then check what you learned.</p>
          </div>
          <ol className={styles.lessons}>
            {COURSE_LESSONS.map((lesson) => {
              const done = progress?.lessons[lesson.slug]?.status === "done";
              const summary = lessonProgressSummary(lesson, progress?.lessons[lesson.slug]);
              return (
                <li key={lesson.slug} className={done ? `${styles.lessonItem} ${styles.lessonDone}` : styles.lessonItem}>
                  <PageLink href={`/learn/${lesson.slug}/`} aria-label={lessonLinkLabel(lesson, done)}>
                    <LessonRow lesson={lesson} done={done} detail={`${lesson.concept} · ${lesson.minutes} min`}>
                      {summary && <small className={styles.lessonSummary} data-testid={`summary-${lesson.slug}`}>{summary}</small>}
                    </LessonRow>
                  </PageLink>
                </li>
              );
            })}
          </ol>
          <ChallengeMedals progress={progress} />
        </section>
      </StageLayout>
      <CourseFooter />
    </main>
  );
}
