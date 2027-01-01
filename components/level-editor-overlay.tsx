"use client";

import { Fragment, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { normalizeArenaPointer, resizeObstacle, resizePointerForKeyboard, resizePointerFromDrag, type ResizeCorner } from "../lib/level-editor";
import { goalVisibleMarginMeters } from "../lib/goal";
import { customLevelRobotMargin, getRobotProfile, type RobotId } from "../lib/robots";
import type { CustomLevel, Obstacle } from "../lib/types";

type DragTarget =
  | { kind: "robot" | "goal"; offsetX: number; offsetY: number }
  | { kind: "obstacle"; index: number; offsetX: number; offsetY: number }
  | { kind: "resize"; index: number; corner: ResizeCorner; initialPointer: { x: number; y: number }; initialObstacle: Obstacle };

type Props = {
  level: CustomLevel;
  robotId: RobotId;
  selectedObstacle: number | null;
  disabled?: boolean;
  onChange: (level: CustomLevel) => void;
  onSelectObstacle: (index: number | null) => void;
};

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

export function LevelEditorOverlay({ level, robotId, selectedObstacle, disabled = false, onChange, onSelectObstacle }: Props) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragTarget | null>(null);
  const robotMargin = customLevelRobotMargin(getRobotProfile(robotId));

  const normalizedPointer = (event: PointerEvent<HTMLElement>) => {
    const rectangle = overlayRef.current?.getBoundingClientRect();
    if (!rectangle) return { x: 0, y: 0 };
    return normalizeArenaPointer(event.clientX, event.clientY, rectangle, level.arena);
  };

  const beginPointDrag = (kind: "robot" | "goal", event: PointerEvent<HTMLButtonElement>) => {
    const pointer = normalizedPointer(event);
    const point = level[kind];
    dragRef.current = { kind, offsetX: pointer.x - point.x, offsetY: pointer.y - point.y };
    onSelectObstacle(null);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const beginObstacleDrag = (index: number, event: PointerEvent<HTMLButtonElement>) => {
    const pointer = normalizedPointer(event);
    const obstacle = level.obstacles[index];
    dragRef.current = { kind: "obstacle", index, offsetX: pointer.x - obstacle.x, offsetY: pointer.y - obstacle.y };
    onSelectObstacle(index);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const beginResize = (index: number, corner: ResizeCorner, event: PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = { kind: "resize", index, corner, initialPointer: normalizedPointer(event), initialObstacle: level.obstacles[index] };
    onSelectObstacle(index);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const pointer = normalizedPointer(event);
    if (drag.kind !== "obstacle" && drag.kind !== "resize") {
      const margin = drag.kind === "robot" ? robotMargin : goalVisibleMarginMeters(level.arena);
      onChange({
        ...level,
        [drag.kind]: {
          x: clamp(pointer.x - drag.offsetX, margin, level.arena.widthMeters - margin),
          y: clamp(pointer.y - drag.offsetY, margin, level.arena.heightMeters - margin),
        },
      });
      return;
    }

    const obstacleIndex = drag.index;
    const obstacle = level.obstacles[obstacleIndex];
    const nextObstacle = drag.kind === "resize"
      ? resizeObstacle(
        drag.initialObstacle,
        drag.corner,
        resizePointerFromDrag(drag.initialObstacle, drag.corner, drag.initialPointer, pointer),
        level.arena,
      )
      : {
        ...obstacle,
        x: clamp(pointer.x - drag.offsetX, 0.03, level.arena.widthMeters - 0.03 - obstacle.width),
        y: clamp(pointer.y - drag.offsetY, 0.03, level.arena.heightMeters - 0.03 - obstacle.height),
      };
    onChange({
      ...level,
      obstacles: level.obstacles.map((item, index) => index === obstacleIndex ? nextObstacle : item),
    });
  };

  const endDrag = (event?: PointerEvent<HTMLElement>) => {
    if (event) moveDrag(event);
    dragRef.current = null;
  };

  const resizeWithKeyboard = (index: number, corner: ResizeCorner, event: KeyboardEvent<HTMLButtonElement>) => {
    const movement: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    const movementDirection = movement[event.key];
    if (!movementDirection) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.1 : 0.01;
    const obstacle = level.obstacles[index];
    const pointer = resizePointerForKeyboard(obstacle, corner, { x: movementDirection[0] * step, y: movementDirection[1] * step });
    const nextObstacle = resizeObstacle(obstacle, corner, pointer, level.arena);
    onChange({ ...level, obstacles: level.obstacles.map((item, obstacleIndex) => obstacleIndex === index ? nextObstacle : item) });
  };

  const moveWithKeyboard = (target: "robot" | "goal" | number, event: KeyboardEvent<HTMLButtonElement>) => {
    const movement: Record<string, [number, number]> = {
      ArrowLeft: [-0.01, 0],
      ArrowRight: [0.01, 0],
      ArrowUp: [0, -0.01],
      ArrowDown: [0, 0.01],
    };
    const delta = movement[event.key];
    if (!delta) return;
    event.preventDefault();
    if (typeof target === "number") {
      const obstacle = level.obstacles[target];
      onChange({
        ...level,
        obstacles: level.obstacles.map((item, index) => index === target ? {
          ...obstacle,
          x: clamp(obstacle.x + delta[0], 0.03, level.arena.widthMeters - 0.03 - obstacle.width),
          y: clamp(obstacle.y + delta[1], 0.03, level.arena.heightMeters - 0.03 - obstacle.height),
        } : item),
      });
      return;
    }
    const point = level[target];
    const margin = target === "robot" ? robotMargin : goalVisibleMarginMeters(level.arena);
    onChange({
      ...level,
      [target]: {
        x: clamp(point.x + delta[0], margin, level.arena.widthMeters - margin),
        y: clamp(point.y + delta[1], margin, level.arena.heightMeters - margin),
      },
    });
  };

  return (
    <div className={disabled ? "level-editor-overlay disabled" : "level-editor-overlay"} ref={overlayRef} aria-busy={disabled} onPointerDown={(event) => {
      if (disabled) return;
      if (event.target === event.currentTarget) onSelectObstacle(null);
    }}>
      <div className="editor-banner"><span>EDIT MODE</span> Drag anything on the floor</div>
      <button
        type="button"
        className="editor-point editor-robot"
        disabled={disabled}
        style={{ left: `${level.robot.x / level.arena.widthMeters * 100}%`, top: `${level.robot.y / level.arena.heightMeters * 100}%` }}
        aria-label="Move robot start"
        onPointerDown={(event) => beginPointDrag("robot", event)}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={(event) => moveWithKeyboard("robot", event)}
      ><span>START</span></button>
      <button
        type="button"
        className="editor-point editor-goal"
        disabled={disabled}
        style={{ left: `${level.goal.x / level.arena.widthMeters * 100}%`, top: `${level.goal.y / level.arena.heightMeters * 100}%` }}
        aria-label="Move goal"
        onPointerDown={(event) => beginPointDrag("goal", event)}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={(event) => moveWithKeyboard("goal", event)}
      ><span>GOAL</span></button>
      {level.obstacles.map((obstacle, index) => {
        const resizeHorizontal = obstacle.x + obstacle.width / 2 <= level.arena.widthMeters / 2 ? "mobile-east" : "mobile-west";
        const resizeVertical = obstacle.y + obstacle.height / 2 <= level.arena.heightMeters / 2 ? "mobile-south" : "mobile-north";
        const offsetTouchResize = obstacle.width / level.arena.widthMeters < 0.2
          && obstacle.height / level.arena.heightMeters < 0.2;
        const visualStyle = {
          left: `${obstacle.x / level.arena.widthMeters * 100}%`,
          top: `${obstacle.y / level.arena.heightMeters * 100}%`,
          width: `${obstacle.width / level.arena.widthMeters * 100}%`,
          height: `${obstacle.height / level.arena.heightMeters * 100}%`,
        };
        const moveTargetStyle = {
          "--obstacle-center-x": `${(obstacle.x + obstacle.width / 2) / level.arena.widthMeters * 100}%`,
          "--obstacle-center-y": `${(obstacle.y + obstacle.height / 2) / level.arena.heightMeters * 100}%`,
          "--obstacle-width": visualStyle.width,
          "--obstacle-height": visualStyle.height,
        } as CSSProperties;
        return <Fragment key={index}>
          <div
            className={`editor-obstacle-wrapper${selectedObstacle === index ? " selected" : ""}${obstacle.moving ? " moving" : ""}`}
            style={visualStyle}
          >
            {(["north-west", "north-east", "south-west", "south-east"] as const).map((corner) => (
              <button
                key={corner}
                type="button"
                className={`resize-handle ${corner} ${resizeHorizontal} ${resizeVertical}${offsetTouchResize ? " mobile-offset" : ""}`}
                disabled={disabled}
                aria-label={`Resize ${obstacle.moving ? "moving" : "static"} obstacle ${index + 1} from ${corner.replace("-", " ")}`}
                onPointerDown={(event) => beginResize(index, corner, event)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onKeyDown={(event) => resizeWithKeyboard(index, corner, event)}
              />
            ))}
          </div>
          <button
            type="button"
            className="editor-obstacle"
            style={moveTargetStyle}
            disabled={disabled}
            aria-label={`Move ${obstacle.moving ? "moving" : "static"} obstacle ${index + 1}`}
            aria-pressed={selectedObstacle === index}
            onFocus={() => onSelectObstacle(index)}
            onPointerDown={(event) => beginObstacleDrag(index, event)}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={(event) => moveWithKeyboard(index, event)}
          ><span>{obstacle.moving ? "MOVER" : "WALL"}</span></button>
        </Fragment>;
      })}
    </div>
  );
}
