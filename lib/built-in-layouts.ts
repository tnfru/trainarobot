import { DEFAULT_ARENA, normalizeArenaDimensions } from "./arena.ts";
import { SPAWN_CLEARANCE } from "./environment-constants.ts";
import { footprintWithClearance, poseCollides } from "./geometry.ts";
import { GOAL_PHYSICAL_RADIUS_METERS, goalVisibleMarginMeters } from "./goal.ts";
import { isOfficeLesson, officeLayout } from "./office-layout.ts";
import { officeTrainingLayoutSeed } from "./office-seeds.ts";
import {
  DEFAULT_ROBOT_ID,
  getRobotProfile,
  robotCollisionRadius,
  robotFootprintDimensions,
  type RobotId,
  type RobotProfile,
} from "./robots.ts";
import { seededRandom } from "./seeded-random.ts";
import type { ArenaDimensions, LessonId, Obstacle, ObstacleLayoutMode } from "./types.ts";

// The blocks of the built-in floors: fixed maps, random ones, and the office floors.

/** A block that swings around the place it was built at. */
export function movingObstacle(obstacle: Obstacle): Obstacle {
  return {
    ...obstacle,
    moving: true,
    originX: obstacle.x,
    originY: obstacle.y,
    amplitude: obstacle.amplitude ?? 0.18,
    speed: obstacle.speed ?? 1,
    phase: obstacle.phase ?? 0,
  };
}

const SMALL_ARENA_REFERENCE_EXTENT = Math.sqrt(1.6);
const LARGE_ARENA_REFERENCE_EXTENT = 6;
const LARGE_ARENA_OBSTACLE_SCALE = 2.55;
const MAX_BUILT_IN_OBSTACLES = 18;
const DEFAULT_BUILT_IN_LAYOUT_SEED = 0x4c455645;

type BuiltInLayoutOptions = {
  seed?: number;
  robotId?: RobotId;
  robotProfile?: RobotProfile;
};

export const DEFAULT_OBSTACLE_LAYOUT_MODE: ObstacleLayoutMode = "fixed";

type LayoutCell = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  quadrant: number;
};

export function builtInObstacleGeometryScale(lesson: LessonId, arena: ArenaDimensions) {
  if (lesson === 1) return 1;
  // A narrow floor must not gain oversized boxes just because its long side is large.
  const effectiveExtent = Math.min(
    Math.sqrt(arena.widthMeters * arena.heightMeters),
    Math.min(arena.widthMeters, arena.heightMeters) * 1.2,
  );
  if (effectiveExtent <= SMALL_ARENA_REFERENCE_EXTENT) return 1;
  const progress = Math.min(1, (effectiveExtent - SMALL_ARENA_REFERENCE_EXTENT)
    / (LARGE_ARENA_REFERENCE_EXTENT - SMALL_ARENA_REFERENCE_EXTENT));
  const areaScale = 1 + (LARGE_ARENA_OBSTACLE_SCALE - 1) * progress;
  const difficultyScale = lesson === 2 ? 1 : lesson === 3 ? 1.08 : 1.16;
  return Math.min(3, areaScale * difficultyScale);
}

function extraObstacleBudget(lesson: LessonId, arena: ArenaDimensions) {
  if (lesson === 1) return 0;
  // Square-root scaling makes room-size floors denser without making raycasts grow with floor area.
  const areaScale = Math.max(0, Math.floor(Math.sqrt(arena.widthMeters * arena.heightMeters)) - 1);
  const difficultyScale = lesson === 2 ? 1 : lesson === 3 ? 1.25 : 1.5;
  return Math.min(MAX_BUILT_IN_OBSTACLES, Math.round(areaScale * difficultyScale));
}

function builtInObstacleCount(lesson: LessonId, arena: ArenaDimensions) {
  const base = lesson === 1 ? 0 : lesson === 2 ? 3 : lesson === 3 ? 4 : 5;
  return Math.min(MAX_BUILT_IN_OBSTACLES, base + extraObstacleBudget(lesson, arena));
}

function builtInMovingObstacleCount(lesson: LessonId, arena: ArenaDimensions) {
  if (lesson === 1 || lesson === 2) return 0;
  const extras = extraObstacleBudget(lesson, arena);
  if (lesson === 3) return 1 + (extras === 0 ? 0 : Math.max(1, Math.floor(extras / 3)));
  return 3 + (extras === 0 ? 0 : Math.max(1, Math.round(extras * 0.36)));
}

