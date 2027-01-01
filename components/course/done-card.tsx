import type { LessonDefinition } from "../../lib/course/lesson";
import { shareTextAndUrl } from "../share-link";
import { PageLink } from "./page-link";
import { useCallback } from "react";
import styles from "./course.module.css";

/** `next` is the lesson after this one on the path, null after the last. */
type Props = { title: string; text: string; shareText: string; slug: string; next: LessonDefinition | null };

/** The lesson-complete card: the takeaway, a share of text plus the lesson URL, and the next lesson one press away. */
export function DoneCard({ title, text, shareText, slug, next }: Props) {
  const share = useCallback(async () => {
    await shareTextAndUrl(shareText, new URL(`/learn/${slug}/`, window.location.origin).toString());
  }, [shareText, slug]);

  return (
    <section className={styles.done} aria-labelledby="lesson-done-title">
      <p className={styles.kicker}>Lesson complete</p>
      <h2 id="lesson-done-title">{title}</h2>
      <p>{text}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={share}>Share</button>
        {next
          ? <PageLink className={styles.primary} href={`/learn/${next.slug}/`}>Start Lesson {next.number}</PageLink>
          : <PageLink className={styles.primary} href="/learn/">Back to the path</PageLink>}
      </div>
    </section>
  );
}
