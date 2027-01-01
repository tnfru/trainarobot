import type { PointerEvent } from "react";
import { valueLevel, VALUE_SCALE, valueText, type ValueMap, type ValueMapCells } from "../../lib/course/value-map";
import type { ArenaDimensions } from "../../lib/types";

type Props = {
  arena: ArenaDimensions;
  grid: ValueMapCells;
  map: ValueMap;
  /** Faded under the routes. */
  dimmed: boolean;
  /** Tap-to-read: the index of the tapped cell, or nothing while the map is not tappable. */
  onTap?: (cell: number) => void;
  selected: number | null;
};

// Viridis, dark to bright: it stays ordered in greyscale and for the common colour-vision deficiencies.
const STOPS = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]] as const;

function colour(level: number) {
  const position = level * (STOPS.length - 1);
  const index = Math.min(STOPS.length - 2, Math.floor(position));
  const t = position - index;
  const [r, g, b] = STOPS[index].map((channel, part) => Math.round(channel + (STOPS[index + 1][part] - channel) * t));
  return `rgb(${r} ${g} ${b})`;
}

/**
 * Lesson 6's value map over the arena: one cell per 25 cm, coloured on one fixed scale from 0
 * to `VALUE_SCALE`. Like `TrailFan` it lives inside `ArenaViewport`, so a viewBox in
 * metres lines up with the canvas; blocked cells stay clear, so the blocks show through.
 */
export function ValueHeatmap({ arena, grid, map, dimmed, onTap, selected }: Props) {
  const tap = (event: PointerEvent<SVGSVGElement>) => {
    if (!onTap) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const column = Math.floor((event.clientX - bounds.left) / bounds.width * grid.columns);
    const row = Math.floor((event.clientY - bounds.top) / bounds.height * grid.rows);
    if (column < 0 || column >= grid.columns || row < 0 || row >= grid.rows) return;
    onTap(row * grid.columns + column);
  };
  return (
    <svg
      viewBox={`0 0 ${arena.widthMeters} ${arena.heightMeters}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`Value map: ${valueText(map.minimum)} to ${valueText(map.maximum)} expected, in scaled reward on a scale from 0 to ${VALUE_SCALE}`}
      data-testid="value-heatmap"
      data-minimum={map.minimum}
      data-maximum={map.maximum}
      onPointerDown={tap}
      style={{ position: "absolute", inset: 0, zIndex: 2, width: "100%", height: "100%", opacity: dimmed ? 0.3 : 0.78, pointerEvents: onTap ? "auto" : "none", cursor: onTap ? "crosshair" : undefined }}
    >
      {grid.cells.map((cell, index) => {
        const value = map.values[index];
        if (value === null) return null;
        return (
          <rect
            key={index}
            x={cell.x - grid.cellWidth / 2}
            y={cell.y - grid.cellHeight / 2}
            width={grid.cellWidth}
            height={grid.cellHeight}
            fill={colour(valueLevel(value))}
            stroke={selected === index ? "var(--ink, #111)" : "none"}
            strokeWidth={selected === index ? 0.03 : 0}
          />
        );
      })}
    </svg>
  );
}
