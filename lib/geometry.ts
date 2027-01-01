import type { Obstacle } from "./types.ts";
import type { ArenaDimensions } from "./types.ts";
import { DEFAULT_ARENA } from "./arena.ts";

export type CanvasTransform = {
  a: number;
  b: number;
  c: number;
  d: number;
};

export type CollisionFootprint =
  | { shape: "circle"; diameter: number }
  | { shape: "rectangle"; length: number; width: number };

export type RobotPose = {
  x: number;
  y: number;
  heading: number;
};

const CONTACT_EPSILON = 1e-10;
// A 10 nm world-space tolerance is far below one rendered pixel, but lets the
// interval sweep fail closed at tangential contact despite floating-point noise.
const SWEEP_CONTACT_TOLERANCE = 1e-8;

export type ObstacleSweep = {
  at: (progress: number) => Obstacle[];
  maximumCenterSpeeds: number[];
};

// Preserves the robot's local aspect ratio while projecting its world heading onto a non-square canvas.
export function robotCanvasTransform(canvasWidth: number, canvasHeight: number, heading: number): CanvasTransform {
  const screenHeading = Math.atan2(Math.sin(heading) * canvasHeight, Math.cos(heading) * canvasWidth);
  const cosine = Math.cos(screenHeading);
  const sine = Math.sin(screenHeading);
  const scale = Math.sqrt(canvasWidth * canvasHeight);
  return {
    a: cosine * scale,
    b: sine * scale,
    c: -sine * scale,
    d: cosine * scale,
  };
}

export function transformRobotPoint(
  transform: CanvasTransform,
  forward: number,
  lateral: number,
) {
  return {
    x: transform.a * forward + transform.c * lateral,
    y: transform.b * forward + transform.d * lateral,
  };
}

function footprintBoundingRadius(footprint: CollisionFootprint) {
  if (footprint.shape === "circle") return footprint.diameter / 2;
  return Math.hypot(footprint.length, footprint.width) / 2;
}

