import { SPAWN_CLEARANCE } from "./environment-constants.ts";
import { GOAL_PHYSICAL_RADIUS_METERS, goalVisibleMarginMeters } from "./goal.ts";
import { officeGeneratorSeed } from "./office-seeds.ts";
import { robotCollisionRadius, type RobotProfile } from "./robots.ts";
import { seededRandom } from "./seeded-random.ts";
import type { ArenaDimensions, Obstacle, Point, ScenarioId } from "./types.ts";

export type OfficeLessonId = 5 | 6 | 7;
type RegularOfficeLessonId = 5 | 6;
type SlalomLessonId = 6 | 7;

export function isOfficeLesson(lesson: ScenarioId): lesson is OfficeLessonId {
  return lesson === 5 || lesson === 6 || lesson === 7;
}

export type OfficeLayout = {
  family: "rooms-and-hall" | "cross-aisles" | "switchbacks" | "doorway-slalom" | "open-plan-office";
  obstacles: Obstacle[];
  robot: Point;
  goal: Point;
  heading: number;
  /** A static-clearance route used to keep generated floors connected. */
  route: Point[];
  corridorWidth: number;
  doorwayWidth: number;
  /** Public stream seed. Training and held-out seeds use disjoint namespaces. */
  seed: number;
  /** Bounded retry number, retained so a replay can explain its exact floor. */
  generationAttempt: number;
};

type Axis = "horizontal" | "vertical";
type LocalPoint = { u: number; v: number };
type LocalRect = { u: number; v: number; length: number; depth: number };
type LocalObstacle = LocalRect & {
  moving?: boolean;
  motion?: "u" | "v";
  amplitude?: number;
  speed?: number;
  phase?: number;
};

const WALL_THICKNESS_MIN = 0.055;
const WALL_THICKNESS_MAX = 0.085;
const OBSTACLE_EDGE_GAP = 0.035;
const MAX_GENERATION_ATTEMPTS = 12;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

function axisForArena(arena: ArenaDimensions, random: () => number): Axis {
  if (arena.widthMeters > arena.heightMeters) return "horizontal";
  if (arena.heightMeters > arena.widthMeters) return "vertical";
  return random() < 0.5 ? "horizontal" : "vertical";
}

function toWorldPoint(point: LocalPoint, axis: Axis): Point {
  return axis === "horizontal" ? { x: point.u, y: point.v } : { x: point.v, y: point.u };
}

function toWorldObstacle(obstacle: LocalObstacle, axis: Axis): Obstacle {
  const base = axis === "horizontal"
    ? { x: obstacle.u, y: obstacle.v, width: obstacle.length, height: obstacle.depth }
    : { x: obstacle.v, y: obstacle.u, width: obstacle.depth, height: obstacle.length };
  if (!obstacle.moving) return base;
  const motion = axis === "horizontal"
    ? obstacle.motion === "u" ? "horizontal" : "vertical"
    : obstacle.motion === "u" ? "vertical" : "horizontal";
  return {
    ...base,
    moving: true,
    motion,
    originX: base.x,
    originY: base.y,
    amplitude: obstacle.amplitude,
    speed: obstacle.speed,
    phase: obstacle.phase,
  };
}

function wallSegments(
  obstacles: LocalObstacle[],
  extent: number,
  v: number,
  thickness: number,
  gaps: readonly { center: number; width: number }[],
) {
  let cursor = 0;
  for (const gap of [...gaps].sort((first, second) => first.center - second.center)) {
    const start = clamp(gap.center - gap.width / 2, cursor, extent);
    const end = clamp(gap.center + gap.width / 2, start, extent);
    if (start - cursor >= OBSTACLE_EDGE_GAP) {
      obstacles.push({ u: cursor, v, length: start - cursor, depth: thickness });
    }
    cursor = end;
  }
  if (extent - cursor >= OBSTACLE_EDGE_GAP) {
    obstacles.push({ u: cursor, v, length: extent - cursor, depth: thickness });
  }
}

function localHeading(robot: Point, next: Point) {
  return Math.atan2(next.y - robot.y, next.x - robot.x);
}

