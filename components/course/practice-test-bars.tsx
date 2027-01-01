import { percent, successPoints } from "../../lib/course/lesson";
import { LESSON_SUCCESS_WINDOW } from "../../lib/course/run-tracker";
import styles from "./course.module.css";

export type PracticeTestRobot = { id: string; label: string; practice: number; test: number };

/**
 * Lesson 9's two bars per tested robot: practice is training success over its last 100 tries,
 * still exploring; test is the frozen test on `floors` new floors.
 */
export function PracticeTestBars({ robots, floors }: { robots: readonly PracticeTestRobot[]; floors: number }) {
  return (
    <figure className={styles.bars} aria-labelledby="practice-test-caption">
      <figcaption id="practice-test-caption" className={styles.chartCaption}>Practice vs test on {floors} new floors</figcaption>
      {robots.map((robot) => (
        <div key={robot.id} className={styles.barRobot} data-testid={`bars-${robot.id}`} data-practice={successPoints(robot.practice)} data-test={successPoints(robot.test)}>
          <strong>{robot.label}</strong>
          <Bar label="Practice" rate={robot.practice} />
          <Bar label="Test" rate={robot.test} test />
        </div>
      ))}
      <p className={styles.barNote}>Practice counts the last {LESSON_SUCCESS_WINDOW} training tries, while the robot still explores. The test drives without learning and without exploring.</p>
    </figure>
  );
}

function Bar({ label, rate, test = false }: { label: string; rate: number; test?: boolean }) {
  return (
    <div className={styles.bar}>
      <span>{label}</span>
      <span className={styles.barTrack}>
        <span className={test ? `${styles.barFill} ${styles.barTest}` : styles.barFill} style={{ width: `${successPoints(rate)}%` }} />
      </span>
      <span className={styles.barValue}>{percent(rate)}</span>
    </div>
  );
}
