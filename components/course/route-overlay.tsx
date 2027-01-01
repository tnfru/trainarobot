import { useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Route } from "../../lib/course/routes";
import type { ArenaDimensions, Point } from "../../lib/types";

type Props = {
  arena: ArenaDimensions;
  goal: Point;
  routes: readonly Route[] | null;
  /** The goal follows the pointer and the arrow keys; a drop moves the map's goal. */
  draggable: boolean;
  /** One cell, the arrow keys' step. */
  keyStepMeters: number;
  onGoalMove: (goal: Point) => void;
};

const GOAL_RING_METERS = 0.14;
/** The touch target: about 44 px across on a 360 px phone, where the 6 m floor is 60 px per metre. */
const GOAL_HIT_METERS = 0.37;

/**
 * Lesson 6's goal and routes over the value map: each route a line from its start dot, in
 * metres like `TrailFan`. Dragging shows the goal under the pointer and moves the map's goal
 * only on release, so the map is worked out once per drop.
 */
export function RouteOverlay({ arena, goal, routes, draggable, keyStepMeters, onGoalMove }: Props) {
  const [dragging, setDragging] = useState<Point | null>(null);
  const shown = dragging ?? goal;
  const toMeters = (event: PointerEvent<SVGElement>) => {
    const bounds = (event.currentTarget.ownerSVGElement ?? event.currentTarget).getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) / bounds.width * arena.widthMeters,
      y: (event.clientY - bounds.top) / bounds.height * arena.heightMeters,
    };
  };
  const key = (event: KeyboardEvent<SVGGElement>) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step) return;
    event.preventDefault();
    onGoalMove({ x: goal.x + step[0] * keyStepMeters, y: goal.y + step[1] * keyStepMeters });
  };
  return (
    <svg
      viewBox={`0 0 ${arena.widthMeters} ${arena.heightMeters}`}
      preserveAspectRatio="none"
      data-testid="route-overlay"
      data-routes={routes?.length ?? 0}
      data-goal={`${goal.x.toFixed(2)},${goal.y.toFixed(2)}`}
      style={{ position: "absolute", inset: 0, zIndex: 3, width: "100%", height: "100%", pointerEvents: "none" }}
    >
      {routes?.map((route, index) => (
        <g key={index}>
          <polyline
            points={route.points.map(({ x, y }) => `${x.toFixed(3)},${y.toFixed(3)}`).join(" ")}
            fill="none"
            stroke="var(--paper, #fff)"
            strokeWidth={0.035}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx={route.start.x} cy={route.start.y} r={0.045} fill="var(--ink, #111)" stroke="var(--paper, #fff)" strokeWidth={0.015} />
        </g>
      ))}
      <g
        data-testid="value-map-goal"
        role={draggable ? "slider" : undefined}
        aria-label={draggable ? "Goal: drag it, or move it with the arrow keys" : undefined}
        aria-valuetext={draggable ? `${goal.x.toFixed(2)} m from the left, ${goal.y.toFixed(2)} m from the top` : undefined}
        tabIndex={draggable ? 0 : undefined}
        onKeyDown={draggable ? key : undefined}
        onPointerDown={draggable ? (event) => { event.currentTarget.setPointerCapture(event.pointerId); setDragging(toMeters(event)); } : undefined}
        onPointerMove={draggable ? (event) => { if (dragging) setDragging(toMeters(event)); } : undefined}
        onPointerUp={draggable ? (event) => { if (dragging) onGoalMove(toMeters(event)); setDragging(null); } : undefined}
        onPointerCancel={draggable ? () => setDragging(null) : undefined}
        style={{ pointerEvents: draggable ? "all" : "none", cursor: draggable ? "grab" : undefined, touchAction: "none" }}
      >
        <circle cx={shown.x} cy={shown.y} r={GOAL_HIT_METERS} fill="transparent" />
        <circle cx={shown.x} cy={shown.y} r={GOAL_RING_METERS} fill="none" stroke="var(--success, #2a9d5c)" strokeWidth={0.04} />
      </g>
    </svg>
  );
}
