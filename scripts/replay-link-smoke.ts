import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { levels } from "../components/challenge-levels.ts";
import {
  decodeReplayPayload,
  encodeReplayPayload,
  quantizeReplay,
  replayLink,
  oldReplayLinkScript,
} from "../lib/replay-link.ts";
import { seededRandom } from "../lib/seeded-random.ts";
import { recordEpisode } from "./recorded-episode.ts";

// The issue's budget for a shareable link: X, LinkedIn and chat apps all take 4000 characters.
const MAX_LINK_CHARACTERS = 4000;
const ORIGIN = "https://trainarobot.run";
const TRIES_PER_LEVEL = 24;

const measured: string[] = [];
for (const level of [...levels, { id: "custom" as const, name: "Custom floor" }]) {
  const runs = Array.from({ length: TRIES_PER_LEVEL }, (_, index) => recordEpisode(level.id, 1000 * (level.id === "custom" ? 0 : level.id) + index, index % 2 === 0 ? "seek" : "wander"));
  // Every try round-trips. A solved try is what gets shared; the bound holds for every try, the
  // wanderers' full-length timeouts included, so also on the office levels `seek` never solves.
  let longestSolved = 0;
  let longestLink = 0;
  for (const run of runs) {
    const payload = await encodeReplayPayload(run);
    const decoded = await decodeReplayPayload(payload);
    assert.ok(decoded, `level ${level.id}: a fresh payload must decode`);
    assert.deepEqual(decoded, quantizeReplay(run), `level ${level.id}: decoding must give back the quantized frames`);
    assert.ok(Math.abs(decoded.frames.at(-1)!.x - run.frames.at(-1)!.x) <= 0.0005, "positions travel to the millimetre");
    const link = await replayLink(ORIGIN, run);
    assert.equal(new URL(link).hash.slice(1), payload, "the link carries the payload in its fragment");
    longestLink = Math.max(longestLink, link.length);
    if (run.success) longestSolved = Math.max(longestSolved, link.length);
  }
  assert.ok(longestLink <= MAX_LINK_CHARACTERS, `level ${level.id}: link of ${longestLink} characters is over ${MAX_LINK_CHARACTERS}`);
  const solved = runs.filter((run) => run.success).length;
  const longestFrames = Math.max(...runs.map((run) => run.frames.length));
  measured.push(`level ${level.id} ${level.name}: ${solved}/${runs.length} solved (longest solved link ${longestSolved || "-"}), longest link of any try ${longestLink} characters (${longestFrames} frames max)`);
}

// The "not found" page moves an old link, and nothing else, to the replay page.
const movedTo = (pathname: string, hash: string) => {
  let target: string | null = null;
  new Function("location", oldReplayLinkScript())({ pathname, hash, replace: (url: string) => { target = url; } });
  return target;
};
for (const path of ["/replay/3-42-turtlebot3", "/replay/custom-7-wave-rover/"]) assert.equal(movedTo(path, "#abc"), "/replay/#abc", `${path} must open the run`);
for (const path of ["/replay", "/replay/", "/replays/3-42-turtlebot3", "/learn/replay/x", "/lab/x", "/replay/a/b"]) assert.equal(movedTo(path, "#abc"), null, `${path} must stay "not found"`);

