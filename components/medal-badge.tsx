import type { Medal } from "../lib/course/progress";

const LABELS: Record<Medal, string> = { bronze: "Bronze", silver: "Silver", gold: "Gold" };

/** A challenge medal; `null` shows nothing. Styled in app/globals.css so the lab and the path share it. */
export function MedalBadge({ medal }: { medal: Medal | null | undefined }) {
  if (!medal) return null;
  return <span className="medal-badge" data-medal={medal} data-testid="medal-badge">{LABELS[medal]}</span>;
}
