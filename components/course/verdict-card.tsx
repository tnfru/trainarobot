import type { LessonVerdict } from "../../lib/course/lesson";

/** `pick` is what the learner predicted or planned (`verdictPick`), null when the verdict answers no prediction. */
type Props = { verdict: LessonVerdict; pick: { readonly lead: string; readonly label: string } | null };

/**
 * A verdict: the learner's pick and what really happened (#60). A guess is never graded right or
 * wrong on screen (#61).
 */
export function VerdictCard({ verdict, pick }: Props) {
  return (
    <>
      {pick !== null && <p data-testid="verdict-echo">{pick.lead}: <strong>{pick.label}</strong></p>}
      <p>{pick !== null && "What happened: "}<span data-testid="verdict-text">{verdict.text}</span></p>
    </>
  );
}
