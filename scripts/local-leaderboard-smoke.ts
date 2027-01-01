// The lab's own best runs: what is stored, how it ranks, and what happens to bad or blocked storage.
import assert from "node:assert/strict";
import { validateLeaderboardPolicyArtifact } from "../lib/leaderboard.ts";
import {
  bestSuccessByLevel,
  createLocalLeaderboard,
  leaderboardProfile,
  leaderboardProfileKey,
  leaderboardProfileOfArtifact,
  LOCAL_LEADERBOARD_LIMIT,
  LOCAL_LEADERBOARD_STORAGE_KEY,
  rankRuns,
} from "../lib/local-leaderboard.ts";
import { leaderboardArtifactFixture } from "./leaderboard-test-fixture.ts";

function memoryStorage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}
const result = (successRate: number, meanReward: number) => ({ episodeCount: 250, successRate, meanReward });
const day = (number: number) => new Date(Date.UTC(2027, 0, number));
const artifact = validateLeaderboardPolicyArtifact(leaderboardArtifactFixture());
assert.ok(artifact);

// A run survives a reload, and names no person, network or identifier.
const storage = memoryStorage();
const board = createLocalLeaderboard(() => storage);
assert.deepEqual(board.read(), []);
assert.deepEqual(board.add(artifact, result(0.5, 10), day(1)), { saved: true });
const [reloaded] = createLocalLeaderboard(() => storage).read();
assert.deepEqual(reloaded, { profile: leaderboardProfileOfArtifact(artifact), settings: artifact.settings, meanReward: 10, successRate: 0.5, testedAt: day(1).toISOString() });
assert.deepEqual([...storage.values.keys()], [LOCAL_LEADERBOARD_STORAGE_KEY]);

// The dialog filters by the lab's profile: it must equal the tested policy's.
const profileBase = { ...leaderboardProfileOfArtifact(artifact), obstacleLayoutMode: "fixed" as const };
assert.equal(leaderboardProfileKey(leaderboardProfile(profileBase, 2)), leaderboardProfileKey(reloaded.profile), "a tested run must show under the lab's own profile");

// The same network tested again is the same run.
board.add(artifact, result(0.5, 10), day(2));
assert.equal(board.read().length, 1, "a repeated test adds no second run");

// Each ranking has its own order; the other value, then the earlier run breaks a tie.
board.add(artifact, result(0.4, 20), day(3));
board.add(artifact, result(0.5, 12), day(4));
assert.deepEqual(rankRuns(board.read(), "successRate").map(({ meanReward }) => meanReward), [12, 10, 20]);
assert.deepEqual(rankRuns(board.read(), "meanReward").map(({ meanReward }) => meanReward), [20, 12, 10]);

// Per ranking the best ten stay; another level's runs are not touched.
const otherLevel = validateLeaderboardPolicyArtifact(leaderboardArtifactFixture({ level: 3 }));
assert.ok(otherLevel);
board.add(otherLevel, result(0.1, -5), day(5));
for (let index = 0; index < 15; index += 1) board.add(artifact, result(0.6 + index / 100, 0 - index), day(6 + index));
const levelTwo = board.read().filter(({ profile }) => profile.level === 2);
assert.deepEqual(rankRuns(levelTwo, "successRate").slice(0, LOCAL_LEADERBOARD_LIMIT).map(({ successRate }) => successRate), Array.from({ length: 10 }, (_, index) => 0.6 + (14 - index) / 100));
assert.equal(rankRuns(levelTwo, "meanReward")[0].meanReward, 20, "the best mean reward stays although ten runs beat its success rate");
assert.ok(levelTwo.length <= 2 * LOCAL_LEADERBOARD_LIMIT);
assert.equal(board.read().filter(({ profile }) => profile.level === 3).length, 1);
assert.deepEqual(bestSuccessByLevel(board.read(), profileBase), { 2: 0.74, 3: 0.1 }, "a card shows the level's best success rate");

// Two tabs: a write starts from what the other tab stored.
const shared = memoryStorage();
const [tabA, tabB] = [createLocalLeaderboard(() => shared), createLocalLeaderboard(() => shared)];
tabA.read();
tabB.add(artifact, result(0.3, 1), day(1));
tabA.add(artifact, result(0.2, 2), day(2));
assert.equal(tabB.read().length, 2, "a second tab's run must survive");

