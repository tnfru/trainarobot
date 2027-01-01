import { ARENA_MAX_METERS, normalizeArenaDimensions, replayArena } from "./arena.ts";
import { getRobotProfile, LIDAR_RAY_OPTIONS, ROBOT_IDS, robotSelectionProblems } from "./robots.ts";
import type { ArenaDimensions, EpisodeReplay, LessonId, Obstacle, ReplayFrame, ScenarioId } from "./types.ts";

/**
 * Replay links (#3): `/replay/#<payload>`. The run rides in the fragment, which browsers never
 * send, so the host sees only that someone opened the replay page.
 *
 * Payload: a schema byte, then unsigned LEB128 varints, deflate-raw compressed, base64url.
 * Poses are recorded, never re-simulated: Node and browsers differ in the last bit of
 * `Math.atan2`/`sin`/`cos`, so a re-simulated run could leave the recorded path.
 */
export const REPLAY_LINK_SCHEMA = 1;
/** Positions travel in whole millimetres. */
const MILLIMETRES_PER_METRE = 1000;
/** Headings travel in 1/4096 of a turn (0.09°). */
const HEADING_STEPS = 4096;
/**
 * Bounds for untrusted input, above every real run: the trainer keeps at most 720 frames, a
 * built-in floor has at most 25 obstacles, a custom one 12. Frames × obstacles is what a
 * hostile link could make the tab build, so both stay tight.
 */
const MAX_PAYLOAD_CHARACTERS = 16_000;
const MAX_DECODED_BYTES = 256 * 1024;
const MAX_FRAMES = 1_024;
const MAX_OBSTACLES = 64;
const MAX_STEPS = 10_000;
const REASONS = ["goal", "collision", "timeout"] as const;

/** What a link carries and the replay page plays. */
export type LinkedReplay = Pick<EpisodeReplay, "lesson" | "robotId" | "sensorRigId" | "steps" | "success" | "reason" | "frames"> & {
  arena: ArenaDimensions;
};

/** What a link is made from: a lab run (`EpisodeReplay`) or a run opened from a link. */
export type LinkableReplay = Pick<EpisodeReplay, "lesson" | "robotId" | "sensorRigId" | "steps" | "success" | "reason" | "frames" | "arena">;

const millimetres = (metres: number) => Math.round(metres * MILLIMETRES_PER_METRE);
const metres = (value: number) => value / MILLIMETRES_PER_METRE;
const headingStep = (heading: number) => ((Math.round(heading / (2 * Math.PI) * HEADING_STEPS) % HEADING_STEPS) + HEADING_STEPS) % HEADING_STEPS;
const headingFromStep = (step: number) => {
  const turn = step >= HEADING_STEPS / 2 ? step - HEADING_STEPS : step;
  return turn * 2 * Math.PI / HEADING_STEPS;
};
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function quantizedObstacle(obstacle: Obstacle): Obstacle {
  const quantized: Obstacle = {
    x: metres(millimetres(obstacle.x)),
    y: metres(millimetres(obstacle.y)),
    width: metres(millimetres(obstacle.width)),
    height: metres(millimetres(obstacle.height)),
  };
  if (obstacle.moving) quantized.moving = true;
  return quantized;
}

/** A replay exactly as it comes back out of a link: what the arena draws, at link precision. */
export function quantizeReplay(replay: LinkableReplay): LinkedReplay {
  const arena = replayArena(replay);
  const lidarRays = replay.frames[0]?.lidar.length ?? 0;
  return {
    lesson: replay.lesson,
    robotId: replay.robotId,
    sensorRigId: replay.sensorRigId,
    arena,
    steps: replay.steps,
    success: replay.success,
    reason: replay.reason,
    frames: replay.frames.map((frame) => ({
      x: metres(millimetres(frame.x)),
      y: metres(millimetres(frame.y)),
      heading: headingFromStep(headingStep(frame.heading)),
      goalX: metres(millimetres(replay.frames[0].goalX)),
      goalY: metres(millimetres(replay.frames[0].goalY)),
      // The arena redraws the scan from pose and obstacles; it reads only the ray count.
      lidar: new Array(lidarRays).fill(0),
      obstacles: frame.obstacles.map(quantizedObstacle),
    })),
  };
}

class ByteWriter {
  private readonly bytes: number[] = [];

  unsigned(value: number) {
    let rest = value;
    while (rest >= 0x80) {
      this.bytes.push((rest & 0x7f) | 0x80);
      rest = Math.floor(rest / 0x80);
    }
    this.bytes.push(rest);
  }

  signed(value: number) {
    this.unsigned(value < 0 ? -2 * value - 1 : 2 * value);
  }

  result() {
    return Uint8Array.from(this.bytes);
  }
}

class ByteReader {
  private offset = 0;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  unsigned() {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      if (this.offset >= this.bytes.length) throw new Error("payload ended early");
      const byte = this.bytes[this.offset++];
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
    throw new Error("varint too long");
  }

