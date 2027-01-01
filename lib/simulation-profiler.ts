export const SIMULATION_PROFILE_METRICS = [
  "moverInterpolation",
  "collisionPhysics",
  "lidar",
  "observationAssembly",
  "environmentStep",
  "environmentReset",
  "environmentFrame",
] as const;

export type SimulationProfileMetric = typeof SIMULATION_PROFILE_METRICS[number];

type SimulationProfileValues = Record<SimulationProfileMetric, number>;

export type SimulationProfileSnapshot = {
  durationsMs: SimulationProfileValues;
  counts: SimulationProfileValues;
};

function emptyValues(): SimulationProfileValues {
  return {
    moverInterpolation: 0,
    collisionPhysics: 0,
    lidar: 0,
    observationAssembly: 0,
    environmentStep: 0,
    environmentReset: 0,
    environmentFrame: 0,
  };
}

export function simulationProfileDelta(
  current: SimulationProfileSnapshot,
  baseline: SimulationProfileSnapshot,
): SimulationProfileSnapshot {
  const durationsMs = emptyValues();
  const counts = emptyValues();
  for (const metric of SIMULATION_PROFILE_METRICS) {
    durationsMs[metric] = current.durationsMs[metric] - baseline.durationsMs[metric];
    counts[metric] = current.counts[metric] - baseline.counts[metric];
  }
  return { durationsMs, counts };
}

/** Opt-in wall-clock accumulator for simulation benchmark attribution. */
export class SimulationProfiler {
  private readonly durationsMs = emptyValues();
  private readonly counts = emptyValues();
  private readonly now: () => number;

  constructor(now: () => number = () => performance.now()) {
    this.now = now;
  }

  start() {
    return this.now();
  }

  durationMs(metric: SimulationProfileMetric) {
    return this.durationsMs[metric];
  }

  finish(metric: SimulationProfileMetric, startedAt: number, excludedDurationMs = 0) {
    this.durationsMs[metric] += Math.max(0, this.now() - startedAt - excludedDurationMs);
    this.counts[metric] += 1;
  }

  snapshot(): SimulationProfileSnapshot {
    return {
      durationsMs: { ...this.durationsMs },
      counts: { ...this.counts },
    };
  }

  deltaSince(baseline: SimulationProfileSnapshot) {
    return simulationProfileDelta(this.snapshot(), baseline);
  }

  reset() {
    for (const metric of SIMULATION_PROFILE_METRICS) {
      this.durationsMs[metric] = 0;
      this.counts[metric] = 0;
    }
  }
}
