import { useState } from "react";
import { VALUE_SCALE, valueText } from "../../lib/course/value-map";
import type { ArenaDimensions, Point } from "../../lib/types";
import { RouteOverlay } from "./route-overlay";
import type { LessonValueSnapshots } from "./use-lesson-trainer";
import { useValueMapView, type ValueMapState } from "./use-value-map";
import { ValueHeatmap } from "./value-heatmap";
import styles from "./course.module.css";

export type ValueMapView = "values" | "routes";

type Props = {
  arena: ArenaDimensions;
  state: ValueMapState;
  snapshots: LessonValueSnapshots;
  running: boolean;
  view: ValueMapView;
  /** The map screens let the learner drag the goal. */
  draggable: boolean;
  onGoalMoved: () => void;
};

/**
 * Lesson 6 on the arena: the value map of the running critic (refreshed about every 2 s),
 * then the trained one, which the learner can tap to read, re-goal by dragging, and swap for
 * the routes of the trained actor. Nothing shows before the run starts.
 */
export function ValueMapStage({ arena, state, snapshots, running, view, draggable, onGoalMoved }: Props) {
  const value = running ? snapshots.live ?? snapshots.start : snapshots.final?.value ?? null;
  const { grid, map, routes } = useValueMapView(state, value, snapshots.final?.policy ?? null, !running && view === "routes");
  const [selected, setSelected] = useState<number | null>(null);
  if (!grid || !map) return null;
  const tappable = !running;
  const readout = selected !== null && map.values[selected] !== null
    ? `This spot: ${valueText(map.values[selected]!)} expected.`
    : tappable ? "Tap a spot to read its value." : "The map refreshes while it trains.";
  const moveGoal = (goal: Point) => {
    if (!state.moveGoal(goal)) return;
    setSelected(null);
    onGoalMoved();
  };
  return (
    <>
      <ValueHeatmap arena={arena} grid={grid} map={map} dimmed={view === "routes"} selected={selected} onTap={tappable ? setSelected : undefined} />
      <RouteOverlay arena={arena} goal={state.goal} routes={routes} draggable={draggable && !running} keyStepMeters={grid.cellWidth} onGoalMove={moveGoal} />
      <p className={styles.valueReadout} aria-live="polite" data-testid="value-readout">
        <span className={styles.valueScale} aria-hidden="true" />
        <span>0 to {VALUE_SCALE} scaled reward · {readout}</span>
      </p>
    </>
  );
}
