// Lesson 6 (#33): the value map's synthetic observations, the map of a PPO critic and of a
// DQN Q-network, the routes, the dragged goal, and the lesson's grading and copy.
import assert from "node:assert/strict";

import { lessonRunConfig } from "../lib/course/lesson-runs.ts";
import type { LessonStep } from "../lib/course/lesson.ts";
import { barelyApart, darkestNextToGoal, valueMapLesson, valueOutcome } from "../lib/course/lessons/value-map.ts";
import { lessonBySlug } from "../lib/course/registry.ts";
import { courseRunConfig } from "../lib/course/run-config.ts";
import { ROUTE_COLUMNS, ROUTE_ROWS, routes, routeStarts } from "../lib/course/routes.ts";
import { simulateRun } from "../lib/course/run-simulation.ts";
import {
  createValueProbe,
  dragGoalTo,
  VALUE_MAP_COLUMNS,
  VALUE_MAP_GOAL,
  VALUE_MAP_ROWS,
  valueLevel,
  valueMap,
  valueMapCells,
  valueMapSummary,
  valueText,
} from "../lib/course/value-map.ts";

const lesson = valueMapLesson;
const config = lessonRunConfig(lesson, lesson.runs[0], null);

// 1. The grid: one synthetic try start per free cell, facing the goal, speeds 0, full time.
const probe = createValueProbe(lesson.scenario, lesson.robot, config);
const grid = valueMapCells(probe, VALUE_MAP_GOAL);
assert.equal(grid.cells.length, VALUE_MAP_COLUMNS * VALUE_MAP_ROWS);
const blocked = grid.cells.filter((cell) => cell.observation === null);
assert.ok(blocked.length > 0 && blocked.length < 20, `Stone garden's three blocks cover a few cells, saw ${blocked.length}`);
// The TurtleBot 3 is about 21 cm across, so a cell centre closer than that to a block or a wall is blocked.
assert.ok(blocked.every((cell) => cell.blockDistance < 0.15 || cell.x < 0.15 || cell.y < 0.15 || cell.x > 5.85 || cell.y > 2.85), "a blocked cell touches a block or a wall");
for (const cell of grid.cells.filter((entry) => entry.observation)) {
  const observation = cell.observation!;
  const [sine, cosine, linear, angular, timeLeft] = observation.slice(-5);
  if (cell.goalDistance > 0.01) assert.ok(Math.abs(sine) < 1e-9 && Math.abs(cosine - 1) < 1e-9, "the robot faces the goal");
  assert.deepEqual([linear, angular, timeLeft], [0, 0, 1], "speeds 0, full time left");
}
// The same cell gives the same observation, whatever was probed before: no random numbers, no history.
assert.deepEqual(valueMapCells(probe, VALUE_MAP_GOAL), grid);

// 2. A PPO critic: a short trained run, its map, and the summary the verdict quotes.
const short = simulateRun({ scenario: lesson.scenario, robotId: lesson.robot, config, seed: lesson.seed, sampleBudget: 2_048, snapshotsAt: [0] });
assert.equal(short.snapshots[0].samples, 0, "the start snapshot is the fresh critic");
assert.equal(short.value.readout, "critic");
const map = valueMap(short.value, grid);
assert.equal(map.values.filter((value) => value === null).length, blocked.length);
assert.equal(map.maximum, Math.max(...map.values.filter((value): value is number => value !== null)));
assert.equal(map.values[map.darkest], map.minimum);
const summary = valueMapSummary(valueMap(short.snapshots[0].value, grid), map, grid);
assert.deepEqual(summary.end, { minimum: map.minimum, maximum: map.maximum, brightestGoalDistance: grid.cells[map.brightest].goalDistance, darkestGoalDistance: grid.cells[map.darkest].goalDistance });
// Snapshots at sample counts change nothing: the run without them ends in the same state.
assert.equal(simulateRun({ scenario: lesson.scenario, robotId: lesson.robot, config, seed: lesson.seed, sampleBudget: 2_048 }).policyStateFingerprint, short.policyStateFingerprint);

// 3. A DQN Q-network reads as max Q on the same grid.
const dqnConfig = courseRunConfig({ algorithmId: "dqn" }, lesson.robot);
const dqn = simulateRun({ scenario: lesson.scenario, robotId: lesson.robot, config: dqnConfig, seed: lesson.seed, sampleBudget: 2_048 });
assert.equal(dqn.value.readout, "max-q");
const dqnGrid = valueMapCells(createValueProbe(lesson.scenario, lesson.robot, dqnConfig), VALUE_MAP_GOAL);
assert.ok(valueMap(dqn.value, dqnGrid).values.some((value) => value !== null && Number.isFinite(value)));

// 4. Routes: 12 starts on free cells, 3 s each at most, the same lines twice; DQN drives too.
const starts = routeStarts(grid);
assert.equal(starts.length, ROUTE_COLUMNS * ROUTE_ROWS);
const lines = routes(short.policy, probe, grid);
assert.equal(lines.length, 12);
assert.ok(lines.every((route) => route.points.length >= 2 && route.points.length <= 39), "at most 38 steps of 80 ms");
assert.deepEqual(routes(short.policy, probe, grid), lines, "routes are deterministic");
assert.equal(routes(dqn.policy, createValueProbe(lesson.scenario, lesson.robot, dqnConfig), dqnGrid).length, 12);
// Driving the routes leaves the map as it was.
assert.deepEqual(valueMapCells(probe, VALUE_MAP_GOAL), grid);