function regularOfficeLayout(
  lesson: RegularOfficeLessonId,
  arena: ArenaDimensions,
  random: () => number,
  axis: Axis,
  longExtent: number,
  shortExtent: number,
  robotClearance: number,
  requiredPassage: number,
): OfficeLayout {
  const wallThickness = clamp(shortExtent * 0.032, WALL_THICKNESS_MIN, WALL_THICKNESS_MAX);
  const minimumCorridorWidth = Math.max(0.72, requiredPassage + 0.12);
  const maximumCorridorWidth = Math.max(
    minimumCorridorWidth,
    Math.min(shortExtent * 0.36, minimumCorridorWidth + Math.max(0.08, shortExtent * 0.08)),
  );
  const corridorWidth = minimumCorridorWidth + random() * (maximumCorridorWidth - minimumCorridorWidth);
  const maximumBays = lesson === 5 ? 5 : 6;
  let bayCount = clamp(Math.floor(longExtent / (lesson === 5 ? 1.75 : 1.45)), lesson === 5 ? 2 : 3, maximumBays);
  const minimumDoorwayWidth = lesson === 6
    ? Math.max(0.72, requiredPassage + 0.32)
    : Math.max(0.62, requiredPassage + 0.08);
  while (bayCount > 2 && longExtent / bayCount < minimumDoorwayWidth + 0.28) bayCount -= 1;
  const bayWidth = longExtent / bayCount;
  const maximumDoorwayWidth = Math.max(
    minimumDoorwayWidth,
    Math.min(bayWidth - 0.16, minimumDoorwayWidth + Math.max(0.08, bayWidth * 0.14)),
  );
  const doorwayWidth = minimumDoorwayWidth + random() * (maximumDoorwayWidth - minimumDoorwayWidth);
  const outerAnchorClearance = Math.max(robotClearance, goalVisibleMarginMeters(arena));
  const availableShift = Math.max(
    0,
    (shortExtent - corridorWidth - wallThickness) / 2 - robotClearance - outerAnchorClearance,
  );
  const corridorShift = (random() * 2 - 1) * Math.min(
    lesson === 6 ? 0.22 : 0.14,
    availableShift * (lesson === 6 ? 0.72 : 0.48),
  );
  const lowerBoundary = (shortExtent - corridorWidth) / 2 + corridorShift;
  const upperBoundary = lowerBoundary + corridorWidth;
  const lowerWallV = lowerBoundary - wallThickness / 2;
  const upperWallV = upperBoundary - wallThickness / 2;
  const lowerRoomDepth = lowerWallV;
  const upperRoomStart = upperWallV + wallThickness;
  const upperRoomDepth = shortExtent - upperRoomStart;
  const doorGaps = Array.from({ length: bayCount }, (_, index) => {
    const center = (index + 0.5) * bayWidth;
    const jitterRoom = Math.max(0, (bayWidth - doorwayWidth) * 0.22);
    const jitter = (random() - 0.5) * Math.min(0.18, jitterRoom);
    return { center: center + jitter, width: doorwayWidth };
  });
  const obstacles: LocalObstacle[] = [];
  wallSegments(obstacles, longExtent, lowerWallV, wallThickness, doorGaps);
  wallSegments(obstacles, longExtent, upperWallV, wallThickness, doorGaps);

  if (lesson === 5) {
    for (let index = 1; index < bayCount; index += 1) {
      const u = index * bayWidth - wallThickness / 2;
      obstacles.push({ u, v: 0, length: wallThickness, depth: lowerRoomDepth });
      obstacles.push({ u, v: upperRoomStart, length: wallThickness, depth: upperRoomDepth });
    }
  } else {
    // Alternating short partitions create cubicle banks and keep a perimeter bypass open.
    for (let index = 1; index < bayCount; index += 1) {
      const u = index * bayWidth - wallThickness / 2;
      if (index % 2 === 0) {
        obstacles.push({ u, v: 0, length: wallThickness, depth: lowerRoomDepth * 0.62 });
      } else {
        const depth = upperRoomDepth * 0.62;
        obstacles.push({ u, v: shortExtent - depth, length: wallThickness, depth });
      }
    }
  }

  const reverse = random() < 0.5;
  const startIndex = reverse ? bayCount - 1 : 0;
  const goalIndex = reverse ? 0 : bayCount - 1;
  const startLower = random() < 0.5;
  const startDoor = doorGaps[startIndex].center;
  const goalDoor = doorGaps[goalIndex].center;
  const lowerAnchorMinimum = outerAnchorClearance;
  const lowerAnchorMaximum = Math.max(lowerAnchorMinimum, lowerRoomDepth - robotClearance);
  const lowerAnchorV = lowerAnchorMinimum + random() * (lowerAnchorMaximum - lowerAnchorMinimum);
  const upperAnchorMinimum = Math.min(shortExtent - outerAnchorClearance, upperRoomStart + robotClearance);
  const upperAnchorMaximum = Math.max(upperAnchorMinimum, shortExtent - outerAnchorClearance);
  const upperAnchorV = clamp(
    upperAnchorMinimum + random() * (upperAnchorMaximum - upperAnchorMinimum),
    upperAnchorMinimum,
    upperAnchorMaximum,
  );
  const anchorJitter = Math.max(0, Math.min(doorwayWidth * 0.18, (doorwayWidth - requiredPassage) * 0.35));
  const robotLocal = {
    u: clamp(startDoor + (random() * 2 - 1) * anchorJitter, robotClearance, longExtent - robotClearance),
    v: startLower ? lowerAnchorV : upperAnchorV,
  };
  const goalLocal = {
    u: clamp(goalDoor + (random() * 2 - 1) * anchorJitter, outerAnchorClearance, longExtent - outerAnchorClearance),
    v: startLower ? upperAnchorV : lowerAnchorV,
  };
  const corridorCenterV = (lowerBoundary + upperBoundary) / 2;
  const routeLocal: LocalPoint[] = [
    robotLocal,
    { u: startDoor, v: corridorCenterV },
    { u: goalDoor, v: corridorCenterV },
    goalLocal,
  ];

  const moverDoorIndices = new Set<number>();
  if (lesson === 6) {
    for (let index = 1; index < bayCount - 1; index += 1) moverDoorIndices.add(index);
  }

  for (let index = 0; index < bayCount; index += 1) {
    if (moverDoorIndices.has(index)) continue;
    const doorCenter = doorGaps[index].center;
    const deskLength = Math.min(0.76, bayWidth * (0.24 + random() * 0.13));
    const lowerDeskDepth = Math.min(0.4, lowerRoomDepth * (0.23 + random() * 0.13));
    const upperDeskDepth = Math.min(0.4, upperRoomDepth * (0.23 + random() * 0.13));
    const bayStart = index * bayWidth;
    const bayEnd = (index + 1) * bayWidth;
    const placeAtStart = random() < 0.5;
    const deskU = placeAtStart
      ? bayStart + wallThickness / 2 + OBSTACLE_EDGE_GAP
      : bayEnd - wallThickness / 2 - OBSTACLE_EDGE_GAP - deskLength;
    const deskEnd = deskU + deskLength;
    const doorSeparation = Math.max(deskU - doorCenter, doorCenter - deskEnd, 0);
    if (doorSeparation < robotClearance + 0.035 || deskLength < 0.16) continue;
    const useLower = lesson === 5 ? index % 2 === 0 : index % 2 !== 0;
    if (useLower && lowerDeskDepth >= 0.08) {
      obstacles.push({
        u: deskU,
        v: OBSTACLE_EDGE_GAP,
        length: deskLength,
        depth: lowerDeskDepth,
      });
    } else if (upperDeskDepth >= 0.08) {
      obstacles.push({
        u: deskU,
        v: shortExtent - OBSTACLE_EDGE_GAP - upperDeskDepth,
        length: deskLength,
        depth: upperDeskDepth,
      });
    }
  }

  if (lesson === 6) {
    for (const index of moverDoorIndices) {
      const cart = index % 2 === 0;
      const bodyAlong = Math.min(doorwayWidth * 0.42, cart ? 0.3 : 0.18);
      const bodyAcross = Math.min(0.16, Math.max(0.1, requiredPassage * 0.24));
      const amplitude = Math.min(
        corridorWidth / 2 + wallThickness / 2 + bodyAcross / 2 + 0.055,
        corridorCenterV - bodyAcross / 2 - OBSTACLE_EDGE_GAP,
        shortExtent - corridorCenterV - bodyAcross / 2 - OBSTACLE_EDGE_GAP,
      );
      obstacles.push({
        u: doorGaps[index].center - bodyAlong / 2,
        v: corridorCenterV - bodyAcross / 2,
        length: bodyAlong,
        depth: bodyAcross,
        moving: true,
        motion: "v",
        amplitude,
        speed: 0.72 + random() * 0.58,
        phase: random() * Math.PI * 2,
      });
    }
  }

  const robot = toWorldPoint(robotLocal, axis);
  const goal = toWorldPoint(goalLocal, axis);
  const route = routeLocal.map((point) => toWorldPoint(point, axis));
  return {
    family: lesson === 5 ? "rooms-and-hall" : "cross-aisles",
    obstacles: obstacles.map((obstacle) => toWorldObstacle(obstacle, axis)),
    robot,
    goal,
    heading: localHeading(robot, route[1]),
    route,
    corridorWidth,
    doorwayWidth,
    seed: 0,
    generationAttempt: 0,
  };
}

