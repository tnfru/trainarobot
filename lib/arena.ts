import type {
  ArenaDimensions,
  CustomLevel,
  CustomLevelInput,
  NormalizedObstacle,
  NormalizedPoint,
  Obstacle,
  Point,
} from "./types.ts";

// The standard floor is deliberately a physical 6 × 3 m room.  It keeps the
// desktop stage at its 2:1 ratio without inventing a display-dependent size,
// and leaves turning/spawn room for every supported robot footprint.
export const DEFAULT_ARENA: ArenaDimensions = Object.freeze({ widthMeters: 6, heightMeters: 3 });
// Pre-schema levels used normalized coordinates on a 1 × 1 m floor. Keep that
// interpretation permanently so changing the product default does not move an
// existing user level or replay.
export const LEGACY_DEFAULT_ARENA: ArenaDimensions = Object.freeze({ widthMeters: 1, heightMeters: 1 });
export const ARENA_MIN_METERS = 1;
export const ARENA_MAX_METERS = 10;
export const ARENA_PRESETS = [
  { id: "compact", label: "COMPACT", detail: "4 × 2 m", dimensions: { widthMeters: 4, heightMeters: 2 } },
  { id: "standard", label: "STANDARD", detail: "6 × 3 m", dimensions: DEFAULT_ARENA },
  { id: "room", label: "ROOM", detail: "8 × 4 m", dimensions: { widthMeters: 8, heightMeters: 4 } },
  { id: "large", label: "LARGE", detail: "10 × 5 m", dimensions: { widthMeters: 10, heightMeters: 5 } },
] as const;

function finiteOr(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function roundDimension(value: number) {
  return Math.round(value * 10) / 10;
}

export function normalizeArenaDimensions(value: Partial<ArenaDimensions> | null | undefined): ArenaDimensions {
  return {
    widthMeters: roundDimension(Math.max(ARENA_MIN_METERS, Math.min(ARENA_MAX_METERS, finiteOr(value?.widthMeters, DEFAULT_ARENA.widthMeters)))),
    heightMeters: roundDimension(Math.max(ARENA_MIN_METERS, Math.min(ARENA_MAX_METERS, finiteOr(value?.heightMeters, DEFAULT_ARENA.heightMeters)))),
  };
}

export function arenaDimensionsEqual(first: ArenaDimensions, second: ArenaDimensions) {
  return first.widthMeters === second.widthMeters && first.heightMeters === second.heightMeters;
}

export function arenaDiagonal(arena: ArenaDimensions) {
  return Math.hypot(arena.widthMeters, arena.heightMeters);
}

export function arenaLabel(arena: ArenaDimensions) {
  const format = (value: number) => Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1);
  return `${format(arena.widthMeters)} × ${format(arena.heightMeters)} m`;
}

export function arenaForLevel(level: CustomLevelInput | null | undefined) {
  return normalizeArenaDimensions("arena" in (level ?? {}) ? level?.arena : DEFAULT_ARENA);
}

export function denormalizePoint(point: NormalizedPoint, arena: ArenaDimensions): Point {
  return { x: point.x * arena.widthMeters, y: point.y * arena.heightMeters };
}

export function normalizePoint(point: Point, arena: ArenaDimensions): NormalizedPoint {
  return { x: point.x / arena.widthMeters, y: point.y / arena.heightMeters };
}

export function denormalizeObstacle(obstacle: NormalizedObstacle, arena: ArenaDimensions): Obstacle {
  const horizontal = obstacle.motion === "horizontal";
  return {
    ...obstacle,
    x: obstacle.x * arena.widthMeters,
    y: obstacle.y * arena.heightMeters,
    width: obstacle.width * arena.widthMeters,
    height: obstacle.height * arena.heightMeters,
    originX: obstacle.originX === undefined ? undefined : obstacle.originX * arena.widthMeters,
    originY: obstacle.originY === undefined ? undefined : obstacle.originY * arena.heightMeters,
    amplitude: obstacle.amplitude === undefined
      ? undefined
      : obstacle.amplitude * (horizontal ? arena.widthMeters : arena.heightMeters),
  };
}

export function migrateLegacyLevel(level: CustomLevelInput): CustomLevel {
  if (level.schemaVersion === 2 && level.coordinateSpace === "meters") {
    return {
      ...level,
      arena: normalizeArenaDimensions(level.arena),
      robot: { ...level.robot },
      goal: { ...level.goal },
      obstacles: level.obstacles.map((obstacle) => ({ ...obstacle })),
    };
  }
  return {
    schemaVersion: 2,
    coordinateSpace: "meters",
    arena: { ...LEGACY_DEFAULT_ARENA },
    robot: denormalizePoint(level.robot, LEGACY_DEFAULT_ARENA),
    goal: denormalizePoint(level.goal, LEGACY_DEFAULT_ARENA),
    obstacles: level.obstacles.map((obstacle) => denormalizeObstacle(obstacle, LEGACY_DEFAULT_ARENA)),
  };
}

export type ArenaViewport = {
  left: number;
  top: number;
  width: number;
  height: number;
  pixelsPerMeter: number;
};

export function fitArenaViewport(containerWidth: number, containerHeight: number, arena: ArenaDimensions): ArenaViewport {
  const safeWidth = Math.max(0, containerWidth);
  const safeHeight = Math.max(0, containerHeight);
  const pixelsPerMeter = Math.min(safeWidth / arena.widthMeters, safeHeight / arena.heightMeters);
  const width = arena.widthMeters * pixelsPerMeter;
  const height = arena.heightMeters * pixelsPerMeter;
  return {
    left: (safeWidth - width) / 2,
    top: (safeHeight - height) / 2,
    width,
    height,
    pixelsPerMeter,
  };
}

export function worldToCanvas(point: Point, arena: ArenaDimensions, canvasWidth: number, canvasHeight: number) {
  const scale = Math.min(canvasWidth / arena.widthMeters, canvasHeight / arena.heightMeters);
  return { x: point.x * scale, y: point.y * scale };
}

export function canvasToWorld(point: Point, arena: ArenaDimensions, canvasWidth: number, canvasHeight: number) {
  const scale = Math.min(canvasWidth / arena.widthMeters, canvasHeight / arena.heightMeters);
  return { x: point.x / scale, y: point.y / scale };
}

export function levelWithArena(level: CustomLevel, arena: ArenaDimensions): CustomLevel {
  return { ...level, arena: normalizeArenaDimensions(arena) };
}

export function replayArena(replay: { arena?: ArenaDimensions } | null | undefined) {
  return normalizeArenaDimensions(replay?.arena ?? DEFAULT_ARENA);
}

export function gridStepMeters(pixelsPerMeter: number) {
  const target = 34 / Math.max(pixelsPerMeter, Number.EPSILON);
  return [0.1, 0.2, 0.5, 1, 2, 5].find((step) => step >= target) ?? 5;
}

export function scaleBarMeters(arena: ArenaDimensions) {
  const maximumLength = arena.widthMeters * 0.22;
  return [5, 2, 1, 0.5, 0.2, 0.1].find((step) => step <= maximumLength) ?? 0.1;
}
