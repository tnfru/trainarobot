// The bundled course checkpoints still fit the simulator: each file is the one the manifest
// names, the frozen test reproduces the manifest's numbers on the lesson seeds, the demo floor
// starts with goals, and a stale or foreign artifact is refused instead of migrated.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { COURSE_CHECKPOINTS, COURSE_TEST_SEEDS, validateCourseCheckpoint, type CourseCheckpointId } from "../lib/course/checkpoints.ts";
import { frozenTries, runFrozenTest } from "../lib/course/frozen-test.ts";
import { courseRunConfig } from "../lib/course/run-config.ts";
import { validateLeaderboardPolicyArtifact } from "../lib/leaderboard.ts";
import { CHECKPOINT_PROTOCOL } from "./course-checkpoint-protocol.ts";

const read = (path: string) => readFileSync(new URL(`../public${path}`, import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../experiments/course/checkpoints/manifest.json", import.meta.url), "utf8"));
assert.deepEqual(manifest.protocol, JSON.parse(JSON.stringify(CHECKPOINT_PROTOCOL)), "the manifest was written with another protocol: regenerate");
assert.deepEqual(Object.keys(manifest.checkpoints).sort(), Object.keys(COURSE_CHECKPOINTS).sort(), "the manifest describes exactly the bundled checkpoints");
assert.deepEqual(manifest.training, JSON.parse(JSON.stringify(courseRunConfig({ algorithmId: "ppo" }, "turtlebot3"))), "the checkpoints were trained with another course config: regenerate");

for (const id of Object.keys(COURSE_CHECKPOINTS) as CourseCheckpointId[]) {
  const entry = manifest.checkpoints[id];
  assert.ok(entry, `the manifest has no ${id} checkpoint`);
  const text = read(COURSE_CHECKPOINTS[id].path);
  assert.equal(createHash("sha256").update(text).digest("hex"), entry.assetSha256, `${id}: the file is not the one the manifest measured`);
  const checkpoint = validateCourseCheckpoint(JSON.parse(text), id);
  assert.ok(checkpoint, `${id}: the bundled checkpoint no longer fits this simulator: regenerate it`);

  // Stale assets are refused, never migrated (closed PR #15's rule).
  const raw = JSON.parse(text);
  const variants: [string, (value: typeof raw) => void][] = [
    ["an older settings schema", (value) => { value.settings.schemaVersion = 2; }],
    ["another floor", (value) => { value.environment.level = id === "open-mat" ? 2 : 1; }],
    ["another arena", (value) => { value.environment.arena.widthMeters = 8; }],
    ["another layout fingerprint", (value) => { value.environment.layoutFingerprint = "builtin:v1:lesson-1:fixed"; }],
    ["another observation size", (value) => { value.policy.metadata.observationSize += 1; }],
    ["a missing layer", (value) => { value.policy.layers.pop(); }],
    ["an unknown field", (value) => { value.extra = true; }],
  ];
  for (const [label, change] of variants) {
    const copy = JSON.parse(text);
    change(copy);
    assert.equal(validateCourseCheckpoint(copy, id), null, `${id}: ${label} must be refused`);
  }
  // The refusal comes from the shared validator, not a course-only pre-check.
  const older = JSON.parse(text);
  older.settings.schemaVersion = 2;
  assert.equal(validateLeaderboardPolicyArtifact(older), null, `${id}: an older settings schema is refused`);
  assert.equal(validateCourseCheckpoint(JSON.parse(text), id === "open-mat" ? "stone-garden" : "open-mat"), null, `${id}: a checkpoint must not stand in for another floor`);

  const test = runFrozenTest({ checkpoint, seeds: COURSE_TEST_SEEDS, tries: CHECKPOINT_PROTOCOL.testTries });
  assert.deepEqual(
    Object.fromEntries(test.seeds.map(({ seed, goals }) => [seed, goals])),
    entry.test.goalsPerSeed,
    `${id}: the frozen test no longer reproduces the manifest (the simulator changed): regenerate the checkpoints`,
  );

  assert.equal(COURSE_CHECKPOINTS[id].demoSeed, entry.demo.seed, `${id}: copy the manifest's demo seed into COURSE_CHECKPOINTS`);
  const demo = frozenTries(checkpoint, COURSE_CHECKPOINTS[id].demoSeed);
  const demoTries = Array.from({ length: CHECKPOINT_PROTOCOL.demoGoalsInARow }, () => demo.next());
  assert.ok(demoTries.every(({ success }) => success), `${id}: the demo floor must start with ${CHECKPOINT_PROTOCOL.demoGoalsInARow} goals`);
  console.log(`CHECKPOINT ${id} frozen test ${test.goals}/${test.tries} (${Math.round(test.successRate * 100)} %) on seeds ${COURSE_TEST_SEEDS.join(",")} · demo seed ${COURSE_CHECKPOINTS[id].demoSeed}`);
}

console.log("course checkpoint smoke passed");
