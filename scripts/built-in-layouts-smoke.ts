// The built-in floors in every arena and for every robot: obstacle sizes, free paths, moving obstacles.
import { ARENA_PRESETS, arenaLabel, DEFAULT_ARENA } from "../lib/arena.ts";
import {
  builtInObstacleGeometryScale,
  lessonObstacles,
  lessonOfficeLayout,
} from "../lib/built-in-layouts.ts";
import { DEFAULT_CUSTOM_LEVEL } from "../lib/config.ts";
import { SPAWN_CLEARANCE } from "../lib/environment-constants.ts";
import { environmentLayoutFingerprint } from "../lib/environment-identity.ts";
import { ROBOT_RADIUS, RobotEnvironment } from "../lib/environment.ts";
import { GOAL_PHYSICAL_RADIUS_METERS, goalVisibleMarginMeters } from "../lib/goal.ts";
import { officeLayout } from "../lib/office-layout.ts";
import {
  DEFAULT_ROBOT_ID,
  getRobotProfile,
  POLICY_CONTROL_HZ,
  ROBOT_IDS,
  robotCollisionRadius,
} from "../lib/robots.ts";
import type { ArenaDimensions } from "../lib/types.ts";

if (builtInObstacleGeometryScale(2, DEFAULT_ARENA) <= 1
  || builtInObstacleGeometryScale(4, { widthMeters: 1.6, heightMeters: 1 }) !== 1
  || builtInObstacleGeometryScale(2, { widthMeters: 10, heightMeters: 1 }) !== 1
  || builtInObstacleGeometryScale(2, { widthMeters: 1, heightMeters: 10 }) !== 1
  || builtInObstacleGeometryScale(2, { widthMeters: 5, heightMeters: 5 }) <= 2
  || builtInObstacleGeometryScale(4, { widthMeters: 8, heightMeters: 5 }) > 3) {
  throw new Error("Built-in obstacle geometry scale lost its small-floor or bounded-room contract");
}
const motionEnvelope = (obstacle: ReturnType<typeof lessonObstacles>[number]) => {
  const amplitude = obstacle.moving ? obstacle.amplitude ?? 0 : 0;
  const horizontalTravel = obstacle.motion === "horizontal" ? amplitude : 0;
  const verticalTravel = obstacle.motion === "vertical" ? amplitude : 0;
  const originX = obstacle.originX ?? obstacle.x;
  const originY = obstacle.originY ?? obstacle.y;
  return {
    left: originX - horizontalTravel,
    right: originX + obstacle.width + horizontalTravel,
    top: originY - verticalTravel,
    bottom: originY + obstacle.height + verticalTravel,
  };
};
const obstacleQuadrant = (obstacle: ReturnType<typeof lessonObstacles>[number], arena: ArenaDimensions) => {
  const centerX = (obstacle.originX ?? obstacle.x) + obstacle.width / 2;
  const centerY = (obstacle.originY ?? obstacle.y) + obstacle.height / 2;
  return (centerX >= arena.widthMeters / 2 ? 1 : 0) + (centerY >= arena.heightMeters / 2 ? 2 : 0);
};
const median = (values: number[]) => {
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
};
const builtInLayoutCases = [
  { arena: { widthMeters: 1, heightMeters: 1 }, counts: [0, 3, 4, 5], moving: [0, 0, 1, 3] },
  { arena: { widthMeters: 1.6, heightMeters: 1 }, counts: [0, 3, 4, 5], moving: [0, 0, 1, 3] },
  { arena: { widthMeters: 4, heightMeters: 2 }, counts: [0, 4, 5, 7], moving: [0, 0, 2, 4] },
  { arena: DEFAULT_ARENA, counts: [0, 6, 8, 10], moving: [0, 0, 2, 5] },
  { arena: { widthMeters: 8, heightMeters: 4 }, counts: [0, 7, 9, 11], moving: [0, 0, 2, 5] },
  { arena: { widthMeters: 8, heightMeters: 5 }, counts: [0, 8, 10, 13], moving: [0, 0, 3, 6] },
  { arena: { widthMeters: 10, heightMeters: 5 }, counts: [0, 9, 12, 14], moving: [0, 0, 3, 6] },
  { arena: { widthMeters: 10, heightMeters: 1 }, counts: [0, 5, 7, 8], moving: [0, 0, 2, 4] },
  { arena: { widthMeters: 1, heightMeters: 10 }, counts: [0, 5, 7, 8], moving: [0, 0, 2, 4] },
] as const;
const builtInLayoutSeeds = [0, 1, 7, 19, 83, 149, 1024] as const;
const levelFourSizes = new Map<string, number[]>();
for (const { arena, counts, moving } of builtInLayoutCases) {
  for (const lesson of [1, 2, 3, 4] as const) {
    const fingerprints = new Set<string>();
    for (const seed of builtInLayoutSeeds) {
      const firstLayout = lessonObstacles(lesson, arena, { seed });
      const secondLayout = lessonObstacles(lesson, arena, { seed });
      const fingerprint = JSON.stringify(firstLayout);
      fingerprints.add(fingerprint);
      if (fingerprint !== JSON.stringify(secondLayout)) {
        throw new Error(`${arenaLabel(arena)} lesson ${lesson} seed ${seed} is not reproducible`);
      }
      if (firstLayout.length !== counts[lesson - 1]
        || firstLayout.filter((obstacle) => obstacle.moving).length !== moving[lesson - 1]) {
        throw new Error(`${arenaLabel(arena)} lesson ${lesson} seed ${seed} has the wrong obstacle mix`);
      }

      const quadrantCounts = [0, 0, 0, 0];
      const movingQuadrantCounts = [0, 0, 0, 0];
      const shortSide = Math.min(arena.widthMeters, arena.heightMeters);
      const navigationLane = Math.min(
        shortSide * 0.27,
        Math.max(
          robotCollisionRadius(getRobotProfile(DEFAULT_ROBOT_ID)) + SPAWN_CLEARANCE + 0.04,
          goalVisibleMarginMeters(arena) + GOAL_PHYSICAL_RADIUS_METERS + 0.015,
        ),
      );
      for (let firstIndex = 0; firstIndex < firstLayout.length; firstIndex += 1) {
        const first = firstLayout[firstIndex];
        const firstEnvelope = motionEnvelope(first);
        quadrantCounts[obstacleQuadrant(first, arena)] += 1;
        if (first.moving) movingQuadrantCounts[obstacleQuadrant(first, arena)] += 1;
        if (!Number.isFinite(first.x) || !Number.isFinite(first.y)
          || !Number.isFinite(first.width) || !Number.isFinite(first.height)
          || first.width <= 0 || first.height <= 0
          || Math.max(first.width, first.height) > 1.1) {
          throw new Error(`${arenaLabel(arena)} lesson ${lesson} seed ${seed} produced invalid obstacle geometry`);
        }
        if (firstEnvelope.left < navigationLane
          || firstEnvelope.right > arena.widthMeters - navigationLane
          || firstEnvelope.top < navigationLane
          || firstEnvelope.bottom > arena.heightMeters - navigationLane) {
          throw new Error(`${arenaLabel(arena)} lesson ${lesson} seed ${seed} blocked its solvable perimeter corridor`);
        }
        for (let secondIndex = firstIndex + 1; secondIndex < firstLayout.length; secondIndex += 1) {
          const secondEnvelope = motionEnvelope(firstLayout[secondIndex]);
          const horizontalGap = Math.max(0, firstEnvelope.left - secondEnvelope.right, secondEnvelope.left - firstEnvelope.right);
          const verticalGap = Math.max(0, firstEnvelope.top - secondEnvelope.bottom, secondEnvelope.top - firstEnvelope.bottom);
          if (horizontalGap === 0 && verticalGap === 0) {
            throw new Error(`${arenaLabel(arena)} lesson ${lesson} seed ${seed} has intersecting obstacle motion envelopes`);
          }
          if (Math.hypot(horizontalGap, verticalGap) < 0.035 - 1e-12) {
            throw new Error(`${arenaLabel(arena)} lesson ${lesson} seed ${seed} has too little obstacle clearance`);
          }
        }
      }
      if (firstLayout.length > 0 && Math.max(...quadrantCounts) - Math.min(...quadrantCounts) > 1) {
        throw new Error(`${arenaLabel(arena)} lesson ${lesson} seed ${seed} clustered obstacles in one quadrant`);
      }
      if (firstLayout.some((obstacle) => obstacle.moving)
        && Math.max(...movingQuadrantCounts) - Math.min(...movingQuadrantCounts) > 1) {
        throw new Error(`${arenaLabel(arena)} lesson ${lesson} seed ${seed} clustered moving obstacles in one quadrant`);
      }
      if (lesson === 4) {
        const key = arenaLabel(arena);
        const sizes = levelFourSizes.get(key) ?? [];
        sizes.push(...firstLayout.map((obstacle) => Math.max(obstacle.width, obstacle.height)));
        levelFourSizes.set(key, sizes);
      }
    }
    if (lesson > 1 && fingerprints.size < builtInLayoutSeeds.length - 1) {
      throw new Error(`${arenaLabel(arena)} lesson ${lesson} does not vary meaningfully across episode seeds`);
    }
  }
}
const oneMetreMedian = median(levelFourSizes.get("1 × 1 m") ?? []);
const defaultMedian = median(levelFourSizes.get(arenaLabel(DEFAULT_ARENA)) ?? []);
const largeMedian = median(levelFourSizes.get("10 × 5 m") ?? []);
if (oneMetreMedian > 0.16
  || defaultMedian < 0.35
  || largeMedian < defaultMedian * 1.2
  || largeMedian > 1.05) {
  throw new Error("Built-in obstacle size distribution lost its small-floor or room-scale semantics");
}
const defaultSizeDistribution = levelFourSizes.get(arenaLabel(DEFAULT_ARENA)) ?? [];
if (Math.max(...defaultSizeDistribution) - Math.min(...defaultSizeDistribution) < 0.12) {
  throw new Error("Built-in room obstacles lost their physical size variety");
}
const turtlebot3Sizes = lessonObstacles(2, DEFAULT_ARENA, { seed: 7, robotId: "turtlebot3" })
  .map((obstacle) => Math.max(obstacle.width, obstacle.height));
