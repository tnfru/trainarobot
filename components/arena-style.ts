import { gridStepMeters } from "../lib/arena";
import { GOAL_PHYSICAL_RADIUS_METERS } from "../lib/goal";
import { lidarEndpoint, lidarVisibilityPolygon, scanLidar } from "../lib/lidar";
import type { ArenaDimensions, Obstacle, ReplayFrame } from "../lib/types";

/**
 * The arena's look: floor, walls, goal beacon, trail, lidar hits, obstacles and the
 * robot's halo with its heading. Colours come from the theme tokens in `app/globals.css`
 * (`--canvas-*`), so light and dark keep one drawing.
 */
export type ArenaPalette = {
  floorStart: string;
  floorEnd: string;
  grid: string;
  gridMajor: string;
  wall: string;
  wallShade: string;
  target: string;
  targetGlow: string;
  trail: string;
  lidar: string;
  lidarFill: string;
  lidarHit: string;
  robot: string;
  obstacle: string;
  obstacleTop: string;
  obstacleSide: string;
  shadow: string;
};

const TOKENS: Record<keyof ArenaPalette, string> = {
  floorStart: "--canvas-floor-start",
  floorEnd: "--canvas-floor-end",
  grid: "--canvas-grid",
  gridMajor: "--canvas-grid-major",
  wall: "--canvas-wall",
  wallShade: "--canvas-wall-shade",
  target: "--canvas-target",
  targetGlow: "--canvas-target-fill",
  trail: "--canvas-trail",
  lidar: "--canvas-lidar",
  lidarFill: "--canvas-lidar-fill",
  lidarHit: "--canvas-lidar-hit",
  robot: "--canvas-robot",
  obstacle: "--canvas-obstacle",
  obstacleTop: "--canvas-obstacle-top",
  obstacleSide: "--canvas-obstacle-side",
  shadow: "--canvas-shadow",
};

let cachedPalette: { theme: string | undefined; palette: ArenaPalette } | null = null;

/** The palette of the current theme; read again only when the theme changes. */
export function arenaPalette(): ArenaPalette {
  const theme = document.documentElement.dataset.theme;
  if (cachedPalette && cachedPalette.theme === theme) return cachedPalette.palette;
  const style = getComputedStyle(document.documentElement);
  const palette = Object.fromEntries(Object.entries(TOKENS).map(([key, token]) => [key, style.getPropertyValue(token).trim()])) as ArenaPalette;
  // A frame before the stylesheet arrives (dev server) reads empty tokens: never keep those.
  if (palette.floorStart) cachedPalette = { theme, palette };
  return palette;
}

// One painted floor per canvas: redrawn only when size, theme or arena change.
const floorLayers = new WeakMap<CanvasRenderingContext2D, { key: string; layer: HTMLCanvasElement }>();

function paintFloor(context: CanvasRenderingContext2D, width: number, height: number, arena: ArenaDimensions, palette: ArenaPalette) {
  const pixelsPerMeter = Math.min(width / arena.widthMeters, height / arena.heightMeters);
  const light = context.createRadialGradient(width * .5, height * .4, 0, width * .5, height * .45, Math.max(width, height) * .72);
  light.addColorStop(0, palette.floorStart);
  light.addColorStop(1, palette.floorEnd);
  context.fillStyle = light;
  context.fillRect(0, 0, width, height);

  const step = gridStepMeters(pixelsPerMeter);
  // Whole metres stand out when the grid is finer than a metre.
  const majorEvery = step < 1 ? Math.round(1 / step) : 0;
  const lines = (count: number, along: (offset: number) => [number, number, number, number]) => {
    for (let index = 0; index <= count; index += 1) {
      const major = majorEvery > 0 && index % majorEvery === 0;
      context.strokeStyle = major ? palette.gridMajor : palette.grid;
      context.lineWidth = major ? 1.5 : 1;
      const [x1, y1, x2, y2] = along(index * step * pixelsPerMeter);
      context.beginPath(); context.moveTo(x1, y1); context.lineTo(x2, y2); context.stroke();
    }
  };
  lines(Math.floor(arena.widthMeters / step + 1e-6), (x) => [x, 0, x, height]);
  lines(Math.floor(arena.heightMeters / step + 1e-6), (y) => [0, y, width, y]);

  // The walls cast a soft shade onto the floor, then the rim marks the edge physics collides with.
  const shade = Math.min(28, Math.max(8, pixelsPerMeter * .12));
  const edges: Array<[number, number, number, number, number, number, number, number]> = [
    [0, 0, 0, shade, 0, 0, width, shade],
    [0, height, 0, height - shade, 0, height - shade, width, shade],
    [0, 0, shade, 0, 0, 0, shade, height],
    [width, 0, width - shade, 0, width - shade, 0, shade, height],
  ];
  for (const [x1, y1, x2, y2, x, y, w, h] of edges) {
    const gradient = context.createLinearGradient(x1, y1, x2, y2);
    gradient.addColorStop(0, palette.wallShade);
    gradient.addColorStop(1, "transparent");
    context.fillStyle = gradient;
    context.fillRect(x, y, w, h);
  }
  const rim = Math.min(7, Math.max(3, pixelsPerMeter * .022));
  context.strokeStyle = palette.wall;
  context.lineWidth = rim;
  context.strokeRect(rim / 2, rim / 2, width - rim, height - rim);
}

