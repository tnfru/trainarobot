import type { TestRow } from "./use-frozen-test";
import styles from "./course.module.css";

/** The test step: each robot's goals so far out of its tries, filled in as it drives. */
export function FrozenTestCard({ text, rows }: { text: string; rows: readonly TestRow[] }) {
  return (
    <>
      <p>{text}</p>
      {rows.map((row) => (
        <div key={row.id} className={styles.testResult} data-testid={`test-${row.id}`}>
          <span><strong>{row.label}</strong> · {row.goals} goals in {row.tries} / {row.total} tries</span>
          <progress max={row.total} value={row.tries} aria-label={`${row.label} test progress`} />
        </div>
      ))}
    </>
  );
}
