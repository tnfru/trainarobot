// Starting places: robot and goal keep their distance from walls, obstacles and each other, in every arena.
import { ARENA_PRESETS, arenaLabel, fitArenaViewport, worldToCanvas } from "../lib/arena.ts";
import { normalizeCustomLevel } from "../lib/config.ts";
import { SPAWN_CLEARANCE } from "../lib/environment-constants.ts";
import { ROBOT_RADIUS, RobotEnvironment } from "../lib/environment.ts";
import { footprintIntersectsArena, footprintIntersectsObstacle } from "../lib/geometry.ts";
import {
  GOAL_PHYSICAL_RADIUS_METERS,
  goalVisibleMarginMeters,
  goalWallBreathingRoomMeters,
  goalWallInsetMeters,
} from "../lib/goal.ts";
import { getRobotProfile, ROBOT_IDS, robotCollisionRadius } from "../lib/robots.ts";

const spawnArenas = [
  ...ARENA_PRESETS.map(({ dimensions }) => dimensions),
  { widthMeters: 10, heightMeters: 1 },
  { widthMeters: 1, heightMeters: 10 },
  { widthMeters: 10, heightMeters: 10 },
];
for (const arena of spawnArenas) {
  const mobileArenaHostWidth = 320 - 16 * 2;
  const viewport = fitArenaViewport(mobileArenaHostWidth, 380, arena);
  const markerRadiusPixels = GOAL_PHYSICAL_RADIUS_METERS * 1.16 * viewport.pixelsPerMeter + 1;
  const wallInsetPixels = goalWallInsetMeters(arena) * viewport.pixelsPerMeter;
  const breathingRoomPixels = goalWallBreathingRoomMeters(arena) * viewport.pixelsPerMeter;
  const goalMargin = goalVisibleMarginMeters(arena);
  const visibleClearancePixels = (goalMargin - goalWallInsetMeters(arena)) * viewport.pixelsPerMeter - markerRadiusPixels;
  if (visibleClearancePixels < 7) {
    throw new Error(`${arenaLabel(arena)} goal clearance fell below the seven-pixel mobile target: ${visibleClearancePixels.toFixed(2)} px`);
  }
  for (const lesson of [1, 2, 3, 4, 5, 6, 7] as const) {
    for (const seedStart of [7, 19, 37, 83, 149]) {
      let presetSeed = seedStart;
      const presetRandom = () => {
        presetSeed = (presetSeed * 16807) % 2147483647;
        return presetSeed / 2147483647;
      };
      const presetEnvironment = new RobotEnvironment(lesson, presetRandom, { arena });
      const clearance = robotCollisionRadius(presetEnvironment.robotProfile) + SPAWN_CLEARANCE;
      for (let episode = 0; episode < 100; episode += 1) {
        presetEnvironment.reset();
        const frame = presetEnvironment.frame();
        const canvasGoal = worldToCanvas({ x: frame.goalX, y: frame.goalY }, arena, viewport.width, viewport.height);
        if (frame.x < clearance || frame.x > arena.widthMeters - clearance
          || frame.y < clearance || frame.y > arena.heightMeters - clearance
          || frame.goalX < goalMargin || frame.goalX > arena.widthMeters - goalMargin
          || frame.goalY < goalMargin || frame.goalY > arena.heightMeters - goalMargin
          || canvasGoal.x - markerRadiusPixels < wallInsetPixels + breathingRoomPixels
          || canvasGoal.x + markerRadiusPixels > viewport.width - wallInsetPixels - breathingRoomPixels
          || canvasGoal.y - markerRadiusPixels < wallInsetPixels + breathingRoomPixels
          || canvasGoal.y + markerRadiusPixels > viewport.height - wallInsetPixels - breathingRoomPixels) {
          throw new Error(`${arenaLabel(arena)} lesson ${lesson} spawned a goal without its outer-wall clearance for seed ${seedStart}`);
        }
      }
    }
  }
  const customEdgeLevel = normalizeCustomLevel({
    schemaVersion: 2,
    coordinateSpace: "meters",
    arena,
    robot: { x: 0, y: 0 },
    goal: { x: 0, y: 0 },
    obstacles: [],
  });
  if (customEdgeLevel.goal.x !== goalMargin || customEdgeLevel.goal.y !== goalMargin) {
    throw new Error(`${arenaLabel(arena)} custom goal did not preserve its outer-wall clearance`);
  }
}

