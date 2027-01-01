import { useCallback, useMemo, useRef, useState } from "react";
import type { LessonDefinition } from "../../lib/course/lesson";
import { lessonRunConfig } from "../../lib/course/lesson-runs";
import { routes as driveRoutes, type Route } from "../../lib/course/routes";
import {
  createValueProbe,
  dragGoalTo,
  VALUE_MAP_GOAL,
  valueMap,
  valueMapCells,
  valueMapSummary,
  type ValueMap,
  type ValueMapCells,
  type ValueProbe,
} from "../../lib/course/value-map";
import type { PolicySnapshot, ValueSnapshot } from "../../lib/policy-snapshot";
import type { Point } from "../../lib/types";

/**
 * Lesson 6's map state in the browser: the probe environment, the goal and the grids. The
 * probe and the grids are built on first use, in the browser only; a grid is kept for the
 * lesson's goal and the last dragged one.
 * `useValueMapView` turns it and a snapshot into the map and the routes on screen.
 */
const HOME_KEY = `${VALUE_MAP_GOAL.x},${VALUE_MAP_GOAL.y}`;

export function useValueMap(lesson: LessonDefinition) {
  const probeRef = useRef<ValueProbe | null>(null);
  const gridsRef = useRef(new Map<string, ValueMapCells>());
  const [goal, setGoal] = useState<Point>(VALUE_MAP_GOAL);

  const probe = useCallback(() => {
    probeRef.current ??= createValueProbe(lesson.scenario, lesson.robot, lessonRunConfig(lesson, lesson.runs[0], null));
    return probeRef.current;
  }, [lesson]);

  const gridFor = useCallback((target: Point) => {
    const key = `${target.x},${target.y}`;
    let grid = gridsRef.current.get(key);
    if (!grid) {
      grid = valueMapCells(probe(), target);
      // Every drop lands on a new spot: keep the lesson's own goal and the latest one only.
      for (const kept of gridsRef.current.keys()) if (kept !== HOME_KEY) gridsRef.current.delete(kept);
      gridsRef.current.set(key, grid);
    }
    return grid;
  }, [probe]);

  /** The verdict's numbers: the fresh and the trained map for the lesson's own goal. */
  const summarize = useCallback((start: ValueSnapshot, end: ValueSnapshot) => {
    const home = gridFor(VALUE_MAP_GOAL);
    return valueMapSummary(valueMap(start, home), valueMap(end, home), home);
  }, [gridFor]);

  /** Moves the goal; a spot on a block keeps the old goal. Returns whether it moved. */
  const moveGoal = useCallback((point: Point) => {
    const next = dragGoalTo(probe(), point);
    if (!next) return false;
    setGoal(next);
    return true;
  }, [probe]);

  return { goal, gridFor, probe, summarize, moveGoal };
}

export type ValueMapState = ReturnType<typeof useValueMap>;

/** The map of `value` for the current goal, and the routes of `policy` when they show. */
export function useValueMapView(state: ValueMapState, value: ValueSnapshot | null, policy: PolicySnapshot | null, showRoutes: boolean) {
  const { goal, gridFor, probe } = state;
  const grid = useMemo(() => value ? gridFor(goal) : null, [goal, gridFor, value]);
  const map: ValueMap | null = useMemo(() => value && grid ? valueMap(value, grid) : null, [grid, value]);
  const routes: Route[] | null = useMemo(() => showRoutes && policy && grid ? driveRoutes(policy, probe(), grid) : null, [grid, policy, probe, showRoutes]);
  return { grid, map, routes };
}