function slalomRoute(
  robot: LocalPoint,
  goal: LocalPoint,
  screens: readonly { u: number; gapCenter: number }[],
  robotClearance: number,
) {
  const route: LocalPoint[] = [robot];
  if (screens.length > 0) route.push({ u: robot.u, v: screens[0].gapCenter });
  for (let index = 0; index < screens.length; index += 1) {
    const screen = screens[index];
    const previousU = index === 0 ? robot.u : screens[index - 1].u;
    const nextU = index === screens.length - 1 ? goal.u : screens[index + 1].u;
    const approach = Math.min(
      robotClearance + 0.018,
      Math.max(0.025, (screen.u - previousU) * 0.42),
      Math.max(0.025, (nextU - screen.u) * 0.42),
    );
    route.push(
      { u: screen.u - approach, v: screen.gapCenter },
      { u: screen.u + approach, v: screen.gapCenter },
    );
    const next = screens[index + 1];
    if (next) {
      const turnU = (screen.u + next.u) / 2;
      route.push(
        { u: turnU, v: screen.gapCenter },
        { u: turnU, v: next.gapCenter },
      );
    }
  }
  if (screens.length > 0) route.push({ u: goal.u, v: screens.at(-1)?.gapCenter ?? goal.v });
  route.push(goal);
  return route;
}