  bounded(maximum: number) {
    const value = this.unsigned();
    if (value > maximum) throw new Error("value out of range");
    return value;
  }

  signed() {
    const value = this.unsigned();
    return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
  }

  get done() {
    return this.offset === this.bytes.length;
  }
}

/** Second differences: a robot or a mover at steady speed costs only zeros. */
function writeSeries(writer: ByteWriter, values: number[]) {
  let previous = 0;
  let velocity = 0;
  for (const value of values) {
    writer.signed(value - previous - velocity);
    velocity = value - previous;
    previous = value;
  }
}

function readSeries(reader: ByteReader, count: number) {
  let value = 0;
  let velocity = 0;
  return Array.from({ length: count }, () => {
    velocity += reader.signed();
    value += velocity;
    return value;
  });
}

function lessonCode(lesson: ScenarioId) {
  return lesson === "custom" ? 0 : lesson;
}

/** Keyed by `LessonId`, so a new level fails the type check here until links know it. */
const LINKED_LESSONS: Record<LessonId, true> = { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true, 7: true };

function lessonFromCode(code: number): ScenarioId {
  if (code === 0) return "custom";
  if (!Object.hasOwn(LINKED_LESSONS, code)) throw new Error("unknown level");
  return code as LessonId;
}

function serialize(replay: LinkedReplay) {
  const writer = new ByteWriter();
  const profile = getRobotProfile(replay.robotId);
  const frames = replay.frames;
  const obstacles = frames[0].obstacles;
  const movers = obstacles.flatMap((obstacle, index) => obstacle.moving ? [index] : []);
  writer.unsigned(REPLAY_LINK_SCHEMA);
  writer.unsigned(lessonCode(replay.lesson));
  writer.unsigned(ROBOT_IDS.indexOf(replay.robotId));
  writer.unsigned(Math.max(0, profile.sensorRigs.findIndex((rig) => rig.id === replay.sensorRigId)));
  writer.unsigned(frames[0].lidar.length);
  writer.unsigned(Math.round(replay.arena.widthMeters * 100));
  writer.unsigned(Math.round(replay.arena.heightMeters * 100));
  writer.unsigned(replay.steps);
  writer.unsigned(REASONS.indexOf(replay.reason) * 2 + (replay.success ? 1 : 0));
  writer.unsigned(millimetres(frames[0].goalX));
  writer.unsigned(millimetres(frames[0].goalY));
  writer.unsigned(obstacles.length);
  for (const obstacle of obstacles) {
    writer.signed(millimetres(obstacle.x));
    writer.signed(millimetres(obstacle.y));
    writer.unsigned(millimetres(obstacle.width));
    writer.unsigned(millimetres(obstacle.height));
    writer.unsigned(obstacle.moving ? 1 : 0);
  }
  writer.unsigned(frames.length);
  let heading = headingStep(frames[0].heading);
  const unwrappedHeadings = frames.map((frame) => {
    const turn = (headingStep(frame.heading) - heading % HEADING_STEPS + 2 * HEADING_STEPS) % HEADING_STEPS;
    heading += turn >= HEADING_STEPS / 2 ? turn - HEADING_STEPS : turn;
    return heading;
  });
  writeSeries(writer, frames.map((frame) => millimetres(frame.x)));
  writeSeries(writer, frames.map((frame) => millimetres(frame.y)));
  writeSeries(writer, unwrappedHeadings);
  for (const index of movers) {
    writeSeries(writer, frames.map((frame) => millimetres(frame.obstacles[index].x)));
    writeSeries(writer, frames.map((frame) => millimetres(frame.obstacles[index].y)));
  }
  return writer.result();
}

