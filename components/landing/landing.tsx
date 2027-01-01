"use client";

import { useEffect, useState } from "react";
import { DEFAULT_ARENA } from "../../lib/arena";
import { nextPathAction, type PathAction } from "../../lib/course/next-lesson";
import { COURSE_LESSONS } from "../../lib/course/registry";
import { CourseFooter } from "../course/course-footer";
import { CourseHeader } from "../course/course-header";
import { courseProgress } from "../course/course-progress";
import { CodeLink } from "../legal-links";
import { useDemoFloor } from "../course/demo-floor";
import { PageLink } from "../course/page-link";
import { ArenaStage, StageLayout } from "../stage-layout";
import styles from "./landing.module.css";

/** The front door: a trained robot drives from first paint, one click starts the path. */
export function Landing() {
  const demo = useDemoFloor();
  const [action, setAction] = useState<PathAction>(() => nextPathAction(COURSE_LESSONS, null));

  useEffect(() => {
    // Stored progress is read after hydration so server and first client markup match; reading never writes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAction(nextPathAction(COURSE_LESSONS, courseProgress.read()));
  }, []);

  return (
    <main className={styles.page}>
      <CourseHeader />
      <StageLayout rail="left" className={styles.hero} aria-labelledby="landing-title">
        <ArenaStage arena={DEFAULT_ARENA} className={styles.arena} floor={demo.floor} />
        <div className={styles.copy}>
          <p className={styles.kicker}>Reinforcement learning in your browser</p>
          <h1 id="landing-title">Build. Tune. Train. Watch it learn.</h1>
          <p className={styles.lead}>This robot learned to reach the goal by trial and error. Teach your own, one idea per lesson.</p>
          <div className={styles.actions}>
            <PageLink className={styles.primary} href={action.href} data-testid="landing-primary">{action.label}</PageLink>
            <PageLink className={styles.secondary} href="/lab/" data-testid="landing-lab">I know RL: open the lab</PageLink>
          </div>
          <p className={styles.caption} data-testid="demo-caption">
            {demo.error ?? "This robot was trained for you. It is not learning right now."}
          </p>
          <p className={styles.openSource}>Open source. <CodeLink>See the code on GitHub</CodeLink></p>
        </div>
      </StageLayout>
      <CourseFooter />
    </main>
  );
}