function compactOfficeLayout(
  lesson: SlalomLessonId,
  arena: ArenaDimensions,
  random: () => number,
  axis: Axis,
  longExtent: number,
  shortExtent: number,
  robotClearance: number,
  requiredPassage: number,
  maximumScreenCount = 6,
): OfficeLayout {
  const wallThickness = clamp(shortExtent * 0.055, 0.045, 0.07);
  const moverDepth = Math.min(0.1, Math.max(0.065, shortExtent * 0.075));
  const minimumDoorwayWidth = lesson === 7
    ? Math.min(shortExtent - 0.1, Math.max(0.52, requiredPassage + 0.07))
    : Math.min(shortExtent - 0.1, Math.max(0.58, requiredPassage + moverDepth * 2 + 0.07));
  const maximumDoorwayWidth = Math.max(
    minimumDoorwayWidth,
    Math.min(shortExtent - 0.08, minimumDoorwayWidth + Math.max(0.04, shortExtent * 0.1)),
  );
  const doorwayWidth = minimumDoorwayWidth + random() * (maximumDoorwayWidth - minimumDoorwayWidth);
  const endClearance = Math.max(robotClearance, goalVisibleMarginMeters(arena));
  const usableLong = Math.max(0, longExtent - endClearance * 2);
  const preferredSpacing = Math.max(0.82, robotClearance * 2 + 0.32);
  // Static switchbacks need enough longitudinal room to move between opposite
  // gaps. Compact floors reduce the wall count instead of falling back to a
  // different topology. Office Rush keeps its established screen density.
  const screenCount = clamp(
    Math.floor(usableLong / preferredSpacing) + (lesson === 7 ? 0 : 1),
    1,
    maximumScreenCount,
  );
  const spacing = usableLong / screenCount;
  const firstGapUpper = random() < 0.5;
  const screens = Array.from({ length: screenCount }, (_, index) => {
    const baseU = endClearance + spacing * (index + 0.5);
    const jitter = (random() - 0.5) * Math.min(0.16, spacing * 0.18);
    const obstacleHalfLength = lesson === 6
      ? Math.min(0.13, wallThickness * 1.65) / 2
      : wallThickness / 2;
    const endpointSeparation = endClearance + (robotClearance - 0.018) + obstacleHalfLength;
    const screenU = clamp(baseU + jitter, endpointSeparation, longExtent - endpointSeparation);
    if (lesson === 7) {
      const upper = index % 2 === 0 ? firstGapUpper : !firstGapUpper;
      return {
        u: screenU,
        gapCenter: upper ? shortExtent - doorwayWidth / 2 : doorwayWidth / 2,
        gapStart: upper ? shortExtent - doorwayWidth : 0,
      };
    }
    const maximumOffset = Math.max(0, (shortExtent - doorwayWidth) / 2 - OBSTACLE_EDGE_GAP);
    const offset = (random() - 0.5) * Math.min(0.22, maximumOffset * 1.2);
    const gapCenter = shortExtent / 2 + offset;
    return { u: screenU, gapCenter, gapStart: gapCenter - doorwayWidth / 2 };
  });
  const obstacles: LocalObstacle[] = [];
  for (let index = 0; index < screens.length; index += 1) {
    const screen = screens[index];
    const gapEnd = screen.gapStart + doorwayWidth;
    if (screen.gapStart >= OBSTACLE_EDGE_GAP) {
      obstacles.push({
        u: screen.u - wallThickness / 2,
        v: 0,
        length: wallThickness,
        depth: screen.gapStart,
      });
    }
    if (shortExtent - gapEnd >= OBSTACLE_EDGE_GAP) {
      obstacles.push({
        u: screen.u - wallThickness / 2,
        v: gapEnd,
        length: wallThickness,
        depth: shortExtent - gapEnd,
      });
    }
    if (lesson === 6) {
      const largeCartAllowed = shortExtent >= 1.5;
      const bodyAlong = largeCartAllowed && index % 2 === 0
        ? Math.min(0.3, Math.max(0.25, wallThickness * 1.65, doorwayWidth * 0.32))
        : Math.min(0.13, wallThickness * 1.65);
      const amplitude = Math.max(0, (doorwayWidth - moverDepth) / 2);
      obstacles.push({
        u: screen.u - bodyAlong / 2,
        v: screen.gapCenter - moverDepth / 2,
        length: bodyAlong,
        depth: moverDepth,
        moving: true,
        motion: "v",
        amplitude,
        speed: 0.75 + random() * 0.5,
        phase: random() * Math.PI * 2,
      });
    }
  }

  const baseRobotV = lesson === 7
    ? firstGapUpper ? endClearance : shortExtent - endClearance
    : random() < 0.5 ? endClearance : shortExtent - endClearance;
  const anchorJitter = Math.max(0, Math.min(0.12, shortExtent * 0.08, endClearance - robotClearance));
  const robotV = clamp(
    baseRobotV + (random() * 2 - 1) * anchorJitter,
    robotClearance,
    shortExtent - robotClearance,
  );
  const lastGap = screens.at(-1)?.gapCenter ?? shortExtent / 2;
  const baseGoalV = lesson === 7
    ? lastGap >= shortExtent / 2 ? shortExtent - endClearance : endClearance
    : robotV < shortExtent / 2 ? shortExtent - endClearance : endClearance;
  const goalV = clamp(
    baseGoalV + (random() * 2 - 1) * anchorJitter,
    endClearance,
    shortExtent - endClearance,
  );
  const longitudinalJitter = Math.max(0, Math.min(0.14, spacing * 0.12, endClearance - robotClearance));
  const robotLocal = { u: endClearance + random() * longitudinalJitter, v: robotV };
  const goalLocal = { u: longExtent - endClearance - random() * longitudinalJitter, v: goalV };
  const routeLocal = slalomRoute(robotLocal, goalLocal, screens, robotClearance);

  const robot = toWorldPoint(robotLocal, axis);
  const goal = toWorldPoint(goalLocal, axis);
  const route = routeLocal.map((point) => toWorldPoint(point, axis));
  return {
    family: lesson === 7 ? "switchbacks" : "doorway-slalom",
    obstacles: obstacles.map((obstacle) => toWorldObstacle(obstacle, axis)),
    robot,
    goal,
    heading: localHeading(robot, route[1]),
    route,
    corridorWidth: doorwayWidth,
    doorwayWidth,
    seed: 0,
    generationAttempt: 0,
  };
}