let spawnSeed = 11;
const spawnRandom = () => {
  spawnSeed = (spawnSeed * 16807) % 2147483647;
  return spawnSeed / 2147483647;
};
for (const lesson of [1, 2, 3, 4, 5, 6, 7] as const) {
  const spawnEnvironment = new RobotEnvironment(lesson, spawnRandom);
  for (let episode = 0; episode < 50; episode += 1) {
    spawnEnvironment.reset();
    const frame = spawnEnvironment.frame();
    const middleX = spawnEnvironment.arena.widthMeters / 2;
    const middleY = spawnEnvironment.arena.heightMeters / 2;
    const horizontalOpposites = (frame.x < middleX && frame.goalX > middleX) || (frame.x > middleX && frame.goalX < middleX);
    const verticalOpposites = (frame.y < middleY && frame.goalY > middleY) || (frame.y > middleY && frame.goalY < middleY);
    if (!horizontalOpposites && !verticalOpposites) throw new Error(`Lesson ${lesson} did not use opposite spawn zones`);
    if (lesson === 3 && !horizontalOpposites) throw new Error("Lesson 3 did not place the moving obstacle between robot and goal");
  }
}

let profileSpawnSeed = 29;
const profileSpawnRandom = () => {
  profileSpawnSeed = (profileSpawnSeed * 16807) % 2147483647;
  return profileSpawnSeed / 2147483647;
};
for (const robotId of ROBOT_IDS) {
  const profile = getRobotProfile(robotId);
  const footprint = profile.simulationSpec.collisionFootprint;
  const clearanceFootprint = footprint.shape === "circle"
    ? { shape: "circle" as const, diameter: footprint.diameter + SPAWN_CLEARANCE * 2 }
    : { shape: "rectangle" as const, length: footprint.length + SPAWN_CLEARANCE * 2, width: footprint.width + SPAWN_CLEARANCE * 2 };
  for (const lesson of [1, 2, 3, 4, 5, 6, 7] as const) {
    const profileEnvironment = new RobotEnvironment(lesson, profileSpawnRandom, { robotId });
    for (let episode = 0; episode < 25; episode += 1) {
      profileEnvironment.reset();
      const frame = profileEnvironment.frame();
      const pose = { x: frame.x, y: frame.y, heading: frame.heading };
      if (footprintIntersectsArena(clearanceFootprint, pose)) {
        throw new Error(`${robotId} spawned too close to the arena boundary in lesson ${lesson}`);
      }
      for (const obstacle of frame.obstacles) {
        if (footprintIntersectsObstacle(clearanceFootprint, pose, obstacle)) {
          throw new Error(`${robotId} spawned too close to an obstacle in lesson ${lesson}`);
        }
      }
    }
  }
}

let levelFourSeed = 17;
const levelFourRandom = () => {
  levelFourSeed = (levelFourSeed * 16807) % 2147483647;
  return levelFourSeed / 2147483647;
};
const levelFourSpawnEnvironment = new RobotEnvironment(4, levelFourRandom);
let minimumSpawnDistance = 1;
for (let episode = 0; episode < 1_000; episode += 1) {
  levelFourSpawnEnvironment.reset();
  const frame = levelFourSpawnEnvironment.frame();
  for (const obstacle of frame.obstacles) {
    const dx = Math.max(obstacle.x - frame.x, 0, frame.x - obstacle.x - obstacle.width);
    const dy = Math.max(obstacle.y - frame.y, 0, frame.y - obstacle.y - obstacle.height);
    minimumSpawnDistance = Math.min(minimumSpawnDistance, Math.hypot(dx, dy));
  }
  const firstStep = levelFourSpawnEnvironment.step([20, 0]);
  if (firstStep.reason === "collision") throw new Error(`Lesson 4 collided on its first step in episode ${episode}`);
}
if (minimumSpawnDistance < ROBOT_RADIUS + SPAWN_CLEARANCE - 1e-9) {
  throw new Error(`Lesson 4 spawned too close to an obstacle: ${minimumSpawnDistance}`);
}

console.log("Spawning passed");
