import styles from "./first-visit-guide.module.css";

export function FirstVisitGuide() {
  return (
    <section
      className={styles.guide}
      aria-labelledby="first-visit-title"
      data-first-visit-guide
    >
      <h2 id="first-visit-title">Reach the goal. Avoid obstacles.</h2>
      <div className={styles.explanation} id="first-visit-explanation">
        <p>The robot learns by trial and error. Press <strong>Start Training</strong> and watch it improve.</p>
      </div>
    </section>
  );
}