function deserialize(bytes: Uint8Array): LinkedReplay {
  const reader = new ByteReader(bytes);
  if (reader.unsigned() !== REPLAY_LINK_SCHEMA) throw new Error("unknown schema");
  const lesson = lessonFromCode(reader.unsigned());
  const robotId = ROBOT_IDS[reader.bounded(ROBOT_IDS.length - 1)];
  const rigs = getRobotProfile(robotId).sensorRigs;
  const sensorRigId = rigs[reader.bounded(rigs.length - 1)].id;
  // The canvas draws the 2-D lidar; a rig without one would stop it.
  if (robotSelectionProblems(robotId, sensorRigId).length > 0) throw new Error("rig without lidar");
  const rayCount = reader.unsigned();
  const lidarRays = LIDAR_RAY_OPTIONS.find((option) => option === rayCount);
  if (lidarRays === undefined) throw new Error("not a ray count the app trains with");
  // The app's own floor rule, so poses are clamped to the floor the canvas draws.
  const arena = normalizeArenaDimensions({
    widthMeters: reader.bounded(ARENA_MAX_METERS * 100) / 100,
    heightMeters: reader.bounded(ARENA_MAX_METERS * 100) / 100,
  });
  const width = millimetres(arena.widthMeters);
  const height = millimetres(arena.heightMeters);
  const steps = reader.bounded(MAX_STEPS);
  if (steps < 1) throw new Error("no steps");
  const outcome = reader.bounded(REASONS.length * 2 - 1);
  const goalX = metres(clamp(reader.unsigned(), 0, width));
  const goalY = metres(clamp(reader.unsigned(), 0, height));
  const obstacles: Obstacle[] = Array.from({ length: reader.bounded(MAX_OBSTACLES) }, () => {
    const obstacle: Obstacle = {
      x: metres(clamp(reader.signed(), -width, width)),
      y: metres(clamp(reader.signed(), -height, height)),
      width: metres(clamp(reader.unsigned(), 0, width)),
      height: metres(clamp(reader.unsigned(), 0, height)),
    };
    if (reader.bounded(1) === 1) obstacle.moving = true;
    return obstacle;
  });
  const frameCount = reader.bounded(MAX_FRAMES);
  if (frameCount < 1) throw new Error("no frames");
  const xs = readSeries(reader, frameCount).map((x) => metres(clamp(x, 0, width)));
  const ys = readSeries(reader, frameCount).map((y) => metres(clamp(y, 0, height)));
  const headings = readSeries(reader, frameCount).map((step) => headingFromStep(((step % HEADING_STEPS) + HEADING_STEPS) % HEADING_STEPS));
  const moverPaths = new Map(obstacles.flatMap((obstacle, index) => obstacle.moving ? [[index, {
    xs: readSeries(reader, frameCount).map((x) => metres(clamp(x, -width, width))),
    ys: readSeries(reader, frameCount).map((y) => metres(clamp(y, -height, height))),
  }] as const] : []));
  const frames: ReplayFrame[] = xs.map((x, frame) => ({
    x,
    y: ys[frame],
    heading: headings[frame],
    goalX,
    goalY,
    lidar: new Array(lidarRays).fill(0),
    obstacles: obstacles.map((obstacle, index) => {
      const path = moverPaths.get(index);
      return path ? { ...obstacle, x: path.xs[frame], y: path.ys[frame] } : { ...obstacle };
    }),
  }));
  if (!reader.done) throw new Error("trailing bytes");
  return {
    lesson,
    robotId,
    sensorRigId,
    arena,
    steps,
    success: outcome % 2 === 1,
    reason: REASONS[Math.floor(outcome / 2)],
    frames,
  };
}

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(text: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error("not base64url");
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function transform(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream, limit: number) {
  const writer = stream.writable.getWriter();
  void writer.write(bytes).then(() => writer.close()).catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    // A deflate bomb stops here instead of filling the tab's memory.
    if (length > limit) {
      await reader.cancel();
      throw new Error("payload too large");
    }
    chunks.push(value);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

/** The fragment for a run; throws on a replay without frames or one too long to link. */
export async function encodeReplayPayload(replay: LinkableReplay) {
  if (replay.frames.length === 0) throw new Error("a replay link needs frames");
  const bytes = serialize(quantizeReplay(replay));
  const payload = base64url(await transform(bytes, new CompressionStream("deflate-raw"), Number.POSITIVE_INFINITY));
  // Never hand out a link the decoder refuses.
  if (payload.length > MAX_PAYLOAD_CHARACTERS || bytes.length > MAX_DECODED_BYTES || replay.frames.length > MAX_FRAMES || replay.frames[0].obstacles.length > MAX_OBSTACLES) {
    throw new Error("replay link too long");
  }
  return payload;
}

/** Whether this browser can read a link: some have DecompressionStream without "deflate-raw". */
export function replayLinksSupported() {
  try {
    new DecompressionStream("deflate-raw");
    return true;
  } catch {
    return false;
  }
}

/** The run in a fragment, or null for anything malformed, tampered or oversized. */
export async function decodeReplayPayload(payload: string): Promise<LinkedReplay | null> {
  if (payload.length === 0 || payload.length > MAX_PAYLOAD_CHARACTERS) return null;
  try {
    return deserialize(await transform(fromBase64url(payload), new DecompressionStream("deflate-raw"), MAX_DECODED_BYTES));
  } catch {
    return null;
  }
}

/** The full link for a run, on the given origin. */
export async function replayLink(origin: string, replay: LinkableReplay) {
  const url = new URL("/replay/", origin);
  url.hash = await encodeReplayPayload(replay);
  return url.toString();
}

/**
 * For the "not found" page's HTML: links shared before the site had no server read
 * `/replay/<level>-<steps>-<robot>#<payload>`. The payload alone carries the run, so the script
 * opens it on the replay page before the "not found" text is painted.
 */
export function oldReplayLinkScript() {
  return 'if(/^\\/replay\\/[^/]+\\/?$/.test(location.pathname))location.replace("/replay/"+location.hash)';
}
