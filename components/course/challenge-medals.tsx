import { medalChallenge } from "../../lib/course/medals";
import type { CourseProgress } from "../../lib/course/progress";
import { levels } from "../challenge-levels";
import { MedalBadge } from "../medal-badge";
import { PageLink } from "./page-link";
import styles from "./course.module.css";

const WITH_MEDAL = levels.flatMap((level) => {
  const challenge = medalChallenge(level.id);
  return challenge ? [{ level, challenge }] : [];
});
const WITHOUT_MEDAL = levels.filter((level) => medalChallenge(level.id) === null);

/** The path's second part (vision §4): the challenges with the medals won in the lab or in Lesson 10, and the names of the others; the lab says why each has none. */
export function ChallengeMedals({ progress }: { progress: CourseProgress | null }) {
  return (
    <section className={styles.challenges} aria-labelledby="challenges-title">
      <h2 id="challenges-title">Challenges</h2>
      <p className={styles.pathIntro}>Win bronze, silver or gold in the lab: train within the step budget, then pass the medal test.</p>
      <ul className={styles.challengeList}>
        {WITH_MEDAL.map(({ level, challenge }) => {
          const medal = progress?.medals[challenge.id];
          return (
            <li key={level.id} data-testid={`challenge-${level.id}`}>
              <span className={styles.lessonText}>
                <strong>{level.name}</strong>
                <small>{`${challenge.sampleBudget.toLocaleString("en-US")} steps · gold from ${challenge.thresholds.gold} %`}</small>
              </span>
              {medal ? <MedalBadge medal={medal} /> : <small className={styles.noMedal}>Not won yet</small>}
            </li>
          );
        })}
      </ul>
      <p className={styles.pathIntro} data-testid="challenges-without-medal">No medals yet for {WITHOUT_MEDAL.map((level) => level.name).join(", ")}.</p>
      <PageLink className={styles.secondary} href="/lab/">Open the lab</PageLink>
    </section>
  );
}