// Broken or foreign content: the good runs stay, nothing throws.
const good = JSON.parse(shared.values.get(LOCAL_LEADERBOARD_STORAGE_KEY)!);
const variants: [string, string, number][] = [
  ["no JSON", "{", 0],
  ["null", "null", 0],
  ["no list", JSON.stringify({ version: 1, runs: {} }), 0],
  ["one broken run", JSON.stringify({ version: 1, runs: [null, { ...good.runs[0], successRate: 2 }, { ...good.runs[0], testedAt: "never" }, { ...good.runs[0], profile: { ...good.runs[0].profile, robotId: "r2d2" } }, good.runs[1]] }), 1],
];
for (const [name, stored, count] of variants) {
  const broken = memoryStorage();
  broken.setItem(LOCAL_LEADERBOARD_STORAGE_KEY, stored);
  const reopened = createLocalLeaderboard(() => broken);
  assert.equal(reopened.read().length, count, name);
  assert.deepEqual(reopened.add(artifact, result(0.9, 9), day(9)), { saved: true }, `${name}: a new run is stored`);
  assert.equal(reopened.read().length, count + 1, name);
}

// This browser has the only copy: a new run must not delete runs this version cannot read.
const older = memoryStorage();
const olderTraining = { ...good.runs[0].settings.training };
delete olderTraining.lidarRays;
const olderRun = { ...good.runs[0], settings: { ...good.runs[0].settings, training: olderTraining } };
older.setItem(LOCAL_LEADERBOARD_STORAGE_KEY, JSON.stringify({ version: 1, runs: [olderRun] }));
const olderBoard = createLocalLeaderboard(() => older);
assert.deepEqual(olderBoard.read(), [], "a run with other settings fields does not compare");
assert.deepEqual(olderBoard.add(artifact, result(0.9, 9)), { saved: true });
assert.deepEqual(JSON.parse(older.values.get(LOCAL_LEADERBOARD_STORAGE_KEY)!).runs[0], olderRun, "an unreadable run stays stored");
const newerContent = JSON.stringify({ ...good, version: 99 });
older.setItem(LOCAL_LEADERBOARD_STORAGE_KEY, newerContent);
assert.deepEqual(olderBoard.add(artifact, result(0.8, 8)), { saved: false });
assert.equal(older.values.get(LOCAL_LEADERBOARD_STORAGE_KEY), newerContent, "another storage version is not overwritten");
assert.equal(olderBoard.read().length, 1, "the run lasts for the page");

// A tab whose write failed once must not bring back its old list over another tab's run.
const flaky = memoryStorage();
let failing = true;
const flakyTab = createLocalLeaderboard(() => ({ getItem: flaky.getItem, setItem: (key, value) => { if (failing) throw new Error("full"); flaky.setItem(key, value); } }));
assert.deepEqual(flakyTab.add(artifact, result(0.1, 1)), { saved: false });
createLocalLeaderboard(() => flaky).add(artifact, result(0.2, 2));
failing = false;
assert.deepEqual(flakyTab.add(artifact, result(0.3, 3)), { saved: true });
assert.equal(createLocalLeaderboard(() => flaky).read().length, 3, "both tabs' runs and the earlier unsaved one are stored");

// Blocked or full storage: the run lasts for the page, and the caller learns that it is not stored.
const blocked = createLocalLeaderboard(() => { throw new Error("blocked"); });
assert.deepEqual(blocked.read(), []);
assert.deepEqual(blocked.add(artifact, result(0.5, 1)), { saved: false });
assert.equal(blocked.read().length, 1);
const full = createLocalLeaderboard(() => ({ getItem: storage.getItem, setItem: () => { throw new Error("full"); } }));
assert.deepEqual(full.add(artifact, result(0.99, 30)), { saved: false });
assert.ok(full.read().filter(({ profile }) => profile.level === 2).length <= 2 * LOCAL_LEADERBOARD_LIMIT, "the limit also holds in memory");
assert.equal(rankRuns(full.read(), "successRate")[0].successRate, 0.99);

console.log("local leaderboard smoke passed");
