import { ARENA_PRESETS } from "../../lib/arena.ts";
import { LIDAR_RAY_OPTIONS, ROBOT_IDS, type RobotId } from "../../lib/robots.ts";
import type { ArenaDimensions } from "../../lib/types.ts";

export const WASM_BENCHMARK_SCHEMA_VERSION = 1 as const;
export const WASM_BENCHMARK_SEED = 0x5a17c0de;
export const WASM_BENCHMARK_WORKER_COUNTS = [1, 4, 8] as const;
export const WASM_BENCHMARK_RAY_COUNTS = LIDAR_RAY_OPTIONS;
export const WASM_BENCHMARK_ARENAS = ARENA_PRESETS.map(({ id, dimensions }) => ({
  id,
  arena: { ...dimensions },
}));

export type WasmBenchmarkWorkerCount = (typeof WASM_BENCHMARK_WORKER_COUNTS)[number];
export type WasmBenchmarkRayCount = (typeof WASM_BENCHMARK_RAY_COUNTS)[number];
export type WasmBenchmarkMovement = "static" | "moving";

export type WasmBenchmarkCase = {
  id: string;
  arenaId: string;
  arena: ArenaDimensions;
  robotId: RobotId;
  lidarRays: WasmBenchmarkRayCount;
  movement: WasmBenchmarkMovement;
  workerCount: WasmBenchmarkWorkerCount;
};

function caseId(
  arenaId: string,
  robotId: RobotId,
  lidarRays: WasmBenchmarkRayCount,
  movement: WasmBenchmarkMovement,
  workerCount: WasmBenchmarkWorkerCount,
) {
  return `${arenaId}-${robotId}-${lidarRays}r-${movement}-${workerCount}w`;
}

export function wasmBenchmarkCase(
  arenaId: string,
  arena: ArenaDimensions,
  robotId: RobotId,
  lidarRays: WasmBenchmarkRayCount,
  movement: WasmBenchmarkMovement,
  workerCount: WasmBenchmarkWorkerCount,
): WasmBenchmarkCase {
  return {
    id: caseId(arenaId, robotId, lidarRays, movement, workerCount),
    arenaId,
    arena: { ...arena },
    robotId,
    lidarRays,
    movement,
    workerCount,
  };
}

/** Full factorial coverage required by issue #1: 4 arenas x 5 robots x 4 ray counts x 2 mover modes x 3 worker counts. */
export const WASM_BENCHMARK_MATRIX: readonly WasmBenchmarkCase[] = WASM_BENCHMARK_ARENAS.flatMap(
  ({ id: arenaId, arena }) => ROBOT_IDS.flatMap((robotId) => WASM_BENCHMARK_RAY_COUNTS.flatMap(
    (lidarRays) => (["static", "moving"] as const).flatMap((movement) => WASM_BENCHMARK_WORKER_COUNTS.map(
      (workerCount) => wasmBenchmarkCase(arenaId, arena, robotId, lidarRays, movement, workerCount),
    )),
  )),
);

/** Declared before baseline measurement. These are the only production-migration throughput gate cases. */
export const WASM_PRODUCTION_GATE_CASES: readonly WasmBenchmarkCase[] = [
  wasmBenchmarkCase("compact", { widthMeters: 4, heightMeters: 2 }, "turtlebot4", 360, "static", 1),
  wasmBenchmarkCase("standard", { widthMeters: 6, heightMeters: 3 }, "picar-x", 360, "moving", 4),
  wasmBenchmarkCase("large", { widthMeters: 10, heightMeters: 5 }, "ugv-rover", 360, "moving", 8),
];

export function wasmBenchmarkSeed(caseValue: WasmBenchmarkCase, environmentId: number) {
  let hash = WASM_BENCHMARK_SEED;
  for (const character of `${caseValue.id}:${environmentId}`) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
