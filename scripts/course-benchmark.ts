// Measures one lesson's runs with the lesson metric on five seeds and checks every
// on-screen claim: it must hold on the lesson seed and on at least 4 of 5 seeds.
// Usage: node --experimental-strip-types scripts/course-benchmark.ts <slug> [--seeds=1337,17] [--browser=file.json]
// Writes experiments/course/<slug>/results.json and README.md. `--browser` adds the numbers
// the Playwright check (scripts/course-lesson-smoke.mjs) saw on the lesson seed. A lesson with
// `precomputed` also gets its data module (lib/course/lesson-data/<slug>.ts) and, with a frozen
// test, its lesson-seed policies (public/course/<slug>/<run>.policy.json).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";

import { checkpointArtifact } from "../lib/course/checkpoints.ts";
import { claimPasses } from "../lib/course/claims.ts";
import { frozenTestArtifact, runFrozenTest } from "../lib/course/frozen-test.ts";
import { compactProgress, type PrecomputedRun } from "../lib/course/lesson-data.ts";
import { lessonEngineFingerprint } from "../lib/course/engine-fingerprint.ts";
import { driveToGoal } from "../lib/course/goal-driver.ts";
import { controlValueLabel, runControlValue, type LessonDefinition, type LessonRunId, type MeasuredRunResult } from "../lib/course/lesson.ts";
import { lessonRunConfig } from "../lib/course/lesson-runs.ts";
import { lessonBySlug } from "../lib/course/registry.ts";
import { simulateRun, type SimulatedRun } from "../lib/course/run-simulation.ts";
import type { LeaderboardPolicyArtifact } from "../lib/leaderboard.ts";
import { epsilonAtStep } from "../lib/dqn.ts";
import { measureValueMap, VALUE_SNAPSHOTS_AT, valueMapSection, type ValueMapMeasurement } from "./course-benchmark-value-map.ts";
import { heldOutFloorKeys, trainingFloorKeys } from "./held-out-floors-proof.ts";

/** Tries of the scripted goal-reaching robot per seed and run (lib/course/goal-driver.ts). */
const GOAL_DRIVER_TRIES = 100;

type MeasuredRun = MeasuredRunResult & { seed: number; algorithmId: string; epsilonAtBudget: number | null; wallMs: number; goalDriverReturn: number; valueMap?: ValueMapMeasurement };
type BrowserRuns = { seed: number; runs: Partial<Record<LessonRunId, { successRate: number; seconds: number; frozenTest?: number }>> };

