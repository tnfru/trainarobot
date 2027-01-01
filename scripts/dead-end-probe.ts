// Measures one candidate map for Lesson 5 part 2: γ 0.8 against γ 0.99 on one seed, Open mat
// settings otherwise. Maps 1 to 3 (#32, 60k) failed the gate; map 11 (#45, 40k) passed and is
// the lesson's floor, lib/course/detour-floor.ts. Every row is in experiments/course/
// discount-factor/notes.md; the iterations stay here so those numbers can be reproduced.
// Usage: node --experimental-strip-types scripts/dead-end-probe.ts <map> <seed> [samples]
import { DETOUR_FLOOR } from "../lib/course/detour-floor.ts";
import { courseRunConfig } from "../lib/course/run-config.ts";
import { simulateRun } from "../lib/course/run-simulation.ts";
import type { CustomLevel, Obstacle } from "../lib/types.ts";

const WALL = 0.12;

function level(robot: CustomLevel["robot"], goal: CustomLevel["goal"], obstacles: Obstacle[]): CustomLevel {
  return { schemaVersion: 2, coordinateSpace: "meters", arena: { widthMeters: 6, heightMeters: 3 }, robot, goal, obstacles };
}

/** A U: back wall at `backX` from `top` to `bottom`, arms reaching `depth` towards the robot. */
function cup(backX: number, top: number, bottom: number, depth: number): Obstacle[] {
  return [
    { x: backX, y: top, width: WALL, height: bottom - top },
    { x: backX - depth, y: top, width: depth, height: WALL },
    { x: backX - depth, y: bottom - WALL, width: depth, height: WALL },
  ];
}

