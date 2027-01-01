import { ARENA_PRESETS, DEFAULT_ARENA, arenaLabel } from "../lib/arena.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import { officeLayout, validateOfficeLayout } from "../lib/office-layout.ts";
import {
  OFFICE_HELD_OUT_EVALUATION_SEEDS,
  officeHeldOutEvaluationSeed,
  officeSeedDomain,
  officeTrainingLayoutSeed,
} from "../lib/office-seeds.ts";
import { ROBOT_IDS, getRobotProfile } from "../lib/robots.ts";
import { seededRandom } from "../lib/seeded-random.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function canonicalFingerprint(value: unknown) {
  const text = JSON.stringify(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function switchbackScreenSides(layout: ReturnType<typeof officeLayout>, arena: { widthMeters: number; heightMeters: number }) {
  const epsilon = 1e-9;
  const vertical = layout.obstacles.flatMap((obstacle) => {
    if (obstacle.width > 0.09) return [];
    const minimum = Math.abs(obstacle.y) <= epsilon;
    const maximum = Math.abs(obstacle.y + obstacle.height - arena.heightMeters) <= epsilon;
    return minimum !== maximum ? [{ position: obstacle.x + obstacle.width / 2, side: minimum ? "minimum" : "maximum" }] : [];
  });
  const horizontal = layout.obstacles.flatMap((obstacle) => {
    if (obstacle.height > 0.09) return [];
    const minimum = Math.abs(obstacle.x) <= epsilon;
    const maximum = Math.abs(obstacle.x + obstacle.width - arena.widthMeters) <= epsilon;
    return minimum !== maximum ? [{ position: obstacle.y + obstacle.height / 2, side: minimum ? "minimum" : "maximum" }] : [];
  });
  return (vertical.length >= horizontal.length ? vertical : horizontal)
    .sort((first, second) => first.position - second.position)
    .map(({ side }) => side);
}

function assertSwitchbackTopology(
  layout: ReturnType<typeof officeLayout>,
  arena: { widthMeters: number; heightMeters: number },
  label: string,
) {
  const directDistance = Math.hypot(layout.goal.x - layout.robot.x, layout.goal.y - layout.robot.y);
  const routeLength = layout.route.slice(1).reduce((total, point, index) => (
    total + Math.hypot(point.x - layout.route[index].x, point.y - layout.route[index].y)
  ), 0);
  const screenSides = switchbackScreenSides(layout, arena);
  assert(layout.family === "switchbacks" && screenSides.length >= 1, `${label} lost its boundary wall topology`);
  assert(screenSides.slice(1).every((side, index) => side !== screenSides[index]), `${label} wall gaps stopped alternating`);
  assert(routeLength >= directDistance + 0.04, `${label} no longer forces a turn`);
}

function goldenShape(lesson: 5 | 6 | 7, seed: number) {
  const layout = officeLayout(lesson, DEFAULT_ARENA, getRobotProfile("turtlebot3"), seed);
  return {
    family: layout.family,
    robot: layout.robot,
    goal: layout.goal,
    corridorWidth: layout.corridorWidth,
    doorwayWidth: layout.doorwayWidth,
    obstacles: layout.obstacles,
  };
}

const trainingSeeds = Array.from({ length: 16 }, (_, index) => officeTrainingLayoutSeed(0x13579bdf, index));
const heldOutSeeds = OFFICE_HELD_OUT_EVALUATION_SEEDS.slice(0, 16);
assert(new Set(trainingSeeds).size === trainingSeeds.length, "Training office seeds repeated");
assert(new Set(heldOutSeeds).size === heldOutSeeds.length, "Held-out office seeds repeated");
assert(trainingSeeds.every((seed) => officeSeedDomain(seed) === "training"), "Training office seed escaped its namespace");
assert(heldOutSeeds.every((seed) => officeSeedDomain(seed) === "held-out"), "Held-out office seed escaped its namespace");
assert(trainingSeeds.every((seed) => !heldOutSeeds.includes(seed)), "Training and held-out office seeds overlap");
assert(officeHeldOutEvaluationSeed(32) === officeHeldOutEvaluationSeed(0), "Held-out seed set no longer cycles deterministically");

const arenas = [
  ...ARENA_PRESETS.map(({ dimensions }) => dimensions),
  { widthMeters: 1, heightMeters: 1 },
  { widthMeters: 1.6, heightMeters: 1 },
  { widthMeters: 1, heightMeters: 10 },
] as const;
const familyCoverage = new Map<5 | 6 | 7, Set<string>>([[5, new Set()], [6, new Set()], [7, new Set()]]);
const corridorCoverage = new Map<5 | 6 | 7, Set<string>>([[5, new Set()], [6, new Set()], [7, new Set()]]);
const doorwayCoverage = new Map<5 | 6 | 7, Set<string>>([[5, new Set()], [6, new Set()], [7, new Set()]]);
const spawnCoverage = new Map<5 | 6 | 7, Set<string>>([[5, new Set()], [6, new Set()], [7, new Set()]]);
const moverCoverage = new Set<string>();

for (const robotId of ROBOT_IDS) {
  const profile = getRobotProfile(robotId);
  for (const arena of arenas) {
    for (const seed of [...trainingSeeds, ...heldOutSeeds]) {
      for (const lesson of [5, 6, 7] as const) {
        const layout = officeLayout(lesson, arena, profile, seed);
        const validation = validateOfficeLayout(layout, lesson, arena, profile);
        assert(validation.valid, `${robotId} ${arenaLabel(arena)} L${lesson} ${seed}: ${validation.problems.join("; ")}`);
        assert(layout.seed === seed, `${robotId} ${arenaLabel(arena)} L${lesson} lost its public seed`);
        assert(layout.generationAttempt >= 0 && layout.generationAttempt < 16, "Office retry escaped its finite budget");
        assert(layout.route.length >= 2, `${robotId} ${arenaLabel(arena)} L${lesson} lost its certified path`);
        if (arena.widthMeters === DEFAULT_ARENA.widthMeters && arena.heightMeters === DEFAULT_ARENA.heightMeters) {
          familyCoverage.get(lesson)!.add(layout.family);
          corridorCoverage.get(lesson)!.add(layout.corridorWidth.toFixed(3));
          doorwayCoverage.get(lesson)!.add(layout.doorwayWidth.toFixed(3));
          spawnCoverage.get(lesson)!.add(`${layout.robot.x.toFixed(2)},${layout.robot.y.toFixed(2)}>${layout.goal.x.toFixed(2)},${layout.goal.y.toFixed(2)}`);
          if (lesson === 6) {
            moverCoverage.add(layout.obstacles.filter((obstacle) => obstacle.moving).map((obstacle) => (
              `${obstacle.motion}:${obstacle.amplitude?.toFixed(2)}:${obstacle.speed?.toFixed(2)}:${obstacle.phase?.toFixed(2)}`
            )).join("|"));
          }
        }
        if ((seed === trainingSeeds[0] || seed === heldOutSeeds[0]) && arena === arenas[0]) {
          assert(
            JSON.stringify(layout) === JSON.stringify(officeLayout(lesson, arena, profile, seed)),
            `${robotId} L${lesson} ${seed} is not deterministic`,
          );
        }
      }
    }
  }
}

// Exercise representative compact choices, presets and both extremes across
// public/training seed boundaries for all three procedural lessons.
const selectableDimensions = [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2, 2.5, 3, 4, 5, 7.5, 10];
const dimensionSeeds = [0, 1, 17, 0x7fffffff, 0x80000000, 0xffffffff];
let dimensionMatrixCases = 0;
for (const robotId of ROBOT_IDS) {
  const profile = getRobotProfile(robotId);
  for (const widthMeters of selectableDimensions) {
    for (const heightMeters of selectableDimensions) {
      const arena = { widthMeters, heightMeters };
      for (const lesson of [5, 6, 7] as const) {
        for (const seed of dimensionSeeds) {
          dimensionMatrixCases += 1;
          let layout;
          try {
            layout = officeLayout(lesson, arena, profile, seed);
          } catch (error) {
            throw new Error(`${robotId} ${arenaLabel(arena)} L${lesson} seed ${seed} crashed: ${error instanceof Error ? error.message : String(error)}`);
          }
          const validation = validateOfficeLayout(layout, lesson, arena, profile);
          assert(validation.valid, `${robotId} ${arenaLabel(arena)} L${lesson} seed ${seed} matrix validation: ${validation.problems.join("; ")}`);
          if (lesson === 5) {
            assert(
              layout.family === "rooms-and-hall" || layout.family === "open-plan-office",
              `${robotId} ${arenaLabel(arena)} Office Floor leaked ${layout.family}`,
            );
          }
          if (lesson === 7) {
            assertSwitchbackTopology(layout, arena, `${robotId} ${arenaLabel(arena)} Switchbacks`);
          }
        }
      }
    }
  }
}
assert(dimensionMatrixCases === 20_250, `Office dimension matrix ran ${dimensionMatrixCases} cases instead of 20,250`);

// The largest supported collision radius must retain at least one boundary
// wall and one forced turn for every 0.1 m arena dimension exposed by the UI.
// The multi-seed matrix above covers every robot profile.
const allSelectableDimensions = Array.from({ length: 91 }, (_, index) => Number((1 + index / 10).toFixed(1)));
let exhaustiveSwitchbackCases = 0;
for (const robotId of ["turtlebot4"] as const) {
  const profile = getRobotProfile(robotId);
  for (const widthMeters of allSelectableDimensions) {
    for (const heightMeters of allSelectableDimensions) {
      const arena = { widthMeters, heightMeters };
      const layout = officeLayout(7, arena, profile, 0);
      exhaustiveSwitchbackCases += 1;
      assertSwitchbackTopology(layout, arena, `${robotId} ${arenaLabel(arena)} exhaustive Switchbacks`);
    }
  }
}
assert(exhaustiveSwitchbackCases === 8_281, `Switchbacks exhaustive matrix ran ${exhaustiveSwitchbackCases} cases instead of 8,281`);

assert([...familyCoverage.get(5)!].every((family) => family === "rooms-and-hall"), "Office Floor leaked the Switchbacks topology on the standard arena");
assert(familyCoverage.get(6)!.size >= 2, "Office Rush no longer spans its two constrained families");
assert([...familyCoverage.get(7)!].every((family) => family === "switchbacks"), "Switchbacks leaked another topology on the standard arena");
for (const lesson of [5, 6, 7] as const) {
  assert(corridorCoverage.get(lesson)!.size >= 8, `L${lesson} corridor width barely varies`);
  assert(doorwayCoverage.get(lesson)!.size >= 8, `L${lesson} doorway width barely varies`);
  assert(spawnCoverage.get(lesson)!.size >= 16, `L${lesson} spawn/goal zones barely vary`);
}
assert(moverCoverage.size >= 16, "Office Rush mover routes, speeds, and phases barely vary");

const streamRoot = 0x2468ace0;
const trainingEnvironment = new RobotEnvironment(5, seededRandom(9), {
  arena: DEFAULT_ARENA,
  seed: streamRoot,
  officeSeedStream: "training",
});
assert(
  trainingEnvironment.currentOfficeLayoutSeed === officeTrainingLayoutSeed(streamRoot, 0),
  "Training environment did not start at the first training seed",
);
trainingEnvironment.reset();
assert(
  trainingEnvironment.currentOfficeLayoutSeed === officeTrainingLayoutSeed(streamRoot, 1),
  "Training environment did not advance its deterministic episode stream",
);

const heldOutEnvironment = new RobotEnvironment(5, seededRandom(9), {
  arena: DEFAULT_ARENA,
  seed: streamRoot,
  officeSeedStream: "held-out",
  officeEvaluationOffset: 7,
});
assert(heldOutEnvironment.currentOfficeLayoutSeed === officeHeldOutEvaluationSeed(7), "Held-out environment used a training layout");
heldOutEnvironment.reset();
assert(heldOutEnvironment.currentOfficeLayoutSeed === officeHeldOutEvaluationSeed(8), "Held-out environment did not advance reproducibly");

const fixedSeed = officeHeldOutEvaluationSeed(3);
const fixedEnvironment = new RobotEnvironment(5, () => 0.5, {
  arena: DEFAULT_ARENA,
  officeSeedStream: "fixed",
  officeLayoutSeed: fixedSeed,
});
const fixedFrame = JSON.stringify(fixedEnvironment.frame());
fixedEnvironment.reset();
assert(fixedEnvironment.currentOfficeLayoutSeed === fixedSeed, "Fixed replay seed changed on reset");
assert(JSON.stringify(fixedEnvironment.frame()) === fixedFrame, "Fixed replay layout is not reproducible");

const goldenFixtures = [
  { lesson: 5 as const, seed: officeTrainingLayoutSeed(1_337, 0), expected: "bb301e1d" },
  { lesson: 6 as const, seed: officeHeldOutEvaluationSeed(0), expected: "67f61efc" },
  { lesson: 7 as const, seed: officeTrainingLayoutSeed(1_337, 0), expected: "bf8af66a" },
];
for (const fixture of goldenFixtures) {
  const actual = canonicalFingerprint(goldenShape(fixture.lesson, fixture.seed));
  assert(actual === fixture.expected, `Office golden L${fixture.lesson} changed: expected ${fixture.expected}, received ${actual}`);
}

console.log(`office layout smoke passed (${ROBOT_IDS.length} robots, ${arenas.length} representative arenas, ${dimensionMatrixCases} multi-seed cases, ${exhaustiveSwitchbackCases} exhaustive Switchbacks cases)`);