function option(name: string) {
  const prefix = `--${name}=`;
  return process.argv.slice(2).find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

const slug = process.argv.slice(2).find((argument) => !argument.startsWith("--"));
const lesson = slug ? lessonBySlug(slug) : null;
if (!lesson) {
  console.error(`Usage: course-benchmark.ts <slug>; unknown lesson "${slug ?? ""}"`);
  process.exit(2);
}
const seeds = option("seeds")?.split(",").map(Number) ?? [...new Set([lesson.seed, 17, 29, 47, 101, 1337])].slice(0, 5);
const browserPath = option("browser");
const browser: BrowserRuns | null = browserPath ? JSON.parse(readFileSync(browserPath, "utf8")) : null;
const outputDirectory = resolve(`experiments/course/${lesson.slug}`);

function controlValue(lessonDefinition: LessonDefinition, runId: LessonRunId) {
  const run = lessonDefinition.runs.find(({ id }) => id === runId)!;
  return runControlValue(lessonDefinition, run, lessonDefinition.control?.suggested ?? null);
}

/** Runs that train identically (Lesson 8's run A on every seed) are simulated once. */
const simulated = new Map<string, { result: SimulatedRun; wallMs: number }>();
const progressBySeed: Partial<Record<LessonRunId, Record<number, PrecomputedRun>>> = {};
const lessonSeedPolicies: Partial<Record<LessonRunId, LeaderboardPolicyArtifact>> = {};
/** Per seed: no test floor is among the floors any randomised run of the lesson can train on (a test on random floors only). */
const testFloorsDisjoint: Record<number, boolean> = {};

function measure(seed: number) {
  const runs = {} as Record<LessonRunId, MeasuredRun>;
  for (const run of lesson!.runs) {
    // A run with its own seed keeps it (Lesson 8's run A); the others train on the measured seed,
    // which in a seed lesson is the control's value.
    const runSeed = run.seed ?? seed;
    const value = lesson!.control?.parameter === "seed" ? runSeed : controlValue(lesson!, run.id);
    const config = lessonRunConfig(lesson!, run, value);
    const floors = run.floors ?? "fixed";
    const key = `${runSeed}:${run.sampleBudget}:${floors}:${JSON.stringify(run.level ?? null)}:${JSON.stringify(config)}`;
    const started = performance.now();
    const cached = simulated.get(key) ?? {
      result: simulateRun({
        scenario: lesson!.scenario,
        robotId: lesson!.robot,
        config,
        floors,
        level: run.level,
        seed: runSeed,
        sampleBudget: run.sampleBudget,
        ...(lesson!.valueMap ? { snapshotsAt: VALUE_SNAPSHOTS_AT } : {}),
      }),
      wallMs: 0,
    };
    if (!simulated.has(key)) simulated.set(key, { ...cached, wallMs: Math.round(performance.now() - started) });
    const { result } = cached;
    const valueMap = lesson!.valueMap ? measureValueMap(lesson!, config, result) : undefined;
    const artifact = lesson!.frozenTest ? checkpointArtifact(lesson!.scenario, config, result.policy, floors) : null;
    const frozenTest = artifact && lesson!.frozenTest ? runFrozenTest({ checkpoint: frozenTestArtifact(lesson!.frozenTest, artifact), seeds: lesson!.frozenTest.seeds, tries: lesson!.frozenTest.tries }).successRate : undefined;
    if (artifact && lesson!.frozenTest?.floors === "randomized" && floors === "randomized") {
      const trained = trainingFloorKeys(lesson!.scenario, lesson!.robot, config, runSeed, run.sampleBudget);
      testFloorsDisjoint[seed] = (testFloorsDisjoint[seed] ?? true) && heldOutFloorKeys(artifact).every((key) => !trained.has(key));
    }
    const kept = lesson!.precomputed === "every-seed" ? runSeed === seed : seed === lesson!.seed;
    if (kept) (progressBySeed[run.id] ??= {})[seed] = { progress: compactProgress(result), frozenTest: frozenTest ?? null };
    // The site serves only policies a speed-guard fallback can use: fixed settings, shown in the lesson.
    if (artifact && seed === lesson!.seed && run.settings !== null && !run.benchmarkOnly) lessonSeedPolicies[run.id] = artifact;
    runs[run.id] = {
      seed: runSeed,
      algorithmId: config.algorithmId,
      epsilonAtBudget: config.algorithmId === "dqn" ? epsilonAtStep(run.sampleBudget, config.exploration, config.explorationDecaySteps) : null,
      ...(frozenTest === undefined ? {} : { frozenTest }),
      controlValue: value,
      successRate: result.successRate,
      meanApproximateKl: result.meanApproximateKl,
      meanReward: result.meanReward,
      firstReward: result.firstReward,
      timeoutShare: result.timeoutShare,
      sigmaStart: result.sigmaStart,
      sigmaEnd: result.sigmaEnd,
      firstGoalTry: result.firstGoalTry,
      tries: result.tries,
      collisionShare: result.collisionShare,
      pathLength: result.pathLength,
      meanTurnRate: result.meanTurnRate,
      nearPayReturn: result.nearPayReturn,
      trailWobble: result.trailWobble,
      wallMs: simulated.get(key)!.wallMs,
      goalDriverReturn: driveToGoal(lesson!.scenario, lesson!.robot, config, seed, GOAL_DRIVER_TRIES, floors, run.level).meanReturn,
      ...(valueMap ? { values: valueMap.values, valueMap } : {}),
    };
    process.stderr.write(`COURSE ${lesson!.slug} seed=${runSeed} run=${run.id} value=${controlValueLabel(value)} frozen=${frozenTest?.toFixed(2) ?? "-"} success=${result.successRate.toFixed(2)} reward=${result.firstReward.toFixed(1)}->${result.meanReward.toFixed(1)} timeouts=${result.timeoutShare.toFixed(2)} sigma=${result.sigmaStart?.toFixed(3)}->${result.sigmaEnd?.toFixed(3)} wobble=${result.trailWobble.toFixed(4)} kl=${result.meanApproximateKl?.toExponential(2)} firstGoal=${result.firstGoalTry ?? "-"} tries=${result.tries} wallMs=${runs[run.id].wallMs}\n`);
  }
  return runs;
}

const measured = Object.fromEntries(seeds.map((seed) => [seed, measure(seed)])) as Record<number, Record<LessonRunId, MeasuredRun>>;
const evaluate = (claim: LessonDefinition["claims"][number]) => {
  // A claim about the seeds themselves holds or fails on all of them at once.
  if ("holdsAcrossSeeds" in claim) {
    const pass = claim.holdsAcrossSeeds(measured);
    return { text: claim.text, holds: null, count: pass ? seeds.length : 0, pass };
  }
  const holds = Object.fromEntries(seeds.map((seed) => [seed, claim.holds(measured[seed])]));
  const count = Object.values(holds).filter(Boolean).length;
  return { text: claim.text, holds, count, pass: claimPasses(holds, lesson.seed) };
};
const claims = lesson.claims.map(evaluate);
const gates = (lesson.gates ?? []).map(evaluate);
const claimRow = (claim: ReturnType<typeof evaluate>) => claim.holds === null
  ? `| ${claim.text} | ${seeds.map(() => "·").join(" | ")} | ${claim.pass ? "**yes** (across all seeds)" : "**NO** (across all seeds)"} |`
  : `| ${claim.text} | ${seeds.map((seed) => claim.holds[seed] ? "yes" : "no").join(" | ")} | ${claim.pass ? `**yes** (${claim.count}/${seeds.length})` : `**NO** (${claim.count}/${seeds.length})`} |`;
const engineFingerprint = lessonEngineFingerprint(lesson);

const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const kl = (value: number | null) => value === null ? "-" : value.toFixed(4);
const fixed = (value: number | null, digits: number) => value === null ? "-" : value.toFixed(digits);
const runIds = lesson.runs.map(({ id }) => id);
const runHeader = lesson.runs.map((run) => {
  if (lesson.control?.parameter === "seed") return `${run.label} (${run.seed ?? "the row's seed"})`;
  const value = controlValue(lesson, run.id);
  return value === null ? run.label : `${run.label} (${controlValueLabel(value)})`;
});
const lines = [
  `# Lesson ${lesson.number} · ${lesson.title} (\`${lesson.slug}\`)`,
  "",
  "Generated by `node --experimental-strip-types scripts/course-benchmark.ts " + lesson.slug + (browserPath ? " --browser=<file>" : "") + "`. Do not edit by hand.",
  "",
  "## Protocol",
  "",
  `- Scenario ${lesson.scenario}, robot \`${lesson.robot}\`, JS CPU ${[...new Set(lesson.runs.map((run) => measured[seeds[0]][run.id].algorithmId.toUpperCase()))].join(" and ")}, product defaults plus the lesson settings, fresh policy per run.`,
  ...lesson.runs.filter((run) => run.level).map(({ label, level }) => `- ${label} trains on its own fixed floor instead of scenario ${lesson.scenario}: ${level!.arena.widthMeters} x ${level!.arena.heightMeters} m, start (${level!.robot.x}, ${level!.robot.y}), goal (${level!.goal.x}, ${level!.goal.y}), ${level!.obstacles.length} obstacle${level!.obstacles.length === 1 ? "" : "s"}, the custom-level time limit.`),
  `- ${lesson.runs[0].sampleBudget.toLocaleString("en-US")} samples per run; each run stops exactly at its budget (\`lib/course/run-simulation.ts\` does what the trainer worker does).`,
  ...lesson.runs.filter((run) => run.benchmarkOnly).map((run) => `- ${run.label} is measured here only, never shown in the lesson: ${JSON.stringify(run.settings)}.`),
  `- Seeds ${seeds.join(", ")}; the lesson seed is ${lesson.seed}. A run seed fixes the policy initialisation and the floors (\`lib/trainer-seeds.ts\`).${lesson.runs.some((run) => run.seed !== undefined) ? ` ${lesson.runs.filter((run) => run.seed !== undefined).map((run) => `${run.label} always trains on seed ${run.seed}`).join("; ")}; every other run trains on the row's seed, the value of the lesson's seed control.` : ""}`,
  ...(lesson.frozenTest?.floors === "randomized"
    ? [`- Frozen test (\`lib/course/frozen-test.ts\`): the policy at the budget drives one try on each of ${lesson.frozenTest.seeds.length} held-out random floors (\`lib/course/held-out-floors.ts\`), whatever floors it trained on, no learning and no action noise (PPO mean). Disjoint: none of them is among every random floor a run of the lesson could meet within its budget on that seed (\`scripts/held-out-floors-proof.ts\`).`]
    : lesson.frozenTest ? [`- Frozen test (\`lib/course/frozen-test.ts\`): the policy at the budget drives ${lesson.frozenTest.tries} tries on each of the test floors ${lesson.frozenTest.seeds.join(", ")}, ${lesson.frozenTest.tries * lesson.frozenTest.seeds.length} tries in all, no learning and no action noise (PPO mean, DQN argmax).`] : []),
  `- Host: ${cpus().length} CPUs, load average ${loadavg()[0].toFixed(1)} when the benchmark finished. Run times are wall clock on that host.`,
  "- Success is the lesson metric: goals over the last 100 tries of the run. KL is the mean approximate KL of the run's PPO updates (the \"change per update\" meter).",
  `- Engine fingerprint \`${engineFingerprint}\`; \`scripts/course-run-smoke.ts\` fails when it no longer matches.`,
  "",
  "## Success",
  "",
  `| Seed | ${runHeader.join(" | ")} |`,
  `| ---: | ${runIds.map(() => "---:").join(" | ")} |`,
  ...seeds.map((seed) => `| ${seed} | ${runIds.map((id) => pct(measured[seed][id].successRate)).join(" | ")} |`),
  "",
  ...(lesson.frozenTest ? [
    "## Frozen test (goals per try)",
    "",
    `| Seed | ${runHeader.join(" | ")} |${Object.keys(testFloorsDisjoint).length ? " Test floors disjoint from training |" : ""}`,
    `| ---: | ${runIds.map(() => "---:").join(" | ")} |${Object.keys(testFloorsDisjoint).length ? " :---: |" : ""}`,
    ...seeds.map((seed) => `| ${seed} | ${runIds.map((id) => pct(measured[seed][id].frozenTest ?? Number.NaN)).join(" | ")} |${seed in testFloorsDisjoint ? ` ${testFloorsDisjoint[seed] ? "yes" : "**NO**"} |` : ""}`),
    "",
    ...(runIds.some((id) => measured[seeds[0]][id].epsilonAtBudget !== null) ? [`DQN's ε at the budget: ${runIds.flatMap((id) => measured[seeds[0]][id].epsilonAtBudget === null ? [] : [measured[seeds[0]][id].epsilonAtBudget!.toFixed(3)]).join(", ")}; its training success includes those random picks, the frozen test does not.`, ""] : []),
  ] : []),
  "## Change per update (mean approximate KL)",
  "",
  `| Seed | ${runHeader.join(" | ")} |`,
  `| ---: | ${runIds.map(() => "---:").join(" | ")} |`,
  ...seeds.map((seed) => `| ${seed} | ${runIds.map((id) => kl(measured[seed][id].meanApproximateKl)).join(" | ")} |`),
  "",
  "## Reward per try (first 100 tries → last 100 tries)",
  "",
  `| Seed | ${runHeader.join(" | ")} |`,
  `| ---: | ${runIds.map(() => "---:").join(" | ")} |`,
  ...seeds.map((seed) => `| ${seed} | ${runIds.map((id) => `${fixed(measured[seed][id].firstReward, 1)} → ${fixed(measured[seed][id].meanReward, 1)}`).join(" | ")} |`),
  "",
  "## Exploration σ (after the first update → after the last update) and trail wobble",
  "",
  "Wobble is the mean |change of the turn per step| in radians over the last 20 tries, the trails the fan shows.",
  "",
  `| Seed | ${runHeader.join(" | ")} |`,
  `| ---: | ${runIds.map(() => "---:").join(" | ")} |`,
  ...seeds.map((seed) => `| ${seed} | ${runIds.map((id) => `σ ${fixed(measured[seed][id].sigmaStart, 3)} → ${fixed(measured[seed][id].sigmaEnd, 3)}, wobble ${fixed(measured[seed][id].trailWobble, 4)}`).join(" | ")} |`),
  "",
  "## Behaviour of the last 100 tries",
  "",
  `Path length per try, mean |turn rate|, time-limit endings, and the near-pay points per try (+(1 − distance / arena diagonal) per step, ending terms excluded). "Goal robot" is what a scripted robot that drives straight to the goal earns under the run's own reward (${GOAL_DRIVER_TRIES} tries, \`lib/course/goal-driver.ts\`).`,
  "",
  `| Seed | ${runHeader.join(" | ")} |`,
  `| ---: | ${runIds.map(() => "---:").join(" | ")} |`,
  ...seeds.map((seed) => `| ${seed} | ${runIds.map((id) => {
    const run = measured[seed][id];
    return `${run.pathLength.toFixed(2)} m, ${run.meanTurnRate.toFixed(2)} rad/s, ${pct(run.timeoutShare)} time-outs, near-pay ${run.nearPayReturn.toFixed(1)}; goal robot ${run.goalDriverReturn.toFixed(1)}`;
  }).join(" | ")} |`),
  "",
  "## Tries, first goal, wall collisions, Node run time",
  "",
  `| Seed | ${runHeader.join(" | ")} |`,
  `| ---: | ${runIds.map(() => "---:").join(" | ")} |`,
  ...seeds.map((seed) => `| ${seed} | ${runIds.map((id) => {
    const run = measured[seed][id];
    return `${run.tries} tries, first goal ${run.firstGoalTry === null ? "-" : `try ${run.firstGoalTry}`}, ${pct(run.collisionShare)}, ${(run.wallMs / 1000).toFixed(1)} s`;
  }).join(" | ")} |`),
  "",
  ...(lesson.valueMap ? lesson.runs.flatMap((run) => valueMapSection(seeds, Object.fromEntries(seeds.map((seed) => [seed, measured[seed][run.id].valueMap!])))) : []),
  "## On-screen claims",
  "",
  `| Claim | ${seeds.join(" | ")} | Holds |`,
  `| --- | ${seeds.map(() => ":---:").join(" | ")} | :---: |`,
  ...claims.map(claimRow),
  "",
  ...(gates.length ? [
    "## Gated claims",
    "",
    "Claims the issue asked for that the copy does not make; a claim moves on screen only once it holds on the lesson seed and on at least 4 of 5 seeds.",
    "",
    `| Claim | ${seeds.join(" | ")} | Holds |`,
    `| --- | ${seeds.map(() => ":---:").join(" | ")} | :---: |`,
    ...gates.map(claimRow),
    "",
  ] : []),
];
if (browser) {
  lines.push(
    `## Browser, seed ${browser.seed} (Playwright, headless Chromium)`,
    "",
    `| Run | Browser success | Node success |${lesson.frozenTest ? " Browser test | Node test |" : ""} Browser run time |`,
    `| --- | ---: | ---: |${lesson.frozenTest ? " ---: | ---: |" : ""} ---: |`,
    ...runIds.filter((id) => browser.runs[id]).map((id) => {
      const run = browser.runs[id]!;
      const test = lesson.frozenTest ? ` ${pct(run.frozenTest ?? Number.NaN)} | ${pct(measured[browser.seed]?.[id]?.frozenTest ?? Number.NaN)} |` : "";
      return `| ${lesson.runs.find((entry) => entry.id === id)!.label} | ${pct(run.successRate)} | ${pct(measured[browser.seed]?.[id]?.successRate ?? Number.NaN)} |${test} ${run.seconds.toFixed(1)} s |`;
    }),
    "",
  );
}

// Hand-written findings next to the generated numbers: what the measurements mean.
const notesPath = resolve(outputDirectory, "notes.md");
if (existsSync(notesPath)) lines.push("## Notes", "", `Hand-written in \`experiments/course/${lesson.slug}/notes.md\`; the numbers above are generated.`, "", readFileSync(notesPath, "utf8").trim(), "");

mkdirSync(outputDirectory, { recursive: true });
writeFileSync(resolve(outputDirectory, "results.json"), `${JSON.stringify({
  slug: lesson.slug,
  seeds,
  engineFingerprint,
  runs: measured,
  claims,
  gates,
  testFloorsDisjoint,
  browser,
}, null, 2)}\n`);
writeFileSync(resolve(outputDirectory, "README.md"), `${lines.join("\n")}`);
if (lesson.precomputed) {
  const dataPath = resolve(`lib/course/lesson-data/${lesson.slug}.ts`);
  writeFileSync(dataPath, [
    `// Generated by \`node --experimental-strip-types scripts/course-benchmark.ts ${lesson.slug}\`. Do not edit by hand.`,
    "import type { LessonData } from \"../lesson-data.ts\";",
    "",
    `export const LESSON_DATA: LessonData = ${JSON.stringify({ slug: lesson.slug, engineFingerprint, runs: progressBySeed })};`,
    "",
  ].join("\n"));
  console.log(`COURSE_DATA_WRITTEN ${dataPath}`);
  const policyDirectory = resolve(`public/course/${lesson.slug}`);
  for (const [runId, artifact] of Object.entries(lessonSeedPolicies)) {
    mkdirSync(policyDirectory, { recursive: true });
    writeFileSync(resolve(policyDirectory, `${runId}.policy.json`), `${JSON.stringify(artifact)}\n`);
  }
}
console.log(`COURSE_BENCHMARK_WRITTEN ${outputDirectory}`);
const overlapping = Object.entries(testFloorsDisjoint).filter(([, disjoint]) => !disjoint).map(([seed]) => seed);
if (overlapping.length) {
  console.error(`Test floors shared with training on seeds ${overlapping.join(", ")}`);
  process.exit(1);
}
const failed = claims.filter((claim) => !claim.pass);
if (failed.length) {
  console.error(`Claims that do not hold: ${failed.map((claim) => claim.text).join("; ")}`);
  process.exit(1);
}
