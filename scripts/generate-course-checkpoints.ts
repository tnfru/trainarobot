// Trains the bundled course checkpoints with the course's own run (scripts' twin of the
// browser's JS CPU trainer, lib/course/run-simulation.ts) and writes them to public/checkpoints,
// with their provenance manifest in experiments/course/checkpoints (not served). Per floor it
// trains a few candidate seeds, keeps the one with the best frozen test on selection seeds,
// then measures it on the lesson seeds. Every run regenerates all checkpoints and writes
// nothing until all are measured, so the manifest always describes exactly the shipped files.
// Usage: node --experimental-strip-types scripts/generate-course-checkpoints.ts [--output-dir=/tmp/x]
// Writing public/checkpoints needs a clean worktree, so `sourceRevision` names the exact source.
// Afterwards copy each printed demo seed into COURSE_CHECKPOINTS (lib/course/checkpoints.ts).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

import { checkpointArtifact, COURSE_CHECKPOINTS, COURSE_TEST_SEEDS, type CourseCheckpointId } from "../lib/course/checkpoints.ts";
import { CHECKPOINT_PROTOCOL } from "./course-checkpoint-protocol.ts";
import { frozenTries, runFrozenTest } from "../lib/course/frozen-test.ts";
import { courseRunConfig } from "../lib/course/run-config.ts";
import { simulateRun } from "../lib/course/run-simulation.ts";

const REPOSITORY = fileURLToPath(new URL("../", import.meta.url));
const PUBLIC_DIRECTORY = resolve(REPOSITORY, "public");
const PRODUCTION_DIRECTORY = resolve(PUBLIC_DIRECTORY, "checkpoints");
const PRODUCTION_MANIFEST = resolve(REPOSITORY, "experiments/course/checkpoints/manifest.json");

function option(name: string) {
  const prefix = `--${name}=`;
  return process.argv.slice(2).find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

const ids = Object.keys(COURSE_CHECKPOINTS) as CourseCheckpointId[];
const outputDirectory = resolve(option("output-dir") ?? PRODUCTION_DIRECTORY);
const production = outputDirectory === PRODUCTION_DIRECTORY;
// A trial run must never land where the site serves it: its manifest names the commit and host.
const insidePublic = (path: string) => {
  const fromPublic = relative(PUBLIC_DIRECTORY, path);
  return fromPublic !== ".." && !fromPublic.startsWith(`..${sep}`) && !isAbsolute(fromPublic);
};
if (!production && insidePublic(outputDirectory)) throw new Error(`A trial run must write outside public/ (got ${outputDirectory})`);
const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: REPOSITORY, encoding: "utf8" }).trim();
if (production && dirty) throw new Error("Writing public/checkpoints needs a clean worktree so sourceRevision is reproducible");
const sourceRevision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPOSITORY, encoding: "utf8" }).trim();
const training = courseRunConfig({ algorithmId: "ppo" }, "turtlebot3");

/** The first floor whose first tries all reach the goal: the landing shows a success right away. */
function demoSeed(checkpoint: ReturnType<typeof checkpointArtifact>) {
  for (let seed = 1; seed <= CHECKPOINT_PROTOCOL.demoSearchSeeds; seed += 1) {
    const tries = frozenTries(checkpoint, seed);
    const outcomes = Array.from({ length: CHECKPOINT_PROTOCOL.demoGoalsInARow }, () => tries.next());
    if (outcomes.every(({ success }) => success)) return { seed, steps: outcomes.map(({ steps }) => steps) };
  }
  throw new Error(`No demo floor among ${CHECKPOINT_PROTOCOL.demoSearchSeeds} seeds starts with ${CHECKPOINT_PROTOCOL.demoGoalsInARow} goals`);
}

const manifestPath = production ? PRODUCTION_MANIFEST : resolve(outputDirectory, "manifest.json");
const checkpoints: Record<string, unknown> = {};
const assets: { path: string; json: string }[] = [];

for (const id of ids) {
  const { level } = COURSE_CHECKPOINTS[id];
  const { trainingSamples, candidateSeeds } = CHECKPOINT_PROTOCOL.floors[id];
  let best: { seed: number; successRate: number; artifact: ReturnType<typeof checkpointArtifact> } | null = null;
  const candidates = [];
  for (const seed of candidateSeeds) {
    const started = performance.now();
    const run = simulateRun({ scenario: level, robotId: "turtlebot3", config: training, seed, sampleBudget: trainingSamples });
    const artifact = checkpointArtifact(level, training, run.policy);
    const selection = runFrozenTest({ checkpoint: artifact, seeds: CHECKPOINT_PROTOCOL.selectionSeeds, tries: CHECKPOINT_PROTOCOL.selectionTries });
    const wallMs = Math.round(performance.now() - started);
    candidates.push({ seed, trainingSuccessRate: run.successRate, selectionSuccessRate: selection.successRate, wallMs });
    process.stderr.write(`CHECKPOINT ${id} seed=${seed} training=${run.successRate.toFixed(2)} selection=${selection.successRate.toFixed(3)} wallMs=${wallMs}\n`);
    if (!best || selection.successRate > best.successRate) best = { seed, successRate: selection.successRate, artifact };
  }
  const chosen = best!;
  const test = runFrozenTest({ checkpoint: chosen.artifact, seeds: COURSE_TEST_SEEDS, tries: CHECKPOINT_PROTOCOL.testTries });
  const demo = demoSeed(chosen.artifact);
  const assetJson = `${JSON.stringify(chosen.artifact)}\n`;
  assets.push({ path: resolve(outputDirectory, `${id}.policy.json`), json: assetJson });
  checkpoints[id] = {
    level,
    asset: COURSE_CHECKPOINTS[id].path,
    assetSha256: createHash("sha256").update(assetJson).digest("hex"),
    trainingSamples,
    trainingSeed: chosen.seed,
    candidates,
    test: {
      seeds: COURSE_TEST_SEEDS,
      triesPerSeed: CHECKPOINT_PROTOCOL.testTries,
      goals: test.goals,
      tries: test.tries,
      successRate: test.successRate,
      goalsPerSeed: Object.fromEntries(test.seeds.map(({ seed, goals }) => [seed, goals])),
    },
    demo,
  };
  console.log(`CHECKPOINT ${id} seed=${chosen.seed} test=${test.goals}/${test.tries} demoSeed=${demo.seed}`);
}

mkdirSync(outputDirectory, { recursive: true });
mkdirSync(resolve(manifestPath, ".."), { recursive: true });
for (const asset of assets) writeFileSync(asset.path, asset.json);
writeFileSync(manifestPath, `${JSON.stringify({
  schemaVersion: 1,
  generator: "scripts/generate-course-checkpoints.ts",
  sourceRevision,
  runtime: { node: process.version, platform: process.platform, architecture: process.arch },
  protocol: CHECKPOINT_PROTOCOL,
  training,
  checkpoints,
}, null, 2)}\n`);