const turtlebot4Sizes = lessonObstacles(2, DEFAULT_ARENA, { seed: 7, robotId: "turtlebot4" })
  .map((obstacle) => Math.max(obstacle.width, obstacle.height));
if (median(turtlebot4Sizes) < median(turtlebot3Sizes)) {
  throw new Error("Built-in geometry ignored the selected robot footprint");
}

const officeArenas = [
  ...ARENA_PRESETS.map(({ dimensions }) => dimensions),
  { widthMeters: 1, heightMeters: 1 },
  { widthMeters: 1.6, heightMeters: 1 },
  { widthMeters: 10, heightMeters: 1 },
  { widthMeters: 1, heightMeters: 10 },
  { widthMeters: 3.7, heightMeters: 2.4 },
] as const;
const officeSeeds = [0, 1, 7, 19, 83, 149] as const;
const pointObstacleDistance = (point: { x: number; y: number }, obstacle: ReturnType<typeof lessonObstacles>[number]) => Math.hypot(
  Math.max(obstacle.x - point.x, 0, point.x - obstacle.x - obstacle.width),
  Math.max(obstacle.y - point.y, 0, point.y - obstacle.y - obstacle.height),
);
const routeIsClear = (
  route: readonly { x: number; y: number }[],
  obstacles: ReturnType<typeof lessonObstacles>,
  arena: ArenaDimensions,
  clearance: number,
) => {
  for (let segment = 1; segment < route.length; segment += 1) {
    const start = route[segment - 1];
    const end = route[segment];
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    const samples = Math.max(1, Math.ceil(distance / 0.012));
    for (let sample = 0; sample <= samples; sample += 1) {
      const progress = sample / samples;
      const point = {
        x: start.x + (end.x - start.x) * progress,
        y: start.y + (end.y - start.y) * progress,
      };
      if (point.x < clearance || point.x > arena.widthMeters - clearance
        || point.y < clearance || point.y > arena.heightMeters - clearance
        || obstacles.some((obstacle) => pointObstacleDistance(point, obstacle) < clearance - 1e-9)) return false;
    }
  }
  return true;
};
const obstacleAtMotionExtreme = (obstacle: ReturnType<typeof lessonObstacles>[number], direction: -1 | 1) => {
  if (!obstacle.moving) return obstacle;
  const travel = direction * (obstacle.amplitude ?? 0);
  return {
    ...obstacle,
    x: (obstacle.originX ?? obstacle.x) + (obstacle.motion === "horizontal" ? travel : 0),
    y: (obstacle.originY ?? obstacle.y) + (obstacle.motion === "vertical" ? travel : 0),
  };
};
const switchbackScreenSides = (layout: ReturnType<typeof officeLayout>, arena: ArenaDimensions) => {
  const epsilon = 1e-9;
  const vertical = layout.obstacles.flatMap((obstacle) => {
    if (obstacle.width > 0.09) return [];
    const minimum = Math.abs(obstacle.y) <= epsilon;
    const maximum = Math.abs(obstacle.y + obstacle.height - arena.heightMeters) <= epsilon;
    return minimum !== maximum ? [{ position: obstacle.x + obstacle.width / 2, side: minimum ? "minimum" : "maximum" }] : [];
  });
  const horizontal = layout.obstacles.flatMap((obstacle) => {
    if (obstacle.height > 0.09) return [];
    const minimum = Math.abs(obstacle.x) <= epsilon;
    const maximum = Math.abs(obstacle.x + obstacle.width - arena.widthMeters) <= epsilon;
    return minimum !== maximum ? [{ position: obstacle.y + obstacle.height / 2, side: minimum ? "minimum" : "maximum" }] : [];
  });
  return (vertical.length >= horizontal.length ? vertical : horizontal)
    .sort((first, second) => first.position - second.position)
    .map(({ side }) => side);
};
for (const robotId of ROBOT_IDS) {
  const profile = getRobotProfile(robotId);
  const routeClearance = robotCollisionRadius(profile) + SPAWN_CLEARANCE;
  for (const arena of officeArenas) {
    const lessonFingerprints = new Map<number, Set<string>>([[5, new Set()], [6, new Set()], [7, new Set()]]);
    for (const seed of officeSeeds) {
      const officeFloor = officeLayout(5, arena, profile, seed);
      const officeRush = officeLayout(6, arena, profile, seed);
      const switchbacks = officeLayout(7, arena, profile, seed);
      if ((officeFloor.family !== "rooms-and-hall" && officeFloor.family !== "open-plan-office")
        || switchbacks.family !== "switchbacks"
        || [officeRush, switchbacks].some((layout) => JSON.stringify(officeFloor.obstacles) === JSON.stringify(layout.obstacles))
        || JSON.stringify(officeRush.obstacles) === JSON.stringify(switchbacks.obstacles)) {
        throw new Error(`${robotId} ${arenaLabel(arena)} built-in challenges lost their distinct topology pools`);
      }
      for (const lesson of [5, 6, 7] as const) {
        const first = officeLayout(lesson, arena, profile, seed);
        const second = officeLayout(lesson, arena, profile, seed);
        const fingerprint = JSON.stringify(first);
        if (fingerprint !== JSON.stringify(second)) {
          throw new Error(`${robotId} ${arenaLabel(arena)} office lesson ${lesson} seed ${seed} is not reproducible`);
        }
        lessonFingerprints.get(lesson)?.add(fingerprint);
        const movers = first.obstacles.filter((obstacle) => obstacle.moving);
        if ((lesson !== 6 && movers.length !== 0) || (lesson === 6 && movers.length === 0)) {
          throw new Error(`${robotId} ${arenaLabel(arena)} office lesson ${lesson} lost its static/dynamic progression`);
        }
        const requiredPassage = (robotCollisionRadius(profile) + SPAWN_CLEARANCE + 0.018) * 2 + 0.035;
        if (first.corridorWidth < requiredPassage - 1e-12 || first.doorwayWidth < requiredPassage - 1e-12) {
          throw new Error(`${robotId} ${arenaLabel(arena)} office lesson ${lesson} narrowed a corridor below footprint clearance`);
        }
        const goalMargin = goalVisibleMarginMeters(arena);
        if (first.robot.x < routeClearance || first.robot.x > arena.widthMeters - routeClearance
          || first.robot.y < routeClearance || first.robot.y > arena.heightMeters - routeClearance
          || first.goal.x < goalMargin || first.goal.x > arena.widthMeters - goalMargin
          || first.goal.y < goalMargin || first.goal.y > arena.heightMeters - goalMargin) {
          throw new Error(`${robotId} ${arenaLabel(arena)} office lesson ${lesson} lost spawn or goal margins`);
        }
        const routeLength = first.route.reduce((total, point, index) => index === 0
          ? 0
          : total + Math.hypot(point.x - first.route[index - 1].x, point.y - first.route[index - 1].y), 0);
        const directDistance = Math.hypot(first.goal.x - first.robot.x, first.goal.y - first.robot.y);
        if (first.family !== "open-plan-office" && (first.route.length < 4 || routeLength < directDistance + 0.08)) {
          throw new Error(`${robotId} ${arenaLabel(arena)} office lesson ${lesson} no longer requires a meaningful turn`);
        }
        if (lesson === 7) {
          const screenSides = switchbackScreenSides(first, arena);
          if (screenSides.length < 1 || screenSides.slice(1).some((side, index) => side === screenSides[index])) {
            throw new Error(`${robotId} ${arenaLabel(arena)} Switchbacks lost its alternating boundary-wall course`);
          }
        }
        const staticObstacles = first.obstacles.filter((obstacle) => !obstacle.moving);
        if (!routeIsClear(first.route, staticObstacles, arena, routeClearance)) {
          throw new Error(`${robotId} ${arenaLabel(arena)} office lesson ${lesson} has no footprint-clear static route`);
        }
        const envelopes = first.obstacles.map(motionEnvelope);
        for (let firstIndex = 0; firstIndex < envelopes.length; firstIndex += 1) {
          const envelope = envelopes[firstIndex];
          if (envelope.left < -1e-12 || envelope.top < -1e-12
            || envelope.right > arena.widthMeters + 1e-12 || envelope.bottom > arena.heightMeters + 1e-12) {
            throw new Error(`${robotId} ${arenaLabel(arena)} office lesson ${lesson} mover escaped the floor`);
          }
          for (let secondIndex = firstIndex + 1; secondIndex < envelopes.length; secondIndex += 1) {
            const other = envelopes[secondIndex];
            const overlapWidth = Math.min(envelope.right, other.right) - Math.max(envelope.left, other.left);
            const overlapHeight = Math.min(envelope.bottom, other.bottom) - Math.max(envelope.top, other.top);
            if (overlapWidth > 1e-9 && overlapHeight > 1e-9) {
              throw new Error(`${robotId} ${arenaLabel(arena)} office lesson ${lesson} has overlapping obstacle envelopes`);
            }
          }
        }
        if (lesson === 6) {
          for (const direction of [-1, 1] as const) {
            const extremeObstacles = first.obstacles.map((obstacle) => obstacleAtMotionExtreme(obstacle, direction));
            if (!routeIsClear(first.route, extremeObstacles, arena, routeClearance)) {
              throw new Error(`${robotId} ${arenaLabel(arena)} Office Rush is blocked at a mover extreme`);
            }
          }
        }
      }
    }
    for (const lesson of [5, 6, 7] as const) {
      if ((lessonFingerprints.get(lesson)?.size ?? 0) < officeSeeds.length - 1) {
        throw new Error(`${robotId} ${arenaLabel(arena)} office lesson ${lesson} lacks seeded layout variation`);
      }
    }
  }
  const standardOffice = officeLayout(5, DEFAULT_ARENA, profile, 7);
  const standardRush = officeLayout(6, DEFAULT_ARENA, profile, 7);
  const staticOfficeShapes = standardOffice.obstacles.filter((obstacle) => !obstacle.moving);
  const hasPartition = staticOfficeShapes.some((obstacle) => Math.min(obstacle.width, obstacle.height) <= 0.1
    && Math.max(obstacle.width, obstacle.height) >= 0.45);
  const hasDesk = staticOfficeShapes.some((obstacle) => {
    const shortSide = Math.min(obstacle.width, obstacle.height);
    const longSide = Math.max(obstacle.width, obstacle.height);
    return shortSide >= 0.15 && longSide >= 0.3 && longSide <= 0.85 && longSide / shortSide < 3;
  });
  const moverRatios = standardRush.obstacles.filter((obstacle) => obstacle.moving)
    .map((obstacle) => Math.max(obstacle.width, obstacle.height) / Math.min(obstacle.width, obstacle.height));
  if (!hasPartition || !hasDesk || !moverRatios.some((ratio) => ratio <= 2) || !moverRatios.some((ratio) => ratio >= 2.4)) {
    throw new Error(`${robotId} office layouts lost partition, desk, human, or cart geometry`);
  }
}