function layoutSeed(lesson: LessonId, arena: ArenaDimensions, seed: number | undefined) {
  let value = Number.isFinite(seed) ? Math.trunc(seed as number) : DEFAULT_BUILT_IN_LAYOUT_SEED;
  value ^= Math.imul(lesson, 0x9e3779b1);
  value ^= Math.imul(Math.round(arena.widthMeters * 100), 0x85ebca6b);
  value ^= Math.imul(Math.round(arena.heightMeters * 100), 0xc2b2ae35);
  return value >>> 0;
}

function shuffled<Value>(values: readonly Value[], random: () => number) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function builtInPerimeterCorridor(arena: ArenaDimensions, profile: RobotProfile) {
  const shortSide = Math.min(arena.widthMeters, arena.heightMeters);
  const robotLane = robotCollisionRadius(profile) + SPAWN_CLEARANCE + 0.07;
  const goalLane = goalVisibleMarginMeters(arena) + GOAL_PHYSICAL_RADIUS_METERS + 0.035;
  return Math.min(shortSide * 0.29, Math.max(robotLane, goalLane));
}

function layoutCells(arena: ArenaDimensions, profile: RobotProfile, obstacleCount: number) {
  const corridor = builtInPerimeterCorridor(arena, profile);
  const usableWidth = arena.widthMeters - corridor * 2;
  const usableHeight = arena.heightMeters - corridor * 2;
  const desiredCells = obstacleCount + Math.max(4, Math.ceil(obstacleCount * 0.35));
  const aspectRatio = usableWidth / Math.max(usableHeight, Number.EPSILON);
  let columns = Math.max(2, Math.ceil(Math.sqrt(desiredCells * aspectRatio)));
  if (columns % 2 !== 0) columns += 1;
  let rows = Math.max(2, Math.ceil(desiredCells / columns));
  if (rows % 2 !== 0) rows += 1;
  const cellWidth = usableWidth / columns;
  const cellHeight = usableHeight / rows;
  const cells: LayoutCell[] = [];

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const left = corridor + column * cellWidth;
      const top = corridor + row * cellHeight;
      const centerX = left + cellWidth / 2;
      const centerY = top + cellHeight / 2;
      cells.push({
        left,
        right: left + cellWidth,
        top,
        bottom: top + cellHeight,
        quadrant: (centerX >= arena.widthMeters / 2 ? 1 : 0) + (centerY >= arena.heightMeters / 2 ? 2 : 0),
      });
    }
  }
  return cells;
}

function selectBalancedCells(cells: readonly LayoutCell[], count: number, random: () => number) {
  const byQuadrant = [0, 1, 2, 3].map((quadrant) => shuffled(
    cells.filter((cell) => cell.quadrant === quadrant),
    random,
  ));
  const quadrantOrder = shuffled([0, 1, 2, 3], random);
  const selected: LayoutCell[] = [];

  for (let index = 0; index < count; index += 1) {
    const preferred = quadrantOrder[index % quadrantOrder.length];
    const quadrant = byQuadrant[preferred].length > 0
      ? preferred
      : byQuadrant
        .map((available, candidate) => ({ candidate, remaining: available.length }))
        .sort((first, second) => second.remaining - first.remaining)[0].candidate;
    const cell = byQuadrant[quadrant].pop();
    if (!cell) throw new Error("Built-in arena has too little usable space for its obstacle budget");
    selected.push(cell);
  }
  return selected;
}

function selectMovingCells(cells: readonly LayoutCell[], movingCount: number, random: () => number) {
  const available = [0, 1, 2, 3].map((quadrant) => shuffled(
    cells.map((cell, index) => ({ cell, index })).filter(({ cell }) => cell.quadrant === quadrant),
    random,
  ));
  const quadrantOrder = shuffled([0, 1, 2, 3], random);
  const moving = new Set<number>();
  for (let index = 0; index < movingCount; index += 1) {
    const preferred = quadrantOrder[index % quadrantOrder.length];
    const quadrant = available[preferred].length > 0
      ? preferred
      : available
        .map((items, candidate) => ({ candidate, remaining: items.length }))
        .sort((first, second) => second.remaining - first.remaining)[0].candidate;
    const selected = available[quadrant].pop();
    if (!selected) throw new Error("Built-in arena cannot distribute its moving obstacles");
    moving.add(selected.index);
  }
  return moving;
}

