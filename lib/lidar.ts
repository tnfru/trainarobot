import type { ArenaDimensions, Obstacle } from "./types";
import { DEFAULT_ARENA } from "./arena.ts";
import { DEFAULT_ROBOT_ID, getRobotProfile } from "./robots.ts";

export const LIDAR_RANGE = getRobotProfile(DEFAULT_ROBOT_ID).policyPreprocessing.lidar.clippingRangeMeters;
// The replay outline is independent from the policy input and runs only once per animation frame.
const VISUAL_LIDAR_RAYS = 360;

const DIRECTION_EPSILON = 1e-12;
const CORNER_EPSILON = 1e-6;
const FULL_TURN = Math.PI * 2;

function lidarAngle(heading: number, ray: number, rayCount: number, fieldOfViewRadians: number) {
  if (fieldOfViewRadians >= FULL_TURN - CORNER_EPSILON) return heading + (ray / rayCount) * FULL_TURN;
  if (rayCount <= 1) return heading;
  return heading - fieldOfViewRadians / 2 + (ray / (rayCount - 1)) * fieldOfViewRadians;
}

function distanceToArenaBoundary(x: number, y: number, directionX: number, directionY: number, arena: ArenaDimensions) {
  let distance = Number.POSITIVE_INFINITY;
  if (directionX > DIRECTION_EPSILON) distance = Math.min(distance, (arena.widthMeters - x) / directionX);
  if (directionX < -DIRECTION_EPSILON) distance = Math.min(distance, -x / directionX);
  if (directionY > DIRECTION_EPSILON) distance = Math.min(distance, (arena.heightMeters - y) / directionY);
  if (directionY < -DIRECTION_EPSILON) distance = Math.min(distance, -y / directionY);
  return distance;
}

function distanceToObstacle(x: number, y: number, directionX: number, directionY: number, obstacle: Obstacle) {
  let entry = Number.NEGATIVE_INFINITY;
  let exit = Number.POSITIVE_INFINITY;
  const axes = [
    [x, directionX, obstacle.x, obstacle.x + obstacle.width],
    [y, directionY, obstacle.y, obstacle.y + obstacle.height],
  ];

  for (const [origin, direction, minimum, maximum] of axes) {
    if (Math.abs(direction) < DIRECTION_EPSILON) {
      if (origin < minimum || origin > maximum) return Number.POSITIVE_INFINITY;
      continue;
    }

    let near = (minimum - origin) / direction;
    let far = (maximum - origin) / direction;
    if (near > far) [near, far] = [far, near];
    entry = Math.max(entry, near);
    exit = Math.min(exit, far);
    if (entry > exit) return Number.POSITIVE_INFINITY;
  }

  if (exit < 0) return Number.POSITIVE_INFINITY;
  return Math.max(entry, 0);
}

function lidarReading(x: number, y: number, angle: number, obstacles: Obstacle[], range: number, arena: ArenaDimensions) {
  const directionX = Math.cos(angle);
  const directionY = Math.sin(angle);
  const obstacleDistance = obstacles.reduce(
    (nearest, obstacle) => Math.min(nearest, distanceToObstacle(x, y, directionX, directionY, obstacle)),
    Number.POSITIVE_INFINITY,
  );
  const distance = Math.min(range, distanceToArenaBoundary(x, y, directionX, directionY, arena), obstacleDistance);
  return distance / range;
}

export function scanLidar(
  x: number,
  y: number,
  heading: number,
  obstacles: Obstacle[],
  rayCount: number,
  range = LIDAR_RANGE,
  fieldOfViewRadians = FULL_TURN,
  arena: ArenaDimensions = DEFAULT_ARENA,
) {
  return Array.from(
    { length: rayCount },
    (_, ray) => lidarReading(x, y, lidarAngle(heading, ray, rayCount, fieldOfViewRadians), obstacles, range, arena),
  );
}

export function clipAndNormalizeLidar(readings: number[], sourceRange: number, clippingRange: number) {
  return readings.map((reading) => Math.min(reading * sourceRange, clippingRange) / clippingRange);
}

export function lidarVisibilityPolygon(
  x: number,
  y: number,
  heading: number,
  obstacles: Obstacle[],
  range = LIDAR_RANGE,
  fieldOfViewRadians = FULL_TURN,
  arena: ArenaDimensions = DEFAULT_ARENA,
) {
  const fieldOfView = Math.max(CORNER_EPSILON, Math.min(FULL_TURN, fieldOfViewRadians));
  const fullField = fieldOfView >= FULL_TURN - CORNER_EPSILON;
  const startAngle = fullField ? heading : heading - fieldOfView / 2;
  const angles = Array.from(
    { length: VISUAL_LIDAR_RAYS },
    (_, ray) => fullField
      ? heading + (ray / VISUAL_LIDAR_RAYS) * FULL_TURN
      : startAngle + (ray / (VISUAL_LIDAR_RAYS - 1)) * fieldOfView,
  );
  const corners = [
    [0, 0], [arena.widthMeters, 0], [arena.widthMeters, arena.heightMeters], [0, arena.heightMeters],
    ...obstacles.flatMap((obstacle) => [
      [obstacle.x, obstacle.y],
      [obstacle.x + obstacle.width, obstacle.y],
      [obstacle.x + obstacle.width, obstacle.y + obstacle.height],
      [obstacle.x, obstacle.y + obstacle.height],
    ]),
  ];

  const relativeToStart = (angle: number) => ((angle - startAngle) % FULL_TURN + FULL_TURN) % FULL_TURN;

  for (const [cornerX, cornerY] of corners) {
    const angle = Math.atan2(cornerY - y, cornerX - x);
    for (const candidate of [angle - CORNER_EPSILON, angle, angle + CORNER_EPSILON]) {
      if (fullField || relativeToStart(candidate) <= fieldOfView + CORNER_EPSILON) angles.push(candidate);
    }
  }

  angles.sort((first, second) => relativeToStart(first) - relativeToStart(second));
  const boundary = angles.map((angle) => {
    const reading = lidarReading(x, y, angle, obstacles, range, arena);
    const distance = reading * range;
    return {
      x: x + Math.cos(angle) * distance,
      y: y + Math.sin(angle) * distance,
    };
  });
  return fullField ? boundary : [{ x, y }, ...boundary, { x, y }];
}

export function lidarEndpoint(
  x: number,
  y: number,
  heading: number,
  reading: number,
  ray: number,
  rayCount: number,
  range = LIDAR_RANGE,
  fieldOfViewRadians = FULL_TURN,
) {
  const angle = lidarAngle(heading, ray, rayCount, fieldOfViewRadians);
  const distance = Math.min(Math.max(reading, 0), 1) * range;
  return {
    x: x + Math.cos(angle) * distance,
    y: y + Math.sin(angle) * distance,
  };
}