const runtimeOfficeArenas = [
  { widthMeters: 1, heightMeters: 1 },
  DEFAULT_ARENA,
  { widthMeters: 10, heightMeters: 1 },
  { widthMeters: 1, heightMeters: 10 },
] as const;
for (const robotId of ROBOT_IDS) {
  const profile = getRobotProfile(robotId);
  const routeClearance = robotCollisionRadius(profile) + SPAWN_CLEARANCE;
  for (const arena of runtimeOfficeArenas) {
    for (const seed of [0, 83] as const) {
      let randomCalls = 0;
      const runtimeRandom = () => randomCalls++ === 0 ? seed / 4294967296 : 0.5;
      const environment = new RobotEnvironment(6, runtimeRandom, { arena, robotId });
      const layout = lessonOfficeLayout(6, arena, { seed, robotProfile: profile });
      if (!layout) throw new Error("Office Rush runtime fixture did not produce an office layout");
      const movingIndices = layout.obstacles
        .map((obstacle, index) => obstacle.moving ? index : -1)
        .filter((index) => index >= 0);
      const ranges = movingIndices.map(() => ({ minimum: Number.POSITIVE_INFINITY, maximum: Number.NEGATIVE_INFINITY }));
      const openSeen = movingIndices.map(() => false);
      const runtimeSteps = Math.ceil(POLICY_CONTROL_HZ * Math.PI * 2 / 0.72) + 2;
      for (let step = 0; step < runtimeSteps; step += 1) {
        const result = environment.step([0, 0]);
        if (result.done) {
          throw new Error(`${robotId} ${arenaLabel(arena)} Office Rush ended before its mover cycle (${result.reason})`);
        }
        const frame = environment.frame();
        if (frame.obstacles.some((obstacle) => !Number.isFinite(obstacle.x) || !Number.isFinite(obstacle.y))) {
          throw new Error(`${robotId} ${arenaLabel(arena)} Office Rush produced a non-finite runtime mover`);
        }
        const staticObstacles = frame.obstacles.filter((obstacle) => !obstacle.moving);
        for (let mover = 0; mover < movingIndices.length; mover += 1) {
          const obstacle = frame.obstacles[movingIndices[mover]];
          const coordinate = obstacle.motion === "horizontal" ? obstacle.x : obstacle.y;
          ranges[mover].minimum = Math.min(ranges[mover].minimum, coordinate);
          ranges[mover].maximum = Math.max(ranges[mover].maximum, coordinate);
          if (routeIsClear(layout.route, [...staticObstacles, obstacle], arena, routeClearance)) openSeen[mover] = true;
        }
      }
      for (let mover = 0; mover < movingIndices.length; mover += 1) {
        const obstacle = layout.obstacles[movingIndices[mover]];
        const amplitude = obstacle.amplitude ?? 0;
        if (!(obstacle.speed && obstacle.speed > 0)
          || !Number.isFinite(obstacle.phase)
          || ranges[mover].maximum - ranges[mover].minimum < amplitude * 1.9
          || !openSeen[mover]) {
          throw new Error(`${robotId} ${arenaLabel(arena)} Office Rush mover ${mover} did not traverse and free its doorway`);
        }
      }
    }
  }
}