// Untrusted fragments: anything malformed, tampered or oversized decodes to null, never throws.
const run = recordEpisode(3, 7);
const payload = await encodeReplayPayload(run);
const decoded = await decodeReplayPayload(payload);
assert.ok(decoded);
const bytes = (text: string) => Buffer.from(text, "base64url");
const asPayload = (raw: Uint8Array) => Buffer.from(deflateRawSync(raw)).toString("base64url");
const rejected: [string, string][] = [
  ["empty", ""],
  ["not base64url", "abc+/="],
  ["not deflate", "AAAAAAAA"],
  ["cut short", payload.slice(0, Math.floor(payload.length / 2))],
  ["oversized", "A".repeat(20_000)],
  ["unknown schema", asPayload(Uint8Array.from([2, ...inflated(payload).subarray(1)]))],
  ["trailing bytes", asPayload(Uint8Array.from([...inflated(payload), 0]))],
  ["unknown level", asPayload(Uint8Array.from([1, 9, ...inflated(payload).subarray(2)]))],
  ["unknown robot", asPayload(Uint8Array.from([1, 3, 99, ...inflated(payload).subarray(3)]))],
  // PiCar-X's stock rig has no 2-D lidar; the canvas cannot draw it.
  ["rig without lidar", asPayload(Uint8Array.from([1, 3, 3, 1, ...inflated(payload).subarray(4)]))],
  ["deflate bomb", asPayload(new Uint8Array(4 * 1024 * 1024))],
  ["varint too long", asPayload(Uint8Array.from([1, 3, 0, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]))],
];
for (const [name, tampered] of rejected) {
  assert.equal(await decodeReplayPayload(tampered), null, `${name} payload must be rejected`);
}
function inflated(text: string) {
  return new Uint8Array(inflateRawSync(bytes(text)));
}
// The floor goes through the app's own arena rule (0.1 m steps), the one the canvas draws.
const header = inflated(payload);
assert.deepEqual([...header.subarray(5, 7)], [0xd8, 0x04], "fixture: bytes 5-6 hold the 600 cm width");
const odd = await decodeReplayPayload(asPayload(Uint8Array.from([...header.subarray(0, 5), 0xec, 0x03, ...header.subarray(7)])));
assert.ok(odd && odd.arena.widthMeters === 4.9, `a 4.92 m floor must decode as the 4.9 m the canvas draws, got ${odd?.arena.widthMeters}`);
// Only ray counts the app trains with (24, 60, 120, 360).
assert.equal(header[4], 60, "fixture: the ray count sits at byte 4");
assert.equal(await decodeReplayPayload(asPayload(Uint8Array.from([...header.subarray(0, 4), 59, ...header.subarray(5)]))), null, "an unknown ray count must be rejected");
// A link the decoder would refuse is never made: the share falls back to the lab instead.
const noisy = seededRandom(5);
const busy = recordEpisode(4, 4000, "wander");
const noise = { ...busy, frames: Array.from({ length: 1000 }, () => ({
  ...busy.frames[0],
  x: noisy() * 6,
  y: noisy() * 3,
  heading: noisy() * 6,
  obstacles: busy.frames[0].obstacles.map((obstacle) => ({ ...obstacle, x: noisy() * 6, y: noisy() * 3 })),
})) };
await assert.rejects(encodeReplayPayload(noise), /too long/, "an oversized link must not be made");
// Out-of-range poses are clamped to the floor, never drawn off it.
const flung = await decodeReplayPayload(await encodeReplayPayload({ ...run, frames: run.frames.map((frame) => ({ ...frame, x: 1e6, y: -50 })) }));
assert.ok(flung && flung.frames.every((frame) => frame.x === flung.arena.widthMeters && frame.y === 0), "decoded poses stay on the floor");

// The privacy page (section 6) promises: before the # the host sees no detail of the run, and
// the run after it carries no identifier, name or time. A change here makes that text wrong
// and needs a new decision on it.
const shared = new URL(await replayLink(ORIGIN, run));
assert.equal(shared.search, "", "a replay link has no query");
assert.equal(shared.pathname, "/replay/", "before the # a replay link names nothing of the run");
assert.deepEqual(Object.keys(decoded).sort(), ["arena", "frames", "lesson", "reason", "robotId", "sensorRigId", "steps", "success"], "the run carries no identifier, name or time");
assert.deepEqual(Object.keys(decoded.frames[0]).sort(), ["goalX", "goalY", "heading", "lidar", "obstacles", "x", "y"], "a frame carries only what the arena draws");
const privacy = readFileSync(new URL("../app/datenschutz/page.tsx", import.meta.url), "utf8");
assert.ok(privacy.includes("the part after the # sign is not sent to GitHub"), "the privacy page must describe what a replay link sends");
assert.ok(privacy.includes("A replay link carries the run after its # sign"), "the privacy page must describe what a replay link carries");

console.log(measured.join("\n"));
console.log("replay link smoke passed");
