import { PageLink } from "./page-link";
import { ThemeControl } from "../theme-control";
import styles from "./course.module.css";

/** The course pages' header. The lab stays one click away for people who know RL. */
export function CourseHeader() {
  return (
    <header className={`topbar ${styles.header}`}>
      <PageLink className="brand" href="/" aria-label="Train a Robot home">
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 32 32" focusable="false">
            <path className="brand-scan" d="M16 4.5 24 14H8Z" />
            <path className="brand-wheels" d="M7.5 15v7.5M24.5 15v7.5" />
            <circle className="brand-robot" cx="16" cy="18" r="7" />
            <circle className="brand-ring" cx="16" cy="18" r="3.5" />
            <circle className="brand-sensor" cx="16" cy="18" r="1.25" />
          </svg>
        </span>
        <span><strong>TRAIN A ROBOT</strong><small>Learn reinforcement learning</small></span>
      </PageLink>
      <div className="topbar-actions">
        <nav className={styles.headerLinks} aria-label="Course">
          <PageLink href="/learn/">Learn</PageLink>
          <PageLink href="/lab/" aria-label="I know RL: open the lab"><span className={styles.longLabel}>I know RL: open the lab</span><span className={styles.shortLabel}>Lab</span></PageLink>
        </nav>
        <ThemeControl />
      </div>
    </header>
  );
}