function obstacleForCell(
  lesson: LessonId,
  arena: ArenaDimensions,
  profile: RobotProfile,
  cell: LayoutCell,
  moving: boolean,
  index: number,
  random: () => number,
): Obstacle {
  const cellWidth = cell.right - cell.left;
  const cellHeight = cell.bottom - cell.top;
  const footprint = robotFootprintDimensions(profile);
  const footprintLongSide = Math.max(footprint.length, footprint.width);
  const footprintShortSide = Math.min(footprint.length, footprint.width);
  const shortArenaSide = Math.min(arena.widthMeters, arena.heightMeters);
  const cellPadding = Math.min(
    Math.min(cellWidth, cellHeight) * 0.18,
    Math.max(0.02, footprintShortSide * 0.22),
  );
  const availableWidth = Math.max(0.05, cellWidth - cellPadding * 2);
  const availableHeight = Math.max(0.05, cellHeight - cellPadding * 2);
  const densityFactor = lesson === 2 ? 1.05 : lesson === 3 ? 1 : 0.94;
  const smallArenaCap = shortArenaSide <= 1.2 ? shortArenaSide * 0.14 : shortArenaSide * 0.23;
  const targetSize = Math.min(
    1.05,
    smallArenaCap,
    Math.max(footprintLongSide * 1.05, 0.21 * builtInObstacleGeometryScale(lesson, arena) * densityFactor),
  );
  const shape = (index + Math.floor(random() * 3)) % 3;
  const [widthRatio, heightRatio] = shape === 0 ? [1.45, 0.78] : shape === 1 ? [0.78, 1.45] : [1, 1];
  const sizeJitter = 0.86 + random() * 0.28;
  const movementSizeFactor = moving ? 0.86 : 1;
  const minimumWidth = Math.min(availableWidth * 0.72, Math.max(0.06, footprintShortSide * 0.5));
  const minimumHeight = Math.min(availableHeight * 0.72, Math.max(0.06, footprintShortSide * 0.5));
  const width = Math.min(
    availableWidth * (moving ? 0.7 : 0.88),
    Math.max(minimumWidth, targetSize * widthRatio * sizeJitter * movementSizeFactor),
  );
  const height = Math.min(
    availableHeight * (moving ? 0.7 : 0.88),
    Math.max(minimumHeight, targetSize * heightRatio * sizeJitter * movementSizeFactor),
  );

  const horizontalRoom = Math.max(0, (availableWidth - width) / 2);
  const verticalRoom = Math.max(0, (availableHeight - height) / 2);
  const motion = horizontalRoom >= verticalRoom ? "horizontal" : "vertical";
  const availableAmplitude = motion === "horizontal" ? horizontalRoom : verticalRoom;
  const amplitude = moving
    ? Math.min(targetSize * (0.42 + random() * 0.28), availableAmplitude * 0.82)
    : 0;
  const halfEnvelopeWidth = width / 2 + (motion === "horizontal" ? amplitude : 0);
  const halfEnvelopeHeight = height / 2 + (motion === "vertical" ? amplitude : 0);
  const minimumCenterX = cell.left + cellPadding + halfEnvelopeWidth;
  const maximumCenterX = cell.right - cellPadding - halfEnvelopeWidth;
  const minimumCenterY = cell.top + cellPadding + halfEnvelopeHeight;
  const maximumCenterY = cell.bottom - cellPadding - halfEnvelopeHeight;
  const centerX = minimumCenterX + random() * Math.max(0, maximumCenterX - minimumCenterX);
  const centerY = minimumCenterY + random() * Math.max(0, maximumCenterY - minimumCenterY);
  const obstacle = { x: centerX - width / 2, y: centerY - height / 2, width, height };
  if (!moving) return obstacle;
  return movingObstacle({
    ...obstacle,
    motion,
    amplitude,
    speed: 0.7 + random() * 0.6,
    phase: random() * Math.PI * 2,
  });
}

