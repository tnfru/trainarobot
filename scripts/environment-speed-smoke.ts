// The simulation must not become slow: at least 2,000 steps per second in every arena size.
import { ARENA_PRESETS, arenaLabel } from "../lib/arena.ts";
import { DEFAULT_TRAINING_CONFIG, normalizeCustomLevel } from "../lib/config.ts";
import { RobotEnvironment } from "../lib/environment.ts";

const arenaBenchmarks: string[] = [];
for (const arena of ARENA_PRESETS.map(({ dimensions }) => dimensions)) {
  for (const scenario of [2, "custom"] as const) {
    const benchmarkLevel = normalizeCustomLevel({
      schemaVersion: 2,
      coordinateSpace: "meters",
      arena: { ...arena },
      robot: { x: 0.12, y: arena.heightMeters / 2 },
      goal: { x: arena.widthMeters - 0.12, y: arena.heightMeters / 2 },
      obstacles: [{ x: arena.widthMeters / 2, y: arena.heightMeters / 2 - 0.1, width: 0.12, height: 0.2 }],
    });
    const benchmarkEnvironment = new RobotEnvironment(scenario, () => 0.42, {
      arena,
      level: benchmarkLevel,
      training: DEFAULT_TRAINING_CONFIG,
    });
    let benchmarkObservation = benchmarkEnvironment.reset();
    const started = performance.now();
    const benchmarkSteps = 2_000;
    for (let step = 0; step < benchmarkSteps; step += 1) {
      const result = benchmarkEnvironment.step([0.22, 0.08]);
      benchmarkObservation = result.done ? benchmarkEnvironment.reset() : result.observation;
    }
    const elapsedSeconds = Math.max((performance.now() - started) / 1000, 0.001);
    const stepsPerSecond = Math.round(benchmarkSteps / elapsedSeconds);
    if (stepsPerSecond < 2_000 || benchmarkObservation.some((value) => !Number.isFinite(value))) {
      throw new Error(`${arenaLabel(arena)} ${scenario} performance regressed to ${stepsPerSecond} steps/s`);
    }
    arenaBenchmarks.push(`${arenaLabel(arena)} ${scenario}: ${stepsPerSecond.toLocaleString()} steps/s`);
  }
}

console.log(`Environment speed passed: ${arenaBenchmarks.join(" · ")}`);