const DEAD_END_ITERATIONS: Record<string, CustomLevel> = {
  // Control, not a map: start and goal of iteration 2 with no wall.
  "control-empty": level({ x: 1.2, y: 1.5 }, { x: 4.4, y: 1.5 }, []),
  // 1: a 1.6 m tall, 1 m deep cup in the middle, 0.7 m gaps above and below.
  "1-cup": level({ x: 0.8, y: 1.5 }, { x: 5, y: 1.5 }, cup(3.3, 0.7, 2.3, 1)),
  // 2: result of 1, 0 % for both γ, almost every try crashed into the cup. Smaller: 1 m
  // tall, 0.5 m deep, start 1.7 m and goal 0.9 m from the cup.
  "2-small-cup": level({ x: 1.2, y: 1.5 }, { x: 4.4, y: 1.5 }, cup(3.4, 1, 2, 0.5)),
  // 3: result of 2, still 0 to 1 % for both γ while the same floor without the wall reaches
  // 89 to 100 % at γ 0.8 (control-empty): the wall stops discovery. A smaller cup (0.8 m tall,
  // 0.35 m deep) lets many random first headings pass it; a greedy straight line still ends
  // in it. Goal 0.7 m behind the back wall.
  "3-shallow-cup": level({ x: 1.3, y: 1.5 }, { x: 3.8, y: 1.5 }, cup(3, 1.1, 1.9, 0.35)),
  // #45, at the Open mat's 40k: a cup traps the greedy line and the far-sighted one alike.
  // 4: a flat wall, 1.2 m tall, 0.23 m in front of the goal, start 2.2 m before it. The way
  // round an end gets closer to the goal all the way; only the straight line gets closer faster.
  "4-flat-wall": level({ x: 1.4, y: 1.5 }, { x: 3.95, y: 1.5 }, [{ x: 3.6, y: 0.9, width: WALL, height: 1.2 }]),
  // 5: result of 4, 0 to 1 % for both, 89 to 97 % crash. A crash there forgoes only ~30
  // points against a goal (0.35 m of progress, the goal and the crash penalty). Same wall, now
  // 0.6 m in front of the start and 2.3 m before the goal: a crash forgoes ~230 points.
  "5-wall-near-start": level({ x: 1, y: 1.5 }, { x: 4, y: 1.5 }, [{ x: 1.6, y: 0.95, width: WALL, height: 1.1 }]),
  // 6: result of 5, 0 % for both but γ 0.99 on seed 1337 (26 %); 98 to 100 % crash within
  // ~40 steps, since 0.5 m of progress before the wall outweighs the crash penalty. A 0.6 m
  // wall halfway: a start heading (goal ± 0.9 rad) held straight passes it in ~60 % of tries,
  // turning towards the goal ends in it.
  "6-narrow-wall": level({ x: 1, y: 1.5 }, { x: 4.3, y: 1.5 }, [{ x: 2.3, y: 1.2, width: WALL, height: 0.6 }]),
  // 7: result of 6, γ 0.8 0 to 3 %, γ 0.99 18 to 34 % on all five seeds: the right direction,
  // too few goals. A 0.5 m wall and 2.5 m instead of 3.3 m to the goal, for more tries.
  "7-narrow-short": level({ x: 1, y: 1.5 }, { x: 3.5, y: 1.5 }, [{ x: 2, y: 1.25, width: WALL, height: 0.5 }]),
  // 8: result of 7, γ 0.99 33 to 52 %, γ 0.8 0 to 8 %. The same wall, 2 m to the goal.
  "8-narrow-shorter": level({ x: 1.2, y: 1.5 }, { x: 3.2, y: 1.5 }, [{ x: 1.95, y: 1.25, width: WALL, height: 0.5 }]),
  // 9: result of 8, γ 0.99 7 to 77 %, γ 0.8 up to 27 %: shorter helps both. Back to 7's
  // floor with the wall moved up, its lower end 0.12 m below the line: one short way round.
  "9-offset-wall": level({ x: 1, y: 1.5 }, { x: 3.5, y: 1.5 }, [{ x: 2, y: 1.38, width: WALL, height: 0.5 }]),
  // 10: result of 9, passes on 1337, 47 and 101; γ 0.8 slips past on 17 (25 %), γ 0.99 43 %
  // on 29. The lower end 0.15 m below the line, the top end where it was.
  "10-offset-lower": level({ x: 1, y: 1.5 }, { x: 3.5, y: 1.5 }, [{ x: 2, y: 1.35, width: WALL, height: 0.53 }]),
  // 11: result of 10, γ 0.8 0 to 9 % but γ 0.99 down to 31 to 66 %, passes on 2 seeds. 9's
  // start and wall, the goal 0.3 m closer, for more tries in the budget.
  // Passed: γ 0.99 51 to 75 %, γ 0.8 0 % on all five seeds.
  "11-offset-closer-goal": DETOUR_FLOOR,
};

const [map, seedText, samplesText] = process.argv.slice(2);
const candidate = DEAD_END_ITERATIONS[map ?? ""];
const seed = Number(seedText);
const sampleBudget = Number(samplesText ?? 60_000);
// "60k" would be NaN and print 0 % over zero tries, like a real row of the table.
if (!candidate || !Number.isSafeInteger(seed) || !Number.isSafeInteger(sampleBudget) || sampleBudget <= 0) {
  console.error(`Usage: dead-end-probe.ts <${Object.keys(DEAD_END_ITERATIONS).join("|")}> <seed> [samples]`);
  process.exit(2);
}
for (const discountFactor of [0.8, 0.99]) {
  const started = Date.now();
  const run = simulateRun({
    scenario: 1,
    level: candidate,
    robotId: "turtlebot3",
    config: courseRunConfig({ algorithmId: "ppo", discountFactor }, "turtlebot3"),
    seed,
    sampleBudget,
  });
  console.log(`DEAD_END map=${map} seed=${seed} gamma=${discountFactor} success=${Math.round(run.successRate * 100)} timeouts=${Math.round(run.timeoutShare * 100)} collisions=${Math.round(run.collisionShare * 100)} tries=${run.tries} s=${Math.round((Date.now() - started) / 1000)}`);
}
