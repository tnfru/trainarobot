// The simulated laser scanner: distances, limits and the area drawn on screen.
import {
  clipAndNormalizeLidar,
  LIDAR_RANGE,
  lidarEndpoint,
  lidarVisibilityPolygon,
  scanLidar,
} from "../lib/lidar.ts";

const exactScan = scanLidar(0.1, 0.5, 0, [{ x: 0.4, y: 0.4, width: 0.2, height: 0.2 }], 24);
const exactHitDistance = exactScan[0] * LIDAR_RANGE;
if (Math.abs(exactHitDistance - 0.3) > 1e-12) throw new Error(`Lidar missed exact obstacle edge: ${exactHitDistance}`);
const exactEndpoint = lidarEndpoint(0.1, 0.5, 0, exactScan[0], 0, exactScan.length);
if (Math.abs(exactEndpoint.x - 0.4) > 1e-12 || Math.abs(exactEndpoint.y - 0.5) > 1e-12) {
  throw new Error(`Lidar endpoint did not match obstacle edge: ${exactEndpoint.x},${exactEndpoint.y}`);
}
const clippedScan = clipAndNormalizeLidar([0.125, 0.5, 1], 0.8, 0.4);
if (clippedScan.join(",") !== "0.25,1,1") {
  throw new Error(`Simulation Lidar was not clipped into the policy contract: ${clippedScan}`);
}

const visibilityObstacle = { x: 0.4, y: 0.3, width: 0.2, height: 0.2 };
const visibility = lidarVisibilityPolygon(0.5, 0.8, -Math.PI / 2, [visibilityObstacle]);
for (let index = 0; index < visibility.length; index += 1) {
  const first = visibility[index];
  const second = visibility[(index + 1) % visibility.length];
  for (let sample = 1; sample < 20; sample += 1) {
    const progress = sample / 20;
    const x = first.x + (second.x - first.x) * progress;
    const y = first.y + (second.y - first.y) * progress;
    const crossesObstacle = x > visibilityObstacle.x + 1e-8 && x < visibilityObstacle.x + visibilityObstacle.width - 1e-8
      && y > visibilityObstacle.y + 1e-8 && y < visibilityObstacle.y + visibilityObstacle.height - 1e-8;
    if (crossesObstacle) throw new Error(`Lidar visibility outline crossed an obstacle at ${x},${y}`);
  }
}

const halfTurnVisibility = lidarVisibilityPolygon(0.5, 0.5, 0, [], LIDAR_RANGE, Math.PI);
if (halfTurnVisibility.length <= 2
  || halfTurnVisibility.some((point) => point.x < 0.5 - 1e-9)
  || halfTurnVisibility[0].x !== 0.5
  || halfTurnVisibility.at(-1)?.x !== 0.5) {
  throw new Error("180-degree lidar visualization leaked behind the robot");
}

console.log("Laser scanner passed");