/** The floor with its grid, the wall shade and the wall rim, painted once and copied per frame. */
export function drawFloor(context: CanvasRenderingContext2D, width: number, height: number, arena: ArenaDimensions, palette: ArenaPalette) {
  const ratio = context.canvas.width / Math.max(width, 1);
  const key = `${width}x${height}@${ratio}|${arena.widthMeters}x${arena.heightMeters}|${palette.floorStart}|${palette.wall}`;
  let cached = floorLayers.get(context);
  if (cached?.key !== key) {
    const layer = document.createElement("canvas");
    layer.width = Math.max(1, Math.round(width * ratio));
    layer.height = Math.max(1, Math.round(height * ratio));
    const layerContext = layer.getContext("2d");
    if (!layerContext) return;
    layerContext.scale(ratio, ratio);
    paintFloor(layerContext, width, height, arena, palette);
    cached = { key, layer };
    floorLayers.set(context, cached);
  }
  context.drawImage(cached.layer, 0, 0, width, height);
}

export function drawObstacle(context: CanvasRenderingContext2D, obstacle: Obstacle, pixelsPerMeter: number, palette: ArenaPalette) {
  const x = obstacle.x * pixelsPerMeter;
  const y = obstacle.y * pixelsPerMeter;
  const obstacleWidth = obstacle.width * pixelsPerMeter;
  const obstacleHeight = obstacle.height * pixelsPerMeter;
  const lift = Math.min(10, Math.max(3, Math.min(obstacleWidth, obstacleHeight) * .18));

  context.fillStyle = palette.shadow;
  context.fillRect(x + lift * 1.2, y + lift * 1.4, obstacleWidth, obstacleHeight);

  context.fillStyle = obstacle.moving ? "#b93620" : palette.obstacle;
  context.fillRect(x, y, obstacleWidth, obstacleHeight);

  context.beginPath();
  context.moveTo(x, y);
  context.lineTo(x + lift, y - lift);
  context.lineTo(x + obstacleWidth + lift, y - lift);
  context.lineTo(x + obstacleWidth, y);
  context.closePath();
  context.fillStyle = obstacle.moving ? "#f06b4d" : palette.obstacleTop;
  context.fill();

  context.beginPath();
  context.moveTo(x + obstacleWidth, y);
  context.lineTo(x + obstacleWidth + lift, y - lift);
  context.lineTo(x + obstacleWidth + lift, y + obstacleHeight - lift);
  context.lineTo(x + obstacleWidth, y + obstacleHeight);
  context.closePath();
  context.fillStyle = obstacle.moving ? "#8f2817" : palette.obstacleSide;
  context.fill();

  if (!obstacle.moving) return;
  context.save();
  context.beginPath();
  context.rect(x, y, obstacleWidth, obstacleHeight);
  context.clip();
  context.strokeStyle = "rgba(255,255,255,.34)";
  context.lineWidth = 1.5;
  for (let offset = -obstacleHeight; offset < obstacleWidth + obstacleHeight; offset += 13) {
    context.beginPath();
    context.moveTo(x + offset, y + obstacleHeight);
    context.lineTo(x + offset + obstacleHeight, y);
    context.stroke();
  }
  context.restore();
}