function pointObstacleDistance(point: Point, obstacle: Obstacle) {
  return Math.hypot(
    Math.max(obstacle.x - point.x, 0, point.x - obstacle.x - obstacle.width),
    Math.max(obstacle.y - point.y, 0, point.y - obstacle.y - obstacle.height),
  );
}

function pointIsClear(point: Point, obstacles: readonly Obstacle[], arena: ArenaDimensions, clearance: number) {
  return point.x >= clearance
    && point.x <= arena.widthMeters - clearance
    && point.y >= clearance
    && point.y <= arena.heightMeters - clearance
    && obstacles.every((obstacle) => pointObstacleDistance(point, obstacle) + 1e-12 >= clearance);
}

function segmentIsClear(
  first: Point,
  second: Point,
  obstacles: readonly Obstacle[],
  arena: ArenaDimensions,
  clearance: number,
  sampleSpacing: number,
) {
  const distance = Math.hypot(second.x - first.x, second.y - first.y);
  const samples = Math.max(1, Math.ceil(distance / sampleSpacing));
  for (let sample = 0; sample <= samples; sample += 1) {
    const progress = sample / samples;
    if (!pointIsClear({
      x: first.x + (second.x - first.x) * progress,
      y: first.y + (second.y - first.y) * progress,
    }, obstacles, arena, clearance)) return false;
  }
  return true;
}

function routeIsClear(
  route: readonly Point[],
  obstacles: readonly Obstacle[],
  arena: ArenaDimensions,
  clearance: number,
) {
  return route.length >= 2 && route.slice(1).every((point, index) => segmentIsClear(
    route[index],
    point,
    obstacles,
    arena,
    clearance,
    0.012,
  ));
}

function routeRequiresTurn(route: readonly Point[]) {
  if (route.length < 3) return false;
  const direct = Math.hypot(route.at(-1)!.x - route[0].x, route.at(-1)!.y - route[0].y);
  const length = route.slice(1).reduce((sum, point, index) => (
    sum + Math.hypot(point.x - route[index].x, point.y - route[index].y)
  ), 0);
  return length >= direct + 0.08;
}

function clearanceAwareGridPath(
  start: Point,
  goal: Point,
  obstacles: readonly Obstacle[],
  arena: ArenaDimensions,
  clearance: number,
) {
  if (!pointIsClear(start, obstacles, arena, clearance) || !pointIsClear(goal, obstacles, arena, clearance)) return null;
  const usableWidth = arena.widthMeters - clearance * 2;
  const usableHeight = arena.heightMeters - clearance * 2;
  if (usableWidth <= 0 || usableHeight <= 0) return null;
  // The grid is a topology check, while every accepted segment is sampled
  // against exact metre geometry below. A coarser adaptive grid keeps resets
  // cheap even on 10 x 5 m floors without admitting a narrow doorway.
  const targetStep = clamp(clearance * 0.75, 0.04, 0.12);
  const columns = Math.max(2, Math.ceil(usableWidth / targetStep) + 1);
  const rows = Math.max(2, Math.ceil(usableHeight / targetStep) + 1);
  const stepX = usableWidth / (columns - 1);
  const stepY = usableHeight / (rows - 1);
  const points = (column: number, row: number): Point => ({
    x: clearance + column * stepX,
    y: clearance + row * stepY,
  });
  const index = (column: number, row: number) => row * columns + column;
  const clear = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      clear[index(column, row)] = pointIsClear(points(column, row), obstacles, arena, clearance) ? 1 : 0;
    }
  }
  const nearestClearIndex = (point: Point) => {
    const preferredColumn = clamp(Math.round((point.x - clearance) / stepX), 0, columns - 1);
    const preferredRow = clamp(Math.round((point.y - clearance) / stepY), 0, rows - 1);
    let bestIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let radius = 0; radius <= 3; radius += 1) {
      for (let row = Math.max(0, preferredRow - radius); row <= Math.min(rows - 1, preferredRow + radius); row += 1) {
        for (let column = Math.max(0, preferredColumn - radius); column <= Math.min(columns - 1, preferredColumn + radius); column += 1) {
          const candidateIndex = index(column, row);
          if (!clear[candidateIndex]) continue;
          const candidate = points(column, row);
          if (!segmentIsClear(point, candidate, obstacles, arena, clearance, Math.min(stepX, stepY) / 2)) continue;
          const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
          if (distance < bestDistance) {
            bestDistance = distance;
            bestIndex = candidateIndex;
          }
        }
      }
      if (bestIndex >= 0) return bestIndex;
    }
    return bestIndex;
  };
  const startIndex = nearestClearIndex(start);
  const goalIndex = nearestClearIndex(goal);
  if (startIndex < 0 || goalIndex < 0) return null;
  const parents = new Int32Array(columns * rows).fill(-1);
  const visited = new Uint8Array(columns * rows);
  const queue = new Int32Array(columns * rows);
  let queueStart = 0;
  let queueEnd = 0;
  queue[queueEnd++] = startIndex;
  visited[startIndex] = 1;
  const directions = [
    [-1, 0], [1, 0], [0, -1], [0, 1],
    [-1, -1], [-1, 1], [1, -1], [1, 1],
  ] as const;
  while (queueStart < queueEnd && !visited[goalIndex]) {
    const current = queue[queueStart++];
    const currentColumn = current % columns;
    const currentRow = Math.floor(current / columns);
    for (const [deltaColumn, deltaRow] of directions) {
      const column = currentColumn + deltaColumn;
      const row = currentRow + deltaRow;
      if (column < 0 || column >= columns || row < 0 || row >= rows) continue;
      const next = index(column, row);
      if (visited[next] || !clear[next]) continue;
      if (deltaColumn !== 0 && deltaRow !== 0
        && (!clear[index(currentColumn + deltaColumn, currentRow)]
          || !clear[index(currentColumn, currentRow + deltaRow)])) continue;
      parents[next] = current;
      visited[next] = 1;
      queue[queueEnd++] = next;
    }
  }
  if (!visited[goalIndex]) return null;
  const reversed: Point[] = [goal];
  let current = goalIndex;
  while (current !== startIndex) {
    const column = current % columns;
    const row = Math.floor(current / columns);
    reversed.push(points(column, row));
    current = parents[current];
    if (current < 0) return null;
  }
  reversed.push(start);
  reversed.reverse();
  const simplified: Point[] = [reversed[0]];
  let anchor = 0;
  while (anchor < reversed.length - 1) {
    let candidate = reversed.length - 1;
    while (candidate > anchor + 1 && !segmentIsClear(
      reversed[anchor],
      reversed[candidate],
      obstacles,
      arena,
      clearance,
      Math.min(stepX, stepY) / 2,
    )) candidate -= 1;
    simplified.push(reversed[candidate]);
    anchor = candidate;
  }
  return simplified;
}

