import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_ARENA } from "../lib/arena.ts";
import { DEFAULT_CUSTOM_LEVEL } from "../lib/config.ts";
import { RobotEnvironment, maxEpisodeStepsForArena } from "../lib/environment.ts";
import { environmentLayoutFingerprint } from "../lib/environment-identity.ts";
import { officeLayout } from "../lib/office-layout.ts";
import {
  OFFICE_HELD_OUT_EVALUATION_SEEDS,
  officeSeedDomain,
  officeTrainingLayoutSeed,
} from "../lib/office-seeds.ts";
import { getRobotProfile } from "../lib/robots.ts";
import type { Point } from "../lib/types.ts";

const profile = getRobotProfile("turtlebot3");
const trainingSeed = officeTrainingLayoutSeed(1_337, 0);
const memorizedRoute = officeLayout(5, DEFAULT_ARENA, profile, trainingSeed).route;
const maximumSteps = maxEpisodeStepsForArena(DEFAULT_ARENA, 540);

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

function inverseTanh(value: number) {
  const bounded = clamp(value, -0.94, 0.94);
  return 0.5 * Math.log((1 + bounded) / (1 - bounded));
}

function fixedRouteAction(environment: RobotEnvironment, waypoint: Point) {
  const distance = Math.hypot(waypoint.x - environment.x, waypoint.y - environment.y);
  const targetHeading = Math.atan2(waypoint.y - environment.y, waypoint.x - environment.x);
  const headingError = Math.atan2(
    Math.sin(targetHeading - environment.heading),
    Math.cos(targetHeading - environment.heading),
  );
  const angularFraction = clamp(headingError * 1.5, -0.94, 0.94);
  const distanceFraction = Math.min(0.9, Math.max(0.18, distance / 0.35));
  const linearFraction = Math.abs(headingError) > 0.55
    ? 0.05
    : distanceFraction * (1 - Math.min(0.8, Math.abs(headingError)));
  return [inverseTanh(linearFraction), inverseTanh(angularFraction)];
}

function runMemorizedRoute(seed: number) {
  const environment = new RobotEnvironment(5, () => 0.5, {
    arena: DEFAULT_ARENA,
    robotProfile: profile,
    officeSeedStream: "fixed",
    officeLayoutSeed: seed,
    seed: 1,
  });
  let waypointIndex = 1;
  for (let step = 1; step <= maximumSteps; step += 1) {
    let waypoint = memorizedRoute[Math.min(waypointIndex, memorizedRoute.length - 1)];
    if (Math.hypot(waypoint.x - environment.x, waypoint.y - environment.y) < 0.08
      && waypointIndex < memorizedRoute.length - 1) {
      waypointIndex += 1;
      waypoint = memorizedRoute[waypointIndex];
    }
    const result = environment.step(fixedRouteAction(environment, waypoint));
    if (result.done) return { success: result.success, reason: result.reason, steps: step };
  }
  return { success: false, reason: "timeout" as const, steps: maximumSteps };
}

function summarize(seeds: readonly number[]) {
  const runs = seeds.map((seed) => ({ seed, domain: officeSeedDomain(seed), ...runMemorizedRoute(seed) }));
  const successes = runs.filter((run) => run.success);
  return {
    episodes: runs.length,
    successes: successes.length,
    successRate: successes.length / runs.length,
    meanSteps: runs.reduce((sum, run) => sum + run.steps, 0) / runs.length,
    reasons: Object.fromEntries(["goal", "collision", "timeout"].map((reason) => [
      reason,
      runs.filter((run) => run.reason === reason).length,
    ])),
    runs,
  };
}

const trainingLayouts = Array.from({ length: 12 }, () => trainingSeed);
const heldOutLayouts = OFFICE_HELD_OUT_EVALUATION_SEEDS;
const result = {
  kind: "office-fixed-layout-memorization-check",
  environmentIdentity: environmentLayoutFingerprint(5, DEFAULT_CUSTOM_LEVEL),
  arena: DEFAULT_ARENA,
  robotId: profile.id,
  controller: {
    kind: "fixed-world-route-follower",
    note: "Diagnostic memorization baseline, not PPO and not a navigation-quality benchmark.",
    trainingSeed,
    memorizedWaypoints: memorizedRoute.length,
  },
  trainLayout: summarize(trainingLayouts),
  heldOutLayouts: summarize(heldOutLayouts),
  heldOutDistribution: {
    seeds: heldOutLayouts.length,
    families: [...new Set(heldOutLayouts.map((seed) => officeLayout(5, DEFAULT_ARENA, profile, seed).family))].sort(),
    uniqueLayouts: new Set(heldOutLayouts.map((seed) => JSON.stringify(officeLayout(5, DEFAULT_ARENA, profile, seed)))).size,
  },
};

const outputIndex = process.argv.indexOf("--output");
if (outputIndex >= 0) {
  const output = process.argv[outputIndex + 1];
  if (!output) throw new Error("--output requires a file path");
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, "utf8");
}
console.log(JSON.stringify(result, null, 2));