function wrapAngle(value: number) {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

function footprintProjectedHalfExtents(footprint: CollisionFootprint, heading: number) {
  const cosine = Math.abs(Math.cos(heading));
  const sine = Math.abs(Math.sin(heading));
  if (footprint.shape === "circle") {
    const radius = footprint.diameter / 2;
    return { x: radius, y: radius };
  }
  return {
    x: cosine * footprint.length / 2 + sine * footprint.width / 2,
    y: sine * footprint.length / 2 + cosine * footprint.width / 2,
  };
}

export function footprintIntersectsArena(
  footprint: CollisionFootprint,
  pose: RobotPose,
  arena: ArenaDimensions = DEFAULT_ARENA,
) {
  const halfExtent = footprintProjectedHalfExtents(footprint, pose.heading);
  return pose.x - halfExtent.x <= CONTACT_EPSILON
    || pose.x + halfExtent.x >= arena.widthMeters - CONTACT_EPSILON
    || pose.y - halfExtent.y <= CONTACT_EPSILON
    || pose.y + halfExtent.y >= arena.heightMeters - CONTACT_EPSILON;
}

function circleIntersectsObstacle(footprint: Extract<CollisionFootprint, { shape: "circle" }>, pose: RobotPose, obstacle: Obstacle) {
  const closestX = Math.max(obstacle.x, Math.min(pose.x, obstacle.x + obstacle.width));
  const closestY = Math.max(obstacle.y, Math.min(pose.y, obstacle.y + obstacle.height));
  const deltaX = pose.x - closestX;
  const deltaY = pose.y - closestY;
  const radius = footprint.diameter / 2;
  return deltaX * deltaX + deltaY * deltaY <= radius * radius + CONTACT_EPSILON;
}

function rectangleIntersectsObstacle(
  footprint: Extract<CollisionFootprint, { shape: "rectangle" }>,
  pose: RobotPose,
  obstacle: Obstacle,
) {
  const obstacleHalfWidth = obstacle.width / 2;
  const obstacleHalfHeight = obstacle.height / 2;
  const deltaX = pose.x - (obstacle.x + obstacleHalfWidth);
  const deltaY = pose.y - (obstacle.y + obstacleHalfHeight);
  const halfLength = footprint.length / 2;
  const halfWidth = footprint.width / 2;
  const cosine = Math.cos(pose.heading);
  const sine = Math.sin(pose.heading);
  const absoluteCosine = Math.abs(cosine);
  const absoluteSine = Math.abs(sine);

  // Separating-axis test for an oriented robot rectangle against an arena-aligned box.
  if (Math.abs(deltaX) > obstacleHalfWidth + absoluteCosine * halfLength + absoluteSine * halfWidth + CONTACT_EPSILON) return false;
  if (Math.abs(deltaY) > obstacleHalfHeight + absoluteSine * halfLength + absoluteCosine * halfWidth + CONTACT_EPSILON) return false;
  if (Math.abs(deltaX * cosine + deltaY * sine)
    > halfLength + obstacleHalfWidth * absoluteCosine + obstacleHalfHeight * absoluteSine + CONTACT_EPSILON) return false;
  if (Math.abs(-deltaX * sine + deltaY * cosine)
    > halfWidth + obstacleHalfWidth * absoluteSine + obstacleHalfHeight * absoluteCosine + CONTACT_EPSILON) return false;
  return true;
}

export function footprintIntersectsObstacle(footprint: CollisionFootprint, pose: RobotPose, obstacle: Obstacle) {
  return footprint.shape === "circle"
    ? circleIntersectsObstacle(footprint, pose, obstacle)
    : rectangleIntersectsObstacle(footprint, pose, obstacle);
}

export function poseCollides(
  footprint: CollisionFootprint,
  pose: RobotPose,
  obstacles: Obstacle[],
  arena: ArenaDimensions = DEFAULT_ARENA,
) {
  return footprintIntersectsArena(footprint, pose, arena)
    || obstacles.some((obstacle) => footprintIntersectsObstacle(footprint, pose, obstacle));
}

export function interpolatePose(first: RobotPose, second: RobotPose, progress: number): RobotPose {
  const angleDelta = wrapAngle(second.heading - first.heading);
  return {
    x: first.x + (second.x - first.x) * progress,
    y: first.y + (second.y - first.y) * progress,
    heading: wrapAngle(first.heading + angleDelta * progress),
  };
}

export function interpolateObstacles(first: Obstacle[], second: Obstacle[], progress: number) {
  return first.map((obstacle, index) => {
    const target = second[index] ?? obstacle;
    return {
      ...target,
      x: obstacle.x + (target.x - obstacle.x) * progress,
      y: obstacle.y + (target.y - obstacle.y) * progress,
    };
  });
}

function pointToAxisAlignedBoxDistance(
  x: number,
  y: number,
  centerX: number,
  centerY: number,
  halfWidth: number,
  halfHeight: number,
) {
  return Math.hypot(
    Math.max(Math.abs(x - centerX) - halfWidth, 0),
    Math.max(Math.abs(y - centerY) - halfHeight, 0),
  );
}

function circleObstacleSeparation(
  footprint: Extract<CollisionFootprint, { shape: "circle" }>,
  pose: RobotPose,
  obstacle: Obstacle,
) {
  const distance = pointToAxisAlignedBoxDistance(
    pose.x,
    pose.y,
    obstacle.x + obstacle.width / 2,
    obstacle.y + obstacle.height / 2,
    obstacle.width / 2,
    obstacle.height / 2,
  );
  return Math.max(distance - footprint.diameter / 2, 0);
}

function rectangleObstacleSeparation(
  footprint: Extract<CollisionFootprint, { shape: "rectangle" }>,
  pose: RobotPose,
  obstacle: Obstacle,
) {
  if (rectangleIntersectsObstacle(footprint, pose, obstacle)) return 0;

  const halfLength = footprint.length / 2;
  const halfWidth = footprint.width / 2;
  const cosine = Math.cos(pose.heading);
  const sine = Math.sin(pose.heading);
  const obstacleCenterX = obstacle.x + obstacle.width / 2;
  const obstacleCenterY = obstacle.y + obstacle.height / 2;
  const robotCorners = [
    { forward: -halfLength, lateral: -halfWidth },
    { forward: -halfLength, lateral: halfWidth },
    { forward: halfLength, lateral: -halfWidth },
    { forward: halfLength, lateral: halfWidth },
  ];
  const obstacleCorners = [
    { x: obstacle.x, y: obstacle.y },
    { x: obstacle.x + obstacle.width, y: obstacle.y },
    { x: obstacle.x, y: obstacle.y + obstacle.height },
    { x: obstacle.x + obstacle.width, y: obstacle.y + obstacle.height },
  ];
  let separation = Number.POSITIVE_INFINITY;

  for (const corner of robotCorners) {
    const x = pose.x + cosine * corner.forward - sine * corner.lateral;
    const y = pose.y + sine * corner.forward + cosine * corner.lateral;
    separation = Math.min(separation, pointToAxisAlignedBoxDistance(
      x,
      y,
      obstacleCenterX,
      obstacleCenterY,
      obstacle.width / 2,
      obstacle.height / 2,
    ));
  }
  for (const corner of obstacleCorners) {
    const deltaX = corner.x - pose.x;
    const deltaY = corner.y - pose.y;
    const localForward = deltaX * cosine + deltaY * sine;
    const localLateral = -deltaX * sine + deltaY * cosine;
    separation = Math.min(separation, pointToAxisAlignedBoxDistance(
      localForward,
      localLateral,
      0,
      0,
      halfLength,
      halfWidth,
    ));
  }
  return separation;
}

function footprintObstacleSeparation(footprint: CollisionFootprint, pose: RobotPose, obstacle: Obstacle) {
  return footprint.shape === "circle"
    ? circleObstacleSeparation(footprint, pose, obstacle)
    : rectangleObstacleSeparation(footprint, pose, obstacle);
}

function footprintArenaSeparation(footprint: CollisionFootprint, pose: RobotPose, arena: ArenaDimensions) {
  if (footprintIntersectsArena(footprint, pose, arena)) return 0;
  const halfExtent = footprintProjectedHalfExtents(footprint, pose.heading);
  return Math.max(Math.min(
    pose.x - halfExtent.x,
    arena.widthMeters - pose.x - halfExtent.x,
    pose.y - halfExtent.y,
    arena.heightMeters - pose.y - halfExtent.y,
  ), 0);
}

function rectanglesOverlap(
  first: { minimumX: number; maximumX: number; minimumY: number; maximumY: number },
  second: { minimumX: number; maximumX: number; minimumY: number; maximumY: number },
) {
  return first.minimumX <= second.maximumX
    && first.maximumX >= second.minimumX
    && first.minimumY <= second.maximumY
    && first.maximumY >= second.minimumY;
}

export function firstSweptCollisionTime(
  footprint: CollisionFootprint,
  firstPose: RobotPose,
  secondPose: RobotPose,
  obstacleSweep: ObstacleSweep,
  arena: ArenaDimensions = DEFAULT_ARENA,
): number | null {
  const obstaclesAt = (progress: number) => obstacleSweep.at(Math.max(0, Math.min(1, progress)));
  const firstObstacles = obstaclesAt(0);
  if (poseCollides(footprint, firstPose, firstObstacles, arena)) return 0;

  const angleDelta = wrapAngle(secondPose.heading - firstPose.heading);
  const radius = footprintBoundingRadius(footprint);
  const robotPointSpeed = Math.hypot(secondPose.x - firstPose.x, secondPose.y - firstPose.y)
    + radius * Math.abs(angleDelta);
  const robotSweep = {
    minimumX: Math.min(firstPose.x, secondPose.x) - radius,
    maximumX: Math.max(firstPose.x, secondPose.x) + radius,
    minimumY: Math.min(firstPose.y, secondPose.y) - radius,
    maximumY: Math.max(firstPose.y, secondPose.y) + radius,
  };
  const boundaryCandidate = robotSweep.minimumX <= 0
    || robotSweep.maximumX >= arena.widthMeters
    || robotSweep.minimumY <= 0
    || robotSweep.maximumY >= arena.heightMeters;
  const midpointObstacles = obstaclesAt(0.5);
  const candidateIndices = midpointObstacles.flatMap((obstacle, index) => {
    const maximumCenterSpeed = Math.max(0, obstacleSweep.maximumCenterSpeeds[index] ?? 0);
    const maximumHalfSweep = maximumCenterSpeed / 2;
    const obstacleBounds = {
      minimumX: obstacle.x - maximumHalfSweep,
      maximumX: obstacle.x + obstacle.width + maximumHalfSweep,
      minimumY: obstacle.y - maximumHalfSweep,
      maximumY: obstacle.y + obstacle.height + maximumHalfSweep,
    };
    return rectanglesOverlap(robotSweep, obstacleBounds) ? [index] : [];
  });
  if (!boundaryCandidate && candidateIndices.length === 0) return null;

  const maximumRelativeSpeed = Math.max(
    boundaryCandidate ? robotPointSpeed : 0,
    ...candidateIndices.map((index) => robotPointSpeed + Math.max(0, obstacleSweep.maximumCenterSpeeds[index] ?? 0)),
  );
  if (maximumRelativeSpeed <= CONTACT_EPSILON) return null;

  const timeTolerance = SWEEP_CONTACT_TOLERANCE / (maximumRelativeSpeed * 4);

  // Distance between convex bodies is Lipschitz-continuous. If midpoint
  // clearance exceeds the most either body can travel over half an interval,
  // the complete interval is safe. Otherwise split left-first until contact is
  // resolved below the documented world-space render tolerance. This catches
  // tunneling and isolated tangencies without a fixed temporal sample grid.
  const searchInterval = (start: number, end: number): number | null => {
    const midpoint = (start + end) / 2;
    const midpointPose = interpolatePose(firstPose, secondPose, midpoint);
    const obstacles = obstaclesAt(midpoint);
    const halfInterval = (end - start) / 2;
    const boundaryMayContact = boundaryCandidate
      && footprintArenaSeparation(footprint, midpointPose, arena) <= robotPointSpeed * halfInterval + SWEEP_CONTACT_TOLERANCE;
    const obstacleMayContact = candidateIndices.some((index) => footprintObstacleSeparation(
      footprint,
      midpointPose,
      obstacles[index] ?? midpointObstacles[index],
    ) <= (robotPointSpeed + Math.max(0, obstacleSweep.maximumCenterSpeeds[index] ?? 0)) * halfInterval
      + SWEEP_CONTACT_TOLERANCE);
    if (!boundaryMayContact && !obstacleMayContact) return null;
    if (end - start <= timeTolerance) return midpoint;
    const earlierContact = searchInterval(start, midpoint);
    if (earlierContact !== null) return earlierContact;
    if (footprintIntersectsArena(footprint, midpointPose, arena)
      || candidateIndices.some((index) => footprintIntersectsObstacle(
        footprint,
        midpointPose,
        obstacles[index] ?? midpointObstacles[index],
      ))) return midpoint;
    return searchInterval(midpoint, end);
  };

  return searchInterval(0, 1);
}

/** The footprint grown by `clearance` on every side. */
export function footprintWithClearance(footprint: CollisionFootprint, clearance: number): CollisionFootprint {
  return footprint.shape === "circle"
    ? { shape: "circle", diameter: footprint.diameter + clearance * 2 }
    : { shape: "rectangle", length: footprint.length + clearance * 2, width: footprint.width + clearance * 2 };
}