// 5. The dragged goal stays inside the goal margin and off the blocks.
const corner = dragGoalTo(probe, { x: -3, y: 99 })!;
assert.ok(corner.x > 0.1 && corner.y < 2.9, "clamped inside the floor");
const block = probe.environment.frame().obstacles[0];
assert.equal(dragGoalTo(probe, { x: block.x + block.width / 2, y: block.y + block.height / 2 }), null, "a goal on a block is refused");
const moved = valueMapCells(probe, dragGoalTo(probe, { x: 0.5, y: 1.5 })!);
assert.notDeepEqual(moved.cells.map((cell) => cell.observation), grid.cells.map((cell) => cell.observation), "a new goal gives new observations");

// 6. The colour scale is fixed: 0 is darkest, `VALUE_SCALE` brightest, outside clamped.
assert.equal(valueLevel(-4), 0);
assert.equal(valueLevel(2), 0.5);
assert.equal(valueLevel(50), 1);
assert.equal(valueText(-0.03), "0.0");
assert.equal(valueText(3.76), "3.8");

// 7. Grading and copy on the learner's own numbers.
const seed42 = { start: { minimum: -0.68, maximum: 0.06 }, end: { minimum: 0.72, maximum: 3.81, brightestGoalDistance: 5.4, darkestGoalDistance: 0.2 } };
assert.equal(valueOutcome(seed42.end), "far");
assert.equal(valueOutcome({ ...seed42.end, brightestGoalDistance: 0.2, darkestGoalDistance: 5.4 }), "near");
assert.equal(valueOutcome({ ...seed42.end, minimum: 3.5 }), "even");
assert.equal(darkestNextToGoal(seed42.end), true);
assert.equal(darkestNextToGoal({ ...seed42.end, darkestGoalDistance: 4.2 }), false);
assert.equal(barelyApart({ minimum: 43, maximum: 51 }), true, "the flat map of PPO defaults");
assert.equal(barelyApart({ minimum: -1, maximum: -0.5 }), false, "a map that expects nothing is not 'even'");
const step = <K extends LessonStep["kind"]>(kind: K) => lesson.steps.find((entry): entry is Extract<LessonStep, { kind: K }> => entry.kind === kind)!;
const context = { name: "Robo", predictions: { "most-expected": "far" }, results: { a: { controlValue: null, successRate: 0.79, meanApproximateKl: 0.0086, meanReward: 301.8, firstReward: 146.9, timeoutShare: 0.07, sigmaStart: 0.701, sigmaEnd: 0.694, firstGoalTry: 79, values: seed42 } } };
const verdict = step("verdict").verdict(context);
assert.equal(verdict.correct, true);
assert.equal(verdict.text, "At the start Robo's map ran from -0.7 to 0.1. Now it expects 0.7 at its darkest spot, 0.2 m from the goal, and up to 3.8 at its brightest, 5.4 m away. Far from the goal more steps of progress are still to come, so more reward.");
assert.equal(step("verdict").verdict({ ...context, predictions: { "most-expected": "near" } }).correct, false);
// #61: the explain screen before the verdict does not promise a map the learner's run did not draw.
const explainOn = (end: typeof seed42.end) => step("explain").text({ ...context, results: { a: { ...context.results.a, values: { ...seed42, end } } } });
assert.match(explainOn(seed42.end), /so a spot far away has more of it still to come\.$/);
assert.match(explainOn({ ...seed42.end, brightestGoalDistance: 0.3, darkestGoalDistance: 5 }), /This map has not learned that yet: it expects the most near the goal\.$/);
assert.match(explainOn({ ...seed42.end, minimum: 3.5 }), /This map barely tells spots apart yet\.$/);
assert.match(lesson.shareText(context), /^Robo drew its own value map in Lesson 6: it expects 0\.7 at its darkest spot, 0\.2 m from the goal, and up to 3\.8 at its brightest, 5\.4 m away\.$/);
assert.doesNotMatch(lesson.steps.map((entry) => "text" in entry && typeof entry.text === "function" ? entry.text(context) : "").join(" "), /darkest next to the blocks|points expected/i, "blocks do not darken the map; the critic counts no points");

// 8. The lesson: one run on Stone garden, the screens of vision §3 that passed the gate.
assert.equal(lessonBySlug("value-map"), lesson);
assert.deepEqual([lesson.number, lesson.scenario, lesson.seed, lesson.runs[0].sampleBudget], [6, 2, 42, 60_000]);
assert.equal(lesson.valueMap, true);
assert.deepEqual(lesson.steps.map((entry) => entry.kind === "map" ? `map:${entry.interaction}` : entry.kind), ["goal", "predict", "run", "explain", "verdict", "map:drag-goal", "map:routes", "check"], "#61: show, explain, then ask");
assert.equal(config.computeBackend, "cpu");
assert.equal(config.normalizeRewardMagnitude, true, "#49: with raw points the critic saturates and the map stays flat");

console.log("value map smoke passed");
