import type { Medal } from "../lib/course/progress";
import { MedalBadge } from "./medal-badge";

/** A challenge card's medal and the visitor's best tested success rate under the lab's current conditions. */
export function ChallengeCardStatus({ medal, best }: { medal: Medal | undefined; best: number | undefined }) {
  if (!medal && best === undefined) return null;
  return (
    <span className="challenge-card-status">
      <MedalBadge medal={medal} />
      {best !== undefined && <small data-testid="challenge-best">My best: {Math.round(best * 100)} %</small>}
    </span>
  );
}
