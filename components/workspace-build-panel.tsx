import { ArenaSizeControl } from "./arena-size-control";
import type { TrainerSession } from "./use-trainer-session";

export function WorkspaceBuildPanel({ hidden, session }: { hidden: boolean; session: TrainerSession }) {
  const {
    addObstacle,
    arena,
    changeArena,
    customLevel,
    deleteSelectedObstacle,
    editCustomLevel,
    environmentControlsDisabled,
    environmentUpdatePending,
    isEditing,
    levelProblems,
    scenario,
    selected,
    updateSelectedObstacle,
  } = session;

  return (
    <div id="workspace-panel-build" role="tabpanel" aria-labelledby="workspace-tab-build" className="workspace-panel" hidden={hidden}>
      {scenario !== "custom" && <div className="build-empty-state"><strong>START WITH A CUSTOM LEVEL</strong><small>Choose “Build your own” in Train to place and edit objects.</small></div>}
      {scenario === "custom" && <div className="control-section level-builder-controls">
        <div className="control-label-row">
          <label className="control-label">LEVEL BUILDER</label>
          {!isEditing && <button type="button" className="text-button" onClick={editCustomLevel} disabled={environmentControlsDisabled}>EDIT LEVEL</button>}
        </div>
        {isEditing && (
          <>
            <div className="builder-actions">
              <button type="button" onClick={() => addObstacle(false)} disabled={environmentUpdatePending || customLevel.obstacles.length >= 12}>＋ WALL</button>
              <button type="button" onClick={() => addObstacle(true)} disabled={environmentUpdatePending || customLevel.obstacles.length >= 12}>＋ MOVER</button>
            </div>
            {selected && (
              <div className="selected-object-controls">
                <div className="selected-object-heading"><strong>{selected.moving ? "MOVING OBSTACLE" : "STATIC OBSTACLE"}</strong><button type="button" onClick={deleteSelectedObstacle} disabled={environmentUpdatePending}>DELETE</button></div>
                <label><span>WIDTH <output>{selected.width.toFixed(2)} m</output></span><input aria-label="Obstacle width" type="range" min="0.04" max={Math.min(2.5, arena.widthMeters - 0.06)} step="0.01" value={selected.width} disabled={environmentUpdatePending} onChange={(event) => updateSelectedObstacle({ width: Number(event.target.value) })} /></label>
                <label><span>HEIGHT <output>{selected.height.toFixed(2)} m</output></span><input aria-label="Obstacle height" type="range" min="0.04" max={Math.min(2.5, arena.heightMeters - 0.06)} step="0.01" value={selected.height} disabled={environmentUpdatePending} onChange={(event) => updateSelectedObstacle({ height: Number(event.target.value) })} /></label>
                <button type="button" className="motion-toggle" disabled={environmentUpdatePending} onClick={() => updateSelectedObstacle(selected.moving ? { moving: false, originX: undefined, originY: undefined } : { moving: true, motion: "vertical", amplitude: 0.1, speed: 1 })}>
                  {selected.moving ? "MAKE STATIC" : "MAKE MOVING"}
                </button>
                {selected.moving && (
                  <>
                    <div className="segmented-control motion-axis" aria-label="Movement axis">
                      <button type="button" disabled={environmentUpdatePending} className={selected.motion !== "horizontal" ? "active" : ""} onClick={() => updateSelectedObstacle({ motion: "vertical" })}>VERTICAL</button>
                      <button type="button" disabled={environmentUpdatePending} className={selected.motion === "horizontal" ? "active" : ""} onClick={() => updateSelectedObstacle({ motion: "horizontal" })}>HORIZONTAL</button>
                    </div>
                    <label><span>TRAVEL <output>{(selected.amplitude ?? 0.1).toFixed(2)} m</output></span><input aria-label="Movement travel" type="range" min="0" max={Math.min(2.5, selected.motion === "horizontal" ? arena.widthMeters / 2 : arena.heightMeters / 2)} step="0.01" value={selected.amplitude ?? 0.1} disabled={environmentUpdatePending} onChange={(event) => updateSelectedObstacle({ amplitude: Number(event.target.value) })} /></label>
                    <label><span>SPEED <output>{(selected.speed ?? 1).toFixed(1)}×</output></span><input aria-label="Movement speed" type="range" min="0.2" max="2.5" step="0.1" value={selected.speed ?? 1} disabled={environmentUpdatePending} onChange={(event) => updateSelectedObstacle({ speed: Number(event.target.value) })} /></label>
                  </>
                )}
              </div>
            )}
            <p className="builder-hint">Drag the start, goal and obstacles directly on the floor.</p>
          </>
        )}
        {levelProblems.length > 0 && <div className="level-warning">{levelProblems[0]}</div>}
      </div>}
      <div className="control-section">
        <ArenaSizeControl value={arena} disabled={environmentControlsDisabled} onChange={changeArena} />
      </div>
    </div>
  );
}