export function lessonObstacles(
  lesson: LessonId,
  arena: ArenaDimensions = DEFAULT_ARENA,
  options: BuiltInLayoutOptions = {},
): Obstacle[] {
  if (lesson === 1) return [];
  const normalizedArena = normalizeArenaDimensions(arena);
  const profile = options.robotProfile ?? getRobotProfile(options.robotId ?? DEFAULT_ROBOT_ID);
  const office = lessonOfficeLayout(lesson, normalizedArena, options);
  if (office) return office.obstacles;
  const random = seededRandom(layoutSeed(lesson, normalizedArena, options.seed));
  const obstacleCount = builtInObstacleCount(lesson, normalizedArena);
  const cells = selectBalancedCells(layoutCells(normalizedArena, profile, obstacleCount), obstacleCount, random);
  const movingCells = selectMovingCells(cells, builtInMovingObstacleCount(lesson, normalizedArena), random);
  return cells.map((cell, index) => obstacleForCell(
    lesson,
    normalizedArena,
    profile,
    cell,
    movingCells.has(index),
    index,
    random,
  ));
}

// The original Stone Garden topology: an intentionally learnable stable map.
// Geometry scales with the physical arena; starts, goals and headings still reset independently.
const FIXED_LAYOUT_ANCHORS: Record<Exclude<LessonId, 1 | 5 | 6 | 7>, readonly [number, number, number, number][]> = {
  2: [[0.25, 0.18, 0.13, 0.17], [0.70, 0.14, 0.10, 0.25], [0.50, 0.76, 0.20, 0.10]],
  3: [[0.25, 0.18, 0.13, 0.17], [0.70, 0.14, 0.10, 0.25], [0.50, 0.76, 0.20, 0.10], [0.50, 0.44, 0.10, 0.13]],
  4: [[0.20, 0.16, 0.12, 0.15], [0.69, 0.69, 0.12, 0.15], [0.40, 0.20, 0.06, 0.19], [0.43, 0.47, 0.16, 0.06], [0.62, 0.34, 0.08, 0.14]],
};

export function fixedLessonObstacles(lesson: LessonId, arena: ArenaDimensions = DEFAULT_ARENA, options: BuiltInLayoutOptions = {}): Obstacle[] {
  if (lesson === 1) return [];
  if (isOfficeLesson(lesson)) return lessonOfficeLayout(lesson, arena, options)?.obstacles ?? [];
  const normalizedArena = normalizeArenaDimensions(arena);
  const profile = options.robotProfile ?? getRobotProfile(options.robotId ?? DEFAULT_ROBOT_ID);
  const scale = builtInObstacleGeometryScale(lesson, normalizedArena);
  const anchors = FIXED_LAYOUT_ANCHORS[lesson];
  return anchors.map(([x, y, width, height], index) => {
    const obstacle: Obstacle = {
      x: x * normalizedArena.widthMeters,
      y: y * normalizedArena.heightMeters,
      width: Math.min(width * scale, normalizedArena.widthMeters * 0.22),
      height: Math.min(height * scale, normalizedArena.heightMeters * 0.22),
    };
    if (lesson === 3 && index === 3) return movingObstacle({ ...obstacle, motion: "vertical", amplitude: Math.min(0.18 * scale, normalizedArena.heightMeters * 0.08), speed: 1, phase: 0.8 });
    if (lesson === 4 && index >= 2) return movingObstacle({ ...obstacle, motion: index % 2 ? "horizontal" : "vertical", amplitude: Math.min(0.18 * scale, Math.min(normalizedArena.widthMeters, normalizedArena.heightMeters) * 0.08), speed: 0.8 + index * 0.12, phase: index * 0.7 });
    return obstacle;
  }).filter((obstacle) => !poseCollides(footprintWithClearance(profile.simulationSpec.collisionFootprint, SPAWN_CLEARANCE), { x: obstacle.x + obstacle.width / 2, y: obstacle.y + obstacle.height / 2, heading: 0 }, [], normalizedArena));
}

export function lessonOfficeLayout(
  lesson: LessonId,
  arena: ArenaDimensions = DEFAULT_ARENA,
  options: BuiltInLayoutOptions = {},
) {
  if (!isOfficeLesson(lesson)) return null;
  const normalizedArena = normalizeArenaDimensions(arena);
  const profile = options.robotProfile ?? getRobotProfile(options.robotId ?? DEFAULT_ROBOT_ID);
  const seedRoot = Number.isFinite(options.seed)
    ? Math.trunc(options.seed as number) >>> 0
    : DEFAULT_BUILT_IN_LAYOUT_SEED;
  return officeLayout(lesson, normalizedArena, profile, officeTrainingLayoutSeed(seedRoot, 0));
}
