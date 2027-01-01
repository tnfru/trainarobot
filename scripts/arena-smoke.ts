// Arena sizes, old stored floors, and fitting a floor into the window.
import {
  ARENA_MAX_METERS,
  ARENA_PRESETS,
  arenaDimensionsEqual,
  arenaLabel,
  canvasToWorld,
  DEFAULT_ARENA,
  fitArenaViewport,
  LEGACY_DEFAULT_ARENA,
  levelWithArena,
  migrateLegacyLevel,
  normalizeArenaDimensions,
  replayArena,
  scaleBarMeters,
  worldToCanvas,
} from "../lib/arena.ts";
import { normalizeCustomLevel } from "../lib/config.ts";
import { environmentLayoutFingerprint } from "../lib/environment-identity.ts";
import { footprintIntersectsArena } from "../lib/geometry.ts";
import { scanLidar } from "../lib/lidar.ts";
import type { ArenaDimensions, CustomLevel } from "../lib/types.ts";

const expectedArenaPresets = ["COMPACT", "STANDARD", "ROOM", "LARGE"];
if (ARENA_PRESETS.map(({ label }) => label).join(",") !== expectedArenaPresets.join(",")) {
  throw new Error("Arena presets are incomplete or out of order");
}
if (!arenaDimensionsEqual(DEFAULT_ARENA, { widthMeters: 6, heightMeters: 3 })
  || ARENA_PRESETS.some(({ dimensions }) => dimensions.widthMeters !== dimensions.heightMeters * 2)) {
  throw new Error("Primary arenas must use the deliberate 2:1 physical floor with 6 × 3 m as default");
}
const invalidArena = normalizeArenaDimensions({ widthMeters: Number.POSITIVE_INFINITY, heightMeters: 99 });
if (!arenaDimensionsEqual(invalidArena, { widthMeters: DEFAULT_ARENA.widthMeters, heightMeters: ARENA_MAX_METERS })) {
  throw new Error("Invalid or extreme arena dimensions were not normalized safely");
}
const legacyLevel = {
  robot: { x: 0.12, y: 0.5 },
  goal: { x: 0.88, y: 0.5 },
  obstacles: [{ x: 0.3, y: 0.2, width: 0.1, height: 0.2 }],
};
const migratedLegacyLevel = migrateLegacyLevel(legacyLevel);
if (migratedLegacyLevel.schemaVersion !== 2
  || migratedLegacyLevel.coordinateSpace !== "meters"
  || !arenaDimensionsEqual(migratedLegacyLevel.arena, LEGACY_DEFAULT_ARENA)
  || migratedLegacyLevel.obstacles[0].width !== 0.1) {
  throw new Error("Legacy one-metre custom level did not migrate losslessly");
}
const largeLevel = normalizeCustomLevel({
  schemaVersion: 2,
  coordinateSpace: "meters",
  arena: { widthMeters: 8, heightMeters: 5 },
  robot: { x: 0.5, y: 2.5 },
  goal: { x: 7.5, y: 2.5 },
  obstacles: [{ x: 3, y: 1.5, width: 0.6, height: 0.4, moving: true, motion: "horizontal", amplitude: 1.2, speed: 1.1 }],
});
const largeRoundTrip = normalizeCustomLevel(JSON.parse(JSON.stringify(largeLevel)) as CustomLevel);
if (JSON.stringify(largeRoundTrip) !== JSON.stringify(largeLevel)) throw new Error("Level-v2 metre serialization did not round-trip");
const largeLayoutFingerprint = environmentLayoutFingerprint("custom", largeLevel);
const changedLayoutFingerprint = environmentLayoutFingerprint("custom", {
  ...largeLevel,
  obstacles: largeLevel.obstacles.map((obstacle, index) => index === 0 ? { ...obstacle, x: obstacle.x + 0.1 } : obstacle),
});
if (largeLayoutFingerprint === changedLayoutFingerprint
  || !largeLayoutFingerprint.startsWith("custom:v2:fnv1a64-")
  || environmentLayoutFingerprint(2, largeLevel) !== "builtin:v7:lesson-2:fixed"
  || environmentLayoutFingerprint(5, largeLevel) !== "builtin:v8:lesson-5"
  || environmentLayoutFingerprint(6, largeLevel) !== "builtin:v7:lesson-6"
  || environmentLayoutFingerprint(7, largeLevel) !== "builtin:v8:lesson-7") {
  throw new Error("Policy environment identity did not distinguish physical level layouts");
}
const resizedLargeLevel = levelWithArena(largeLevel, { widthMeters: 5, heightMeters: 5 });
if (resizedLargeLevel.obstacles[0].width !== largeLevel.obstacles[0].width
  || resizedLargeLevel.robot.x !== largeLevel.robot.x) {
  throw new Error("Arena changes rescaled physical object geometry");
}
if (arenaLabel(largeLevel.arena) !== "8 × 5 m" || scaleBarMeters(largeLevel.arena) !== 1) {
  throw new Error("Arena metre labels are not truthful");
}

