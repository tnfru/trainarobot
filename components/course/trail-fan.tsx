import type { ArenaDimensions } from "../../lib/types";
import type { Trail } from "../../lib/course/trails";

type Props = { arena: ArenaDimensions; trails: readonly Trail[] };

/**
 * The paths of the last tries drawn faintly over the arena, newest strongest. It lives
 * inside `ArenaViewport`, which fits the floor at one pixels-per-metre scale, so a viewBox
 * in metres lines up with the canvas. It only redraws when a try ends, never per step.
 */
export function TrailFan({ arena, trails }: Props) {
  return (
    <svg
      className="trail-fan"
      viewBox={`0 0 ${arena.widthMeters} ${arena.heightMeters}`}
      preserveAspectRatio="none"
      aria-label={`Paths of the last ${trails.length} tries`}
      role="img"
      data-testid="trail-fan"
      data-trails={trails.length}
      style={{ position: "absolute", inset: 0, zIndex: 2, width: "100%", height: "100%", pointerEvents: "none" }}
    >
      {trails.map((trail, index) => (
        <polyline
          key={index}
          points={trail.points.map(({ x, y }) => `${x.toFixed(3)},${y.toFixed(3)}`).join(" ")}
          fill="none"
          stroke={trail.success ? "var(--success)" : "var(--vermillion, #e84a2a)"}
          strokeOpacity={0.2 + 0.5 * ((index + 1) / trails.length)}
          strokeWidth={0.025}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