function motionEnvelope(obstacle: Obstacle) {
  const amplitude = obstacle.moving ? Math.abs(obstacle.amplitude ?? 0) : 0;
  const horizontal = obstacle.motion === "horizontal";
  const originX = obstacle.originX ?? obstacle.x;
  const originY = obstacle.originY ?? obstacle.y;
  return {
    x: originX - (horizontal ? amplitude : 0),
    y: originY - (!horizontal ? amplitude : 0),
    width: obstacle.width + (horizontal ? amplitude * 2 : 0),
    height: obstacle.height + (!horizontal ? amplitude * 2 : 0),
  };
}

function rectanglesOverlap(first: Obstacle, second: Obstacle) {
  return Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x) > 1e-9
    && Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y) > 1e-9;
}

function obstacleAtExtreme(obstacle: Obstacle, direction: -1 | 1): Obstacle {
  if (!obstacle.moving) return obstacle;
  const travel = direction * Math.abs(obstacle.amplitude ?? 0);
  return {
    ...obstacle,
    x: (obstacle.originX ?? obstacle.x) + (obstacle.motion === "horizontal" ? travel : 0),
    y: (obstacle.originY ?? obstacle.y) + (obstacle.motion === "vertical" ? travel : 0),
  };
}

export type OfficeLayoutValidation = {
  valid: boolean;
  problems: string[];
  path: Point[] | null;
};