for (const lesson of [5, 6, 7] as const) {
  const environment = new RobotEnvironment(lesson, () => 0.5, { arena: DEFAULT_ARENA });
  for (let step = 1; step < 540; step += 1) {
    const result = environment.step([0, 0]);
    if (result.done) throw new Error(`Office lesson ${lesson} ended before its 540-step timeout (${result.reason})`);
  }
  const timeout = environment.step([0, 0]);
  if (!timeout.done || timeout.reason !== "timeout") {
    throw new Error(`Office lesson ${lesson} did not terminate at its 540-step timeout`);
  }
}

const officeReplayRoundTrip = JSON.parse(JSON.stringify({
  schemaVersion: 3,
  lesson: 6,
  policyMetadata: { environment: { scenario: 6, layoutFingerprint: environmentLayoutFingerprint(6, DEFAULT_CUSTOM_LEVEL) } },
})) as { lesson: number; policyMetadata: { environment: { scenario: number; layoutFingerprint: string } } };
if (officeReplayRoundTrip.lesson !== 6
  || officeReplayRoundTrip.policyMetadata.environment.scenario !== 6
  || officeReplayRoundTrip.policyMetadata.environment.layoutFingerprint !== "builtin:v7:lesson-6") {
  throw new Error("Office lesson replay metadata did not survive JSON serialization");
}
const seededEnvironmentRandom = () => 0.5;
const clearScaledEnvironment = new RobotEnvironment(2, seededEnvironmentRandom, { arena: DEFAULT_ARENA });
const clearScaledObstacle = clearScaledEnvironment.frame().obstacles[0];
clearScaledEnvironment.x = clearScaledObstacle.x - ROBOT_RADIUS - 0.001;
clearScaledEnvironment.y = clearScaledObstacle.y + clearScaledObstacle.height / 2;
clearScaledEnvironment.heading = 0;
if (clearScaledEnvironment.step([0, 0]).reason === "collision") {
  throw new Error("Built-in collision geometry extended beyond its rendered metre box");
}
const touchingScaledEnvironment = new RobotEnvironment(2, seededEnvironmentRandom, { arena: DEFAULT_ARENA });
const touchingScaledObstacle = touchingScaledEnvironment.frame().obstacles[0];
touchingScaledEnvironment.x = touchingScaledObstacle.x - ROBOT_RADIUS;
touchingScaledEnvironment.y = touchingScaledObstacle.y + touchingScaledObstacle.height / 2;
touchingScaledEnvironment.heading = 0;
if (touchingScaledEnvironment.step([0, 0]).reason !== "collision") {
  throw new Error("Built-in collision geometry did not reach its rendered metre box");
}
const deterministicSequence = (seedStart: number) => {
  let seed = seedStart;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
};
for (const { arena } of builtInLayoutCases) {
  for (const lesson of [1, 2, 3, 4, 5, 6, 7] as const) {
    for (const seedStart of [7, 21, 149]) {
      const firstDeterministicArena = new RobotEnvironment(lesson, deterministicSequence(seedStart), { arena });
      const secondDeterministicArena = new RobotEnvironment(lesson, deterministicSequence(seedStart), { arena });
      for (let episode = 0; episode < 12; episode += 1) {
        const firstFrame = firstDeterministicArena.frame();
        const secondFrame = secondDeterministicArena.frame();
        if (JSON.stringify(firstFrame) !== JSON.stringify(secondFrame)) {
          throw new Error(`${arenaLabel(arena)} lesson ${lesson} seeded simulation is not deterministic`);
        }
        const robotClearance = robotCollisionRadius(firstDeterministicArena.robotProfile) + SPAWN_CLEARANCE;
        const minimumSpawnDistanceForArena = Math.max(0.2, Math.min(arena.widthMeters, arena.heightMeters) * 0.58);
        if (Math.hypot(firstFrame.goalX - firstFrame.x, firstFrame.goalY - firstFrame.y) < minimumSpawnDistanceForArena) {
          throw new Error(`${arenaLabel(arena)} lesson ${lesson} lost its robot-to-goal spawn distance`);
        }
        for (const obstacle of firstFrame.obstacles) {
          const robotDx = Math.max(obstacle.x - firstFrame.x, 0, firstFrame.x - obstacle.x - obstacle.width);
          const robotDy = Math.max(obstacle.y - firstFrame.y, 0, firstFrame.y - obstacle.y - obstacle.height);
          const goalDx = Math.max(obstacle.x - firstFrame.goalX, 0, firstFrame.goalX - obstacle.x - obstacle.width);
          const goalDy = Math.max(obstacle.y - firstFrame.goalY, 0, firstFrame.goalY - obstacle.y - obstacle.height);
          if (Math.hypot(robotDx, robotDy) < robotClearance - 1e-9
            || Math.hypot(goalDx, goalDy) < GOAL_PHYSICAL_RADIUS_METERS - 1e-9) {
            throw new Error(`${arenaLabel(arena)} lesson ${lesson} lost spawn or goal obstacle clearance`);
          }
        }
        firstDeterministicArena.step([0.2, -0.1]);
        secondDeterministicArena.step([0.2, -0.1]);
        if (JSON.stringify(firstDeterministicArena.frame()) !== JSON.stringify(secondDeterministicArena.frame())) {
          throw new Error(`${arenaLabel(arena)} lesson ${lesson} moving layout diverged for the same seed`);
        }
        firstDeterministicArena.reset();
        secondDeterministicArena.reset();
      }
    }
  }
}

console.log("Built-in layouts passed");
