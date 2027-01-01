import assert from "node:assert/strict";
import { betterMedal, gradeMedal, MEDAL_CHALLENGES, NO_MEDAL, MEDAL_TEST_SEEDS, MEDAL_TEST_TRIES, medalChallenge, withinMedalBudget } from "../lib/course/medals.ts";

// 250 fixed test tries, every seed once.
assert.equal(MEDAL_TEST_SEEDS.length * MEDAL_TEST_TRIES, 250);
assert.equal(new Set(MEDAL_TEST_SEEDS).size, MEDAL_TEST_SEEDS.length);

// Every challenge has a medal or a reason why not, never both; Switchbacks has none (vision §4).
for (const level of [1, 2, 3, 4, 5, 6, 7] as const) {
  assert.notEqual(medalChallenge(level) === null, NO_MEDAL[level] === undefined, `challenge ${level}: a medal or a reason`);
}
assert.equal(medalChallenge(7), null);
assert.equal(medalChallenge(null), null);
assert.equal(new Set(MEDAL_CHALLENGES.map(({ id }) => id)).size, MEDAL_CHALLENGES.length);
for (const challenge of MEDAL_CHALLENGES) {
  const { bronze, silver, gold } = challenge.thresholds;
  assert.ok(0 < bronze && bronze < silver && silver < gold && gold <= 100, `${challenge.name}: thresholds rise`);
}

// Grading on whole points, the way the learner reads the score.
{
  const challenge = { ...MEDAL_CHALLENGES[0], thresholds: { bronze: 30, silver: 60, gold: 90 } };
  assert.equal(gradeMedal(challenge, 0), null);
  assert.equal(gradeMedal(challenge, 0.294), null);
  assert.equal(gradeMedal(challenge, 0.295), "bronze", "29.5 % reads as 30 %");
  assert.equal(gradeMedal(challenge, 0.6), "silver");
  assert.equal(gradeMedal(challenge, 0.896), "gold");
  assert.equal(gradeMedal(challenge, 1), "gold");
}

// Medals only go up.
assert.equal(betterMedal(undefined, null), null);
assert.equal(betterMedal(undefined, "bronze"), "bronze");
assert.equal(betterMedal("gold", "silver"), "gold");
assert.equal(betterMedal("silver", "gold"), "gold");
assert.equal(betterMedal("silver", null), "silver");

// Only a fresh policy trained within the budget may take the test.
{
  const challenge = MEDAL_CHALLENGES[1];
  assert.equal(withinMedalBudget(challenge, 0), false, "an untrained policy");
  assert.equal(withinMedalBudget(challenge, challenge.sampleBudget), true);
  assert.equal(withinMedalBudget(challenge, challenge.sampleBudget + 1), false);
}

console.log("medals smoke passed");
