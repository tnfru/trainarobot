import { DEFAULT_ARENA } from "./arena.ts";
import type { ArenaDimensions, Obstacle } from "./types";

export const OBSTACLE_MIN_SIZE = 0.04;
export const OBSTACLE_MAX_SIZE = 2.5;
export const ARENA_INSET = 0.03;

export type ResizeCorner = "north-west" | "north-east" | "south-west" | "south-east";

type Point = { x: number; y: number };

type Rectangle = { left: number; top: number; width: number; height: number };

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

/** Converts screen coordinates through the fitted editor viewport into physical metres. */
export function normalizeArenaPointer(
  clientX: number,
  clientY: number,
  rectangle: Rectangle,
  arena: ArenaDimensions = DEFAULT_ARENA,
): Point {
  return {
    x: ((clientX - rectangle.left) / rectangle.width) * arena.widthMeters,
    y: ((clientY - rectangle.top) / rectangle.height) * arena.heightMeters,
  };
}

function resizeAxis(anchor: number, pointer: number, isLeadingEdge: boolean, arenaExtent: number) {
  const maximumSize = Math.min(OBSTACLE_MAX_SIZE, arenaExtent - ARENA_INSET * 2);
  const edge = clamp(
    pointer,
    Math.max(ARENA_INSET, anchor - maximumSize),
    Math.min(arenaExtent - ARENA_INSET, anchor - OBSTACLE_MIN_SIZE),
  );
  if (isLeadingEdge) return { position: edge, size: anchor - edge };
  const trailingEdge = clamp(
    pointer,
    Math.max(ARENA_INSET, anchor + OBSTACLE_MIN_SIZE),
    Math.min(arenaExtent - ARENA_INSET, anchor + maximumSize),
  );
  return { position: anchor, size: trailingEdge - anchor };
}

/** Resizes from a corner while retaining the opposite corner as the fixed anchor. */
export function resizeObstacle(
  obstacle: Obstacle,
  corner: ResizeCorner,
  pointer: Point,
  arena: ArenaDimensions = DEFAULT_ARENA,
): Obstacle {
  const west = corner.endsWith("west");
  const north = corner.startsWith("north");
  const horizontal = resizeAxis(west ? obstacle.x + obstacle.width : obstacle.x, pointer.x, west, arena.widthMeters);
  const vertical = resizeAxis(north ? obstacle.y + obstacle.height : obstacle.y, pointer.y, north, arena.heightMeters);
  return { ...obstacle, x: horizontal.position, y: vertical.position, width: horizontal.size, height: vertical.size };
}

export function resizePointerForKeyboard(obstacle: Obstacle, corner: ResizeCorner, delta: Point): Point {
  const x = corner.endsWith("west") ? obstacle.x : obstacle.x + obstacle.width;
  const y = corner.startsWith("north") ? obstacle.y : obstacle.y + obstacle.height;
  return { x: x + delta.x, y: y + delta.y };
}

/** Keeps a handle press from changing size until its pointer has actually moved. */
export function resizePointerFromDrag(obstacle: Obstacle, corner: ResizeCorner, startingPointer: Point, currentPointer: Point): Point {
  return resizePointerForKeyboard(obstacle, corner, {
    x: currentPointer.x - startingPointer.x,
    y: currentPointer.y - startingPointer.y,
  });
}