/** What the lidar sees: the visible field, and a bright dot wherever a ray hits something. */
export function drawLidarField(
  context: CanvasRenderingContext2D,
  frame: ReplayFrame,
  arena: ArenaDimensions,
  pixelsPerMeter: number,
  range: number,
  fieldOfViewRadians: number,
  pulse: number,
  palette: ArenaPalette,
) {
  const points = lidarVisibilityPolygon(frame.x, frame.y, frame.heading, frame.obstacles, range, fieldOfViewRadians, arena);
  const readings = scanLidar(frame.x, frame.y, frame.heading, frame.obstacles, frame.lidar.length, range, fieldOfViewRadians, arena);

  context.save();
  context.beginPath();
  points.forEach((point, index) => {
    if (index === 0) context.moveTo(point.x * pixelsPerMeter, point.y * pixelsPerMeter);
    else context.lineTo(point.x * pixelsPerMeter, point.y * pixelsPerMeter);
  });
  context.closePath();
  context.globalAlpha = .85 + pulse * .15;
  context.fillStyle = palette.lidarFill;
  context.fill();
  context.globalAlpha = 1;
  context.strokeStyle = palette.lidar;
  context.lineWidth = 1.25;
  context.stroke();

  const dot = Math.max(2, pixelsPerMeter * .009);
  context.fillStyle = palette.lidarHit;
  readings.forEach((reading, ray) => {
    if (reading >= .995) return;
    const end = lidarEndpoint(frame.x, frame.y, frame.heading, reading, ray, readings.length, range, fieldOfViewRadians);
    const x = end.x * pixelsPerMeter;
    const y = end.y * pixelsPerMeter;
    context.globalAlpha = .28;
    context.beginPath(); context.arc(x, y, dot * 2.4, 0, Math.PI * 2); context.fill();
    context.globalAlpha = 1;
    context.beginPath(); context.arc(x, y, dot, 0, Math.PI * 2); context.fill();
  });
  context.restore();
}

/** The goal as a beacon: a glow, two rings that ripple outward, and a solid core of the goal's physical size. */
export function drawGoal(context: CanvasRenderingContext2D, x: number, y: number, pixelsPerMeter: number, now: number, palette: ArenaPalette) {
  const core = Math.max(6, GOAL_PHYSICAL_RADIUS_METERS * pixelsPerMeter);
  const reach = Math.max(core * 4, .3 * pixelsPerMeter);
  context.save();
  const glow = context.createRadialGradient(x, y, core * .5, x, y, reach);
  glow.addColorStop(0, palette.targetGlow);
  glow.addColorStop(1, "transparent");
  context.fillStyle = glow;
  context.beginPath(); context.arc(x, y, reach, 0, Math.PI * 2); context.fill();

  context.strokeStyle = palette.target;
  context.lineWidth = 2;
  for (const offset of [0, .5]) {
    const phase = (now / 1800 + offset) % 1;
    context.globalAlpha = (1 - phase) * .8;
    context.beginPath(); context.arc(x, y, core + (reach - core) * phase, 0, Math.PI * 2); context.stroke();
  }
  context.globalAlpha = 1;
  context.fillStyle = palette.target;
  context.beginPath(); context.arc(x, y, core, 0, Math.PI * 2); context.fill();
  context.fillStyle = "#fff";
  context.beginPath(); context.arc(x, y, core * .4, 0, Math.PI * 2); context.fill();
  context.restore();
}

const TRAIL_BANDS = 6;

/** The path driven so far, fading out toward its oldest part. */
export function drawTrail(context: CanvasRenderingContext2D, trail: ReplayFrame[], pixelsPerMeter: number, palette: ArenaPalette) {
  if (trail.length < 2) return;
  const width = Math.max(2.5, pixelsPerMeter * .018);
  const band = Math.ceil((trail.length - 1) / TRAIL_BANDS);
  context.save();
  context.strokeStyle = palette.trail;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (let start = 0, index = 0; start < trail.length - 1; start += band, index += 1) {
    const share = (index + 1) / Math.ceil((trail.length - 1) / band);
    context.globalAlpha = .2 + share * .8;
    context.lineWidth = width * (.55 + share * .45);
    context.beginPath();
    for (let point = start; point <= Math.min(start + band, trail.length - 1); point += 1) {
      const x = trail[point].x * pixelsPerMeter;
      const y = trail[point].y * pixelsPerMeter;
      if (point === start) context.moveTo(x, y); else context.lineTo(x, y);
    }
    context.stroke();
  }
  context.restore();
}

/** A glow under the robot and a chevron ahead of it, so robot and heading read at a glance at any size. */
export function drawRobotMarker(context: CanvasRenderingContext2D, x: number, y: number, heading: number, radiusPixels: number, palette: ArenaPalette) {
  const halo = radiusPixels * 1.9;
  context.save();
  const glow = context.createRadialGradient(x, y, radiusPixels * .6, x, y, halo);
  glow.addColorStop(0, palette.robot);
  glow.addColorStop(1, "transparent");
  context.globalAlpha = .5;
  context.fillStyle = glow;
  context.beginPath(); context.arc(x, y, halo, 0, Math.PI * 2); context.fill();

  context.globalAlpha = 1;
  context.translate(x, y);
  context.rotate(heading);
  const tip = radiusPixels * 1.95;
  const size = Math.max(7, radiusPixels * .5);
  context.fillStyle = palette.robot;
  context.beginPath();
  context.moveTo(tip, 0);
  context.lineTo(tip - size * 1.3, -size);
  context.lineTo(tip - size * .75, 0);
  context.lineTo(tip - size * 1.3, size);
  context.closePath();
  context.fill();
  context.restore();
}