export function validateOfficeLayout(
  layout: OfficeLayout,
  lesson: OfficeLessonId,
  arena: ArenaDimensions,
  profile: RobotProfile,
): OfficeLayoutValidation {
  const problems: string[] = [];
  const clearance = robotCollisionRadius(profile) + SPAWN_CLEARANCE;
  const requiredPassage = clearance * 2 + 0.035;
  if (layout.doorwayWidth + 1e-12 < requiredPassage || layout.corridorWidth + 1e-12 < requiredPassage) {
    problems.push("passage narrower than the selected footprint clearance");
  }
  if (Math.hypot(layout.goal.x - layout.robot.x, layout.goal.y - layout.robot.y) < GOAL_PHYSICAL_RADIUS_METERS * 4) {
    problems.push("spawn and goal are not meaningfully separated");
  }
  const staticObstacles = layout.obstacles.filter((obstacle) => !obstacle.moving);
  const envelopes = layout.obstacles.map(motionEnvelope);
  for (let obstacleIndex = 0; obstacleIndex < layout.obstacles.length; obstacleIndex += 1) {
    const obstacle = layout.obstacles[obstacleIndex];
    const envelope = envelopes[obstacleIndex];
    if (![obstacle.x, obstacle.y, obstacle.width, obstacle.height].every(Number.isFinite)
      || obstacle.width <= 0 || obstacle.height <= 0) problems.push(`obstacle ${obstacleIndex} has invalid geometry`);
    if (envelope.x < -1e-10 || envelope.y < -1e-10
      || envelope.x + envelope.width > arena.widthMeters + 1e-10
      || envelope.y + envelope.height > arena.heightMeters + 1e-10) problems.push(`obstacle ${obstacleIndex} leaves the arena`);
    for (let otherIndex = obstacleIndex + 1; otherIndex < envelopes.length; otherIndex += 1) {
      if (rectanglesOverlap(envelope, envelopes[otherIndex])) {
        problems.push(`obstacle envelopes ${obstacleIndex} and ${otherIndex} overlap`);
      }
    }
  }
  if (!pointIsClear(layout.robot, layout.obstacles, arena, clearance)) problems.push("robot spawn lacks clearance");
  const goalMargin = goalVisibleMarginMeters(arena);
  if (layout.goal.x < goalMargin || layout.goal.x > arena.widthMeters - goalMargin
    || layout.goal.y < goalMargin || layout.goal.y > arena.heightMeters - goalMargin
    || !pointIsClear(layout.goal, layout.obstacles, arena, GOAL_PHYSICAL_RADIUS_METERS)) {
    problems.push("goal lacks its visible or collision clearance");
  }
  let path = clearanceAwareGridPath(layout.robot, layout.goal, staticObstacles, arena, clearance);
  if (!path) problems.push("no clearance-aware static path exists");
  if (lesson === 6) {
    if (!layout.obstacles.some((obstacle) => obstacle.moving)) problems.push("Office Rush has no moving traffic");
    for (const direction of [-1, 1] as const) {
      const extremePath = clearanceAwareGridPath(
        layout.robot,
        layout.goal,
        layout.obstacles.map((obstacle) => obstacleAtExtreme(obstacle, direction)),
        arena,
        clearance,
      );
      if (!extremePath) problems.push(`moving traffic permanently blocks the ${direction < 0 ? "negative" : "positive"} extreme`);
    }
    const robustPath = clearanceAwareGridPath(
      layout.robot,
      layout.goal,
      [
        ...staticObstacles,
        ...layout.obstacles.filter((obstacle) => obstacle.moving).flatMap((obstacle) => [
          obstacleAtExtreme(obstacle, -1),
          obstacleAtExtreme(obstacle, 1),
        ]),
      ],
      arena,
      clearance,
    );
    if (!robustPath) problems.push("no single route stays clear at every mover extreme");
    else path = robustPath;
  } else if (layout.obstacles.some((obstacle) => obstacle.moving)) {
    problems.push(lesson === 7 ? "Switchbacks contains moving traffic" : "Office Floor contains moving traffic");
  }
  return { valid: problems.length === 0, problems, path };
}

function generatedCandidate(
  lesson: OfficeLessonId,
  arena: ArenaDimensions,
  profile: RobotProfile,
  seed: number,
  attempt: number,
  fallback: boolean,
): OfficeLayout | null {
  const random = seededRandom(officeGeneratorSeed(seed, lesson, arena, profile.id, attempt));
  const axis = axisForArena(arena, random);
  const longExtent = axis === "horizontal" ? arena.widthMeters : arena.heightMeters;
  const shortExtent = axis === "horizontal" ? arena.heightMeters : arena.widthMeters;
  const robotClearance = robotCollisionRadius(profile) + SPAWN_CLEARANCE + 0.018;
  const requiredPassage = robotClearance * 2 + 0.035;
  const wallThickness = clamp(shortExtent * 0.032, WALL_THICKNESS_MIN, WALL_THICKNESS_MAX);
  const regularCorridor = Math.max(0.72, requiredPassage + 0.12);
  const regularRoomRequirement = robotClearance * 4 + 0.07;
  const supportsRooms = shortExtent >= regularCorridor + wallThickness + regularRoomRequirement;
  const familyDraw = random();
  let layout: OfficeLayout;
  if (lesson === 5) {
    // Office Floor owns the room-and-corridor topology. The draw stays consumed
    // so existing regular-family seeds retain their geometry within the new pool.
    if (!supportsRooms || fallback) return null;
    layout = regularOfficeLayout(
      5,
      arena,
      random,
      axis,
      longExtent,
      shortExtent,
      robotClearance,
      requiredPassage,
    );
  } else if (lesson === 7) {
    layout = compactOfficeLayout(
      7,
      arena,
      random,
      axis,
      longExtent,
      shortExtent,
      robotClearance,
      requiredPassage,
      fallback ? 1 : 6,
    );
  } else {
    layout = supportsRooms && !fallback && familyDraw < 0.64
      ? regularOfficeLayout(
        6,
        arena,
        random,
        axis,
        longExtent,
        shortExtent,
        robotClearance,
        requiredPassage,
      )
      : compactOfficeLayout(
        6,
        arena,
        random,
        axis,
        longExtent,
        shortExtent,
        robotClearance,
        requiredPassage,
      );
  }
  layout.seed = Math.trunc(seed) >>> 0;
  layout.generationAttempt = attempt;
  return layout;
}

function certifiedRoute(
  candidate: OfficeLayout,
  validationPath: Point[],
  lesson: OfficeLessonId,
  arena: ArenaDimensions,
  profile: RobotProfile,
) {
  const clearance = robotCollisionRadius(profile) + SPAWN_CLEARANCE;
  const staticObstacles = candidate.obstacles.filter((obstacle) => !obstacle.moving);
  const originalIsClear = routeIsClear(candidate.route, staticObstacles, arena, clearance)
    && (lesson !== 6 || [-1, 1].every((direction) => routeIsClear(
      candidate.route,
      candidate.obstacles.map((obstacle) => obstacleAtExtreme(obstacle, direction as -1 | 1)),
      arena,
      clearance,
    )));
  return originalIsClear && routeRequiresTurn(candidate.route) ? candidate.route : validationPath;
}

