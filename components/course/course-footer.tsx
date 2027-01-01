import { CodeLink, LegalLinks, SIMULATION_NOTICE } from "../legal-links";
import styles from "./course.module.css";

/** Imprint and privacy notice stay one click away on the landing and every course page (§ 5 DDG). */
export function CourseFooter() {
  return (
    <footer className={styles.footer}>
      <nav aria-label="Legal information and code"><CodeLink /><LegalLinks /></nav>
      <p>{SIMULATION_NOTICE}</p>
    </footer>
  );
}