const viewportCases: [ArenaDimensions, { left: number; top: number; width: number; height: number }][] = [
  [{ widthMeters: 1, heightMeters: 1 }, { left: 350, top: 0, width: 900, height: 900 }],
  [{ widthMeters: 1.6, heightMeters: 1 }, { left: 80, top: 0, width: 1440, height: 900 }],
  [{ widthMeters: 5, heightMeters: 5 }, { left: 350, top: 0, width: 900, height: 900 }],
  [{ widthMeters: 8, heightMeters: 5 }, { left: 80, top: 0, width: 1440, height: 900 }],
  [{ widthMeters: 10, heightMeters: 5 }, { left: 0, top: 50, width: 1600, height: 800 }],
];
for (const [arena, expected] of viewportCases) {
  const viewport = fitArenaViewport(1600, 900, arena);
  for (const property of ["left", "top", "width", "height"] as const) {
    if (Math.abs(viewport[property] - expected[property]) > 1e-9) throw new Error(`${arenaLabel(arena)} fit-to-view changed ${property}`);
  }
  if (Math.abs(viewport.width / arena.widthMeters - viewport.height / arena.heightMeters) > 1e-12) {
    throw new Error(`${arenaLabel(arena)} used anisotropic projection`);
  }
  const physicalPoint = { x: arena.widthMeters * 0.73, y: arena.heightMeters * 0.41 };
  const canvasPoint = worldToCanvas(physicalPoint, arena, viewport.width, viewport.height);
  const restored = canvasToWorld(canvasPoint, arena, viewport.width, viewport.height);
  if (Math.hypot(restored.x - physicalPoint.x, restored.y - physicalPoint.y) > 1e-12) {
    throw new Error(`${arenaLabel(arena)} projection inverse did not round-trip`);
  }
}
const wideViewport = fitArenaViewport(960, 600, { widthMeters: 8, heightMeters: 5 });
if (wideViewport.left !== 0 || wideViewport.top !== 0 || wideViewport.width !== 960 || wideViewport.height !== 600) {
  throw new Error("An 8 × 5 m arena did not fill its exact 1.6:1 host without letterboxing");
}
for (const [stageWidth, stageHeight] of [[1326.4, 663.2], [1787.2, 893.6]]) {
  const desktopWideViewport = fitArenaViewport(stageWidth, stageHeight, { widthMeters: 10, heightMeters: 5 });
  if (Math.abs(desktopWideViewport.left) > 1e-9 || Math.abs(desktopWideViewport.top) > 1e-9
    || Math.abs(desktopWideViewport.width - stageWidth) > 1e-9 || Math.abs(desktopWideViewport.height - stageHeight) > 1e-9) {
    throw new Error("The 10 × 5 m Wide floor did not fill the fixed desktop 2:1 simulator stage");
  }
}
if (!footprintIntersectsArena({ shape: "circle", diameter: 0.1 }, { x: 7.95, y: 2.5, heading: 0 }, { widthMeters: 8, heightMeters: 5 })) {
  throw new Error("Large-arena wall contact did not use the configured physical boundary");
}
const largeBoundaryScan = scanLidar(4, 2.5, 0, [], 1, 10, Math.PI * 2, { widthMeters: 8, heightMeters: 5 });
if (Math.abs(largeBoundaryScan[0] - 0.4) > 1e-12) throw new Error("Lidar ignored the 8 m physical wall");
if (!arenaDimensionsEqual(replayArena({}), DEFAULT_ARENA) || !arenaDimensionsEqual(replayArena({ arena: largeLevel.arena }), largeLevel.arena)) {
  throw new Error("Replay arena migration did not preserve old and new recordings");
}

console.log("Arena passed");