function openPlanFallbackLayout(
  lesson: RegularOfficeLessonId,
  arena: ArenaDimensions,
  profile: RobotProfile,
  seed: number,
): OfficeLayout {
  const attempt = MAX_GENERATION_ATTEMPTS + 3;
  const random = seededRandom(officeGeneratorSeed(seed, lesson, arena, profile.id, attempt));
  const axis = axisForArena(arena, random);
  const longExtent = axis === "horizontal" ? arena.widthMeters : arena.heightMeters;
  const shortExtent = axis === "horizontal" ? arena.heightMeters : arena.widthMeters;
  const robotClearance = robotCollisionRadius(profile) + SPAWN_CLEARANCE;
  const anchorClearance = Math.max(robotClearance, goalVisibleMarginMeters(arena));
  const requiredPassage = robotClearance * 2 + 0.035;
  const upperLane = random() < 0.5;
  const laneV = upperLane ? shortExtent - anchorClearance : anchorClearance;
  const reverse = random() < 0.5;
  const startU = reverse ? longExtent - anchorClearance : anchorClearance;
  const goalU = reverse ? anchorClearance : longExtent - anchorClearance;
  const robotLocal = { u: startU, v: laneV };
  const goalLocal = { u: goalU, v: laneV };
  const bodyAlong = Math.min(0.14, longExtent * 0.1);
  const bodyAcross = Math.min(0.07, shortExtent * 0.06);
  const furnitureV = upperLane
    ? OBSTACLE_EDGE_GAP
    : shortExtent - OBSTACLE_EDGE_GAP - bodyAcross;
  const furniture: LocalObstacle = {
    u: longExtent / 2 - bodyAlong / 2,
    v: furnitureV,
    length: bodyAlong,
    depth: bodyAcross,
  };
  if (lesson === 6) {
    furniture.moving = true;
    furniture.motion = "u";
    furniture.amplitude = Math.min(0.08, longExtent / 8);
    furniture.speed = 0.75 + random() * 0.5;
    furniture.phase = random() * Math.PI * 2;
  }
  const robot = toWorldPoint(robotLocal, axis);
  const goal = toWorldPoint(goalLocal, axis);
  const route = [robot, goal];
  return {
    family: lesson === 5 ? "open-plan-office" : "doorway-slalom",
    obstacles: [toWorldObstacle(furniture, axis)],
    robot,
    goal,
    heading: localHeading(robot, goal),
    route,
    corridorWidth: shortExtent,
    doorwayWidth: Math.max(requiredPassage, shortExtent - OBSTACLE_EDGE_GAP * 2),
    seed: Math.trunc(seed) >>> 0,
    generationAttempt: attempt,
  };
}

export function officeLayout(
  lesson: OfficeLessonId,
  arena: ArenaDimensions,
  profile: RobotProfile,
  seed: number,
): OfficeLayout {
  let lastProblems: string[] = [];
  for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt += 1) {
    const layout = generatedCandidate(lesson, arena, profile, seed, attempt, false);
    if (!layout) break;
    const validation = validateOfficeLayout(layout, lesson, arena, profile);
    if (!validation.valid || !validation.path) {
      lastProblems = validation.problems;
      continue;
    }
    layout.route = certifiedRoute(layout, validation.path, lesson, arena, profile);
    layout.heading = localHeading(layout.robot, layout.route[1] ?? layout.goal);
    return layout;
  }
  // Office Rush retries its compact family. Switchbacks retries a reduced
  // one-wall course, so it never falls through to a different topology.
  for (let fallback = 0; fallback < 4; fallback += 1) {
    const attempt = MAX_GENERATION_ATTEMPTS + fallback;
    const layout = generatedCandidate(lesson, arena, profile, seed, attempt, true);
    if (!layout) break;
    const validation = validateOfficeLayout(layout, lesson, arena, profile);
    if (!validation.valid || !validation.path) {
      lastProblems = validation.problems;
      continue;
    }
    layout.route = certifiedRoute(layout, validation.path, lesson, arena, profile);
    layout.heading = localHeading(layout.robot, layout.route[1] ?? layout.goal);
    return layout;
  }
  if (lesson === 7) {
    throw new Error(`Switchbacks cannot preserve ${profile.name} clearance: ${lastProblems.join("; ")}`);
  }
  // Every arena exposed by the UI can physically hold each supported robot,
  // but the structured wall families become over-constrained for some compact
  // aspect ratios. Keep those valid selections playable with a deterministic
  // open-plan office instead of crashing the trainer during reset.
  const layout = openPlanFallbackLayout(lesson, arena, profile, seed);
  const validation = validateOfficeLayout(layout, lesson, arena, profile);
  if (!validation.valid || !validation.path) {
    throw new Error(`Office lesson ${lesson} cannot preserve ${profile.name} clearance: ${[...lastProblems, ...validation.problems].join("; ")}`);
  }
  layout.route = certifiedRoute(layout, validation.path, lesson, arena, profile);
  layout.heading = localHeading(layout.robot, layout.route[1] ?? layout.goal);
  return layout;
}
