"use client";

import { useEffect, useRef } from "react";
import { replayArena } from "../lib/arena";
import { fixedLessonObstacles, lessonObstacles, lessonOfficeLayout } from "../lib/built-in-layouts";
import { resizeCanvasBuffer } from "../lib/canvas";
import { replayCursor } from "../lib/replay-timing";
import { goalVisibleMarginMeters } from "../lib/goal";
import { arenaPalette, drawFloor, drawGoal, drawLidarField, drawObstacle, drawRobotMarker, drawTrail } from "./arena-style";
import { drawHorizonRing } from "./course/horizon-ring";
import {
  defaultRobotSensorRigId,
  getRobotProfile,
  getRobotSensorRig,
  ROBOT_RENDER_STYLES,
  robotFootprintDimensions,
  type RobotId,
  type RobotLidarRaycast,
  type RobotProfile,
} from "../lib/robots";
import type { ArenaDimensions, CustomLevel, EpisodeReplay, Obstacle, ObstacleLayoutMode, ReplayFrame, ScenarioId } from "../lib/types";

/** What the arena needs to play a try: a training episode, or a frozen-test try of a checkpoint. */
export type ArenaReplay = Pick<EpisodeReplay, "frames" | "robotId" | "sensorRigId" | "arena"> & { episode?: number };

type Props = {
  scenario: ScenarioId;
  customLevel: CustomLevel;
  arena: ArenaDimensions;
  robotId: RobotId;
  sensorRigId: string;
  lidarRays: number;
  obstacleLayoutMode?: ObstacleLayoutMode;
  replay: ArenaReplay | null;
  /** Accessible name while a replay plays; defaults to the training episode's. */
  replayDescription?: string;
  playbackKey?: number;
  onReplayPlaybackStart?: (canvas: HTMLCanvasElement) => void;
  onReplayCursorEnd?: () => void;
  onReplayEnd: () => void;
  /** Lesson 5 draws the robot's effective horizon around it, in metres. */
  horizonRadiusMeters?: number | null;
  /** The replay frame on screen whenever it changes, for displays that follow the replay (Lesson 7's actions). */
  onReplayFrame?: (frame: ReplayFrame | null) => void;
};

const FRAME_DURATION = 85;

function previewFrame(scenario: ScenarioId, customLevel: CustomLevel, arena: ArenaDimensions, robotId: RobotId, lidarRays: number, obstacleLayoutMode: ObstacleLayoutMode): ReplayFrame {
  if (scenario === "custom") {
    const heading = Math.atan2(customLevel.goal.y - customLevel.robot.y, customLevel.goal.x - customLevel.robot.x);
    return {
      x: customLevel.robot.x,
      y: customLevel.robot.y,
      heading,
      goalX: customLevel.goal.x,
      goalY: customLevel.goal.y,
      lidar: new Array(lidarRays).fill(0.78),
      obstacles: customLevel.obstacles.map((obstacle) => ({ ...obstacle })),
    };
  }
  const office = lessonOfficeLayout(scenario, arena, { seed: 0, robotId });
  if (office) {
    return {
      x: office.robot.x,
      y: office.robot.y,
      heading: office.heading,
      goalX: office.goal.x,
      goalY: office.goal.y,
      lidar: new Array(lidarRays).fill(0.62),
      obstacles: office.obstacles.map((obstacle) => ({ ...obstacle })),
    };
  }
  const goalInset = goalVisibleMarginMeters(arena);
  return {
    x: scenario === 4 ? arena.widthMeters * 0.5 : 0.14,
    y: scenario === 4 ? arena.heightMeters - 0.12 : arena.heightMeters * 0.5,
    heading: scenario === 4 ? -Math.PI / 2 : 0.1,
    goalX: scenario === 4 ? arena.widthMeters * 0.52 : arena.widthMeters - goalInset,
    goalY: scenario === 4 ? goalInset : arena.heightMeters * 0.66,
    lidar: new Array(lidarRays).fill(scenario >= 3 ? 0.68 : 0.78),
    obstacles: obstacleLayoutMode === "fixed" ? fixedLessonObstacles(scenario, arena, { robotId }) : lessonObstacles(scenario, arena, { seed: 0, robotId }),
  };
}

function lerp(start: number, end: number, progress: number) {
  return start + (end - start) * progress;
}

function interpolateObstacle(first: Obstacle, second: Obstacle | undefined, progress: number): Obstacle {
  if (!second) return first;
  return { ...first, x: lerp(first.x, second.x, progress), y: lerp(first.y, second.y, progress) };
}

export function interpolateFrame(first: ReplayFrame, second: ReplayFrame | undefined, progress: number): ReplayFrame {
  if (!second) return first;
  const angleDelta = Math.atan2(Math.sin(second.heading - first.heading), Math.cos(second.heading - first.heading));
  return {
    x: lerp(first.x, second.x, progress),
    y: lerp(first.y, second.y, progress),
    heading: first.heading + angleDelta * progress,
    goalX: lerp(first.goalX, second.goalX, progress),
    goalY: lerp(first.goalY, second.goalY, progress),
    lidar: first.lidar.map((value, index) => lerp(value, second.lidar[index] ?? value, progress)),
    obstacles: first.obstacles.map((obstacle, index) => interpolateObstacle(obstacle, second.obstacles[index], progress)),
  };
}

function drawWheels(
  context: CanvasRenderingContext2D,
  profile: RobotProfile,
  length: number,
  width: number,
  now: number,
) {
  const visual = ROBOT_RENDER_STYLES[profile.simulationSpec.render.style];
  const wheelLength = length * visual.wheelLengthRatio;
  const wheelWidth = width * visual.wheelWidthRatio;
  const treadSpacing = wheelLength / 4;
  const treadOffset = ((now / 225) % 1) * treadSpacing;

  context.lineCap = "butt";
  context.lineJoin = "round";
  context.fillStyle = profile.simulationSpec.render.wheelColor;
  context.strokeStyle = "rgba(255,255,255,.25)";
  context.lineWidth = 0.0015;
  for (const axisPosition of visual.wheelAxisPositions) {
    const x = length * axisPosition;
    for (const side of [-1, 1]) {
      const outerEdge = width * (.5 - visual.wheelOuterInsetRatio);
      const y = side * (outerEdge - wheelWidth / 2);
      context.beginPath();
      context.roundRect(
        x - wheelLength / 2,
        y - wheelWidth / 2,
        wheelLength,
        wheelWidth,
        wheelWidth * .35,
      );
      context.fill();
      for (let tread = -wheelLength / 2 + treadOffset; tread < wheelLength / 2; tread += treadSpacing) {
        context.beginPath();
        context.moveTo(x + tread, y - wheelWidth / 2 + context.lineWidth / 2);
        context.lineTo(x + tread, y + wheelWidth / 2 - context.lineWidth / 2);
        context.stroke();
      }
    }
  }
}

function drawAxles(
  context: CanvasRenderingContext2D,
  profile: RobotProfile,
  length: number,
  width: number,
) {
  const visual = ROBOT_RENDER_STYLES[profile.simulationSpec.render.style];
  if (visual.wheelAxisPositions.length < 2) return;
  context.strokeStyle = "#29342f";
  context.lineWidth = width * .045;
  for (const position of visual.wheelAxisPositions) {
    context.beginPath();
    context.moveTo(length * position, -width * .43);
    context.lineTo(length * position, width * .43);
    context.stroke();
  }
}

function drawSensorMount(
  context: CanvasRenderingContext2D,
  profile: RobotProfile,
  mountRadius: number,
  pulse: number,
) {
  context.fillStyle = "#0d1712";
  context.beginPath();
  context.arc(0, 0, mountRadius, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = profile.simulationSpec.render.accentColor;
  context.lineWidth = mountRadius * (.16 + pulse * .035);
  context.beginPath();
  context.arc(0, 0, mountRadius * .72, 0, Math.PI * 2);
  context.stroke();
  context.fillStyle = "rgba(255,255,255,.66)";
  context.beginPath();
  context.arc(-mountRadius * .22, -mountRadius * .24, mountRadius * .16, 0, Math.PI * 2);
  context.fill();
}

function drawDiscBody(
  context: CanvasRenderingContext2D,
  profile: RobotProfile,
  bodyWidth: number,
  mountRadius: number,
  pulse: number,
) {
  const radius = bodyWidth / 2;
  const shell = context.createRadialGradient(-radius * .3, -radius * .38, radius * .04, 0, 0, radius);
  shell.addColorStop(0, "#f8f6eb");
  shell.addColorStop(.58, "#d6d7c8");
  shell.addColorStop(1, profile.simulationSpec.render.bodyColor);
  context.fillStyle = shell;
  context.strokeStyle = "#101a16";
  context.lineWidth = radius * .1;
  context.beginPath();
  context.arc(0, 0, radius, 0, Math.PI * 2);
  context.fill();
  context.stroke();

  context.fillStyle = profile.simulationSpec.render.panelColor;
  context.beginPath();
  context.arc(-radius * .04, 0, radius * .48, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = "rgba(255,255,255,.48)";
  context.lineWidth = radius * .055;
  context.beginPath();
  context.arc(-radius * .04, 0, radius * .39, .2, Math.PI * 1.8);
  context.stroke();

  drawSensorMount(context, profile, mountRadius, pulse);

  context.fillStyle = profile.simulationSpec.render.accentColor;
  context.beginPath();
  context.moveTo(radius * .82, 0);
  context.lineTo(radius * .58, -radius * .13);
  context.lineTo(radius * .58, radius * .13);
  context.closePath();
  context.fill();
  context.strokeStyle = "rgba(16,26,22,.72)";
  context.lineWidth = radius * .05;
  context.stroke();
}

function drawCarBody(
  context: CanvasRenderingContext2D,
  profile: RobotProfile,
  bodyLength: number,
  bodyWidth: number,
  mountRadius: number,
  pulse: number,
) {
  context.fillStyle = profile.simulationSpec.render.bodyColor;
  context.strokeStyle = "#101a16";
  context.lineWidth = bodyWidth * .07;
  context.beginPath();
  context.roundRect(-bodyLength / 2, -bodyWidth / 2, bodyLength, bodyWidth, bodyWidth * .22);
  context.fill();
  context.stroke();
  context.strokeStyle = "rgba(16,26,22,.46)";
  context.lineWidth = bodyWidth * .045;
  for (const axle of [-1, 1]) {
    context.beginPath();
    context.moveTo(axle * bodyLength * .345, -bodyWidth * .45);
    context.lineTo(axle * bodyLength * .345, bodyWidth * .45);
    context.stroke();
  }

  context.fillStyle = profile.simulationSpec.render.panelColor;
  context.beginPath();
  context.roundRect(-bodyLength * .2, -bodyWidth * .35, bodyLength * .36, bodyWidth * .7, bodyWidth * .18);
  context.fill();
  context.strokeStyle = "rgba(255,255,255,.4)";
  context.lineWidth = bodyWidth * .045;
  context.beginPath();
  context.moveTo(-bodyLength * .04, -bodyWidth * .31);
  context.lineTo(-bodyLength * .04, bodyWidth * .31);
  context.stroke();

  context.fillStyle = "rgba(255,255,255,.18)";
  context.beginPath();
  context.roundRect(bodyLength * .18, -bodyWidth * .31, bodyLength * .2, bodyWidth * .62, bodyWidth * .1);
  context.fill();
  drawSensorMount(context, profile, mountRadius, pulse);

  context.fillStyle = profile.simulationSpec.render.accentColor;
  for (const side of [-1, 1]) {
    context.beginPath();
    context.arc(bodyLength * .43, side * bodyWidth * .27, bodyWidth * .09, 0, Math.PI * 2);
    context.fill();
  }
  context.fillRect(bodyLength * .44, -bodyWidth * .22, bodyLength * .035, bodyWidth * .44);
}

function drawCompactRoverBody(
  context: CanvasRenderingContext2D,
  profile: RobotProfile,
  bodyLength: number,
  bodyWidth: number,
  mountRadius: number,
  pulse: number,
) {
  context.fillStyle = profile.simulationSpec.render.bodyColor;
  context.strokeStyle = "#101a16";
  context.lineWidth = bodyWidth * .06;
  context.beginPath();
  context.roundRect(-bodyLength / 2, -bodyWidth / 2, bodyLength, bodyWidth, bodyWidth * .14);
  context.fill();
  context.stroke();

  context.fillStyle = profile.simulationSpec.render.panelColor;
  context.beginPath();
  context.roundRect(-bodyLength * .27, -bodyWidth * .34, bodyLength * .52, bodyWidth * .68, bodyWidth * .09);
  context.fill();
  context.strokeStyle = "rgba(255,255,255,.22)";
  context.lineWidth = bodyWidth * .04;
  context.stroke();

  drawSensorMount(context, profile, mountRadius, pulse);
  context.fillStyle = profile.simulationSpec.render.accentColor;
  context.fillRect(bodyLength * .38, -bodyWidth * .34, bodyLength * .055, bodyWidth * .68);
  for (const side of [-1, 1]) {
    context.beginPath();
    context.arc(-bodyLength * .35, side * bodyWidth * .3, bodyWidth * .055, 0, Math.PI * 2);
    context.fill();
  }
}

function drawHeavyRoverBody(
  context: CanvasRenderingContext2D,
  profile: RobotProfile,
  bodyLength: number,
  bodyWidth: number,
  mountRadius: number,
  pulse: number,
) {
  context.fillStyle = profile.simulationSpec.render.bodyColor;
  context.strokeStyle = "#090e0c";
  context.lineWidth = bodyWidth * .07;
  context.beginPath();
  context.roundRect(-bodyLength / 2, -bodyWidth / 2, bodyLength, bodyWidth, bodyWidth * .08);
  context.fill();
  context.stroke();

  context.fillStyle = profile.simulationSpec.render.panelColor;
  context.beginPath();
  context.roundRect(-bodyLength * .31, -bodyWidth * .3, bodyLength * .55, bodyWidth * .6, bodyWidth * .05);
  context.fill();
  context.strokeStyle = "rgba(255,255,255,.2)";
  context.lineWidth = bodyWidth * .045;
  context.stroke();
  context.fillStyle = "rgba(255,255,255,.1)";
  context.fillRect(-bodyLength * .43, -bodyWidth * .38, bodyLength * .1, bodyWidth * .76);

  drawSensorMount(context, profile, mountRadius, pulse);
  context.fillStyle = profile.simulationSpec.render.accentColor;
  context.beginPath();
  context.moveTo(bodyLength * .45, 0);
  context.lineTo(bodyLength * .34, -bodyWidth * .18);
  context.lineTo(bodyLength * .34, bodyWidth * .18);
  context.closePath();
  context.fill();
}

/** How far the robot's shadow fades out past its footprint and into it. */
const SHADOW_SOFTNESS_PIXELS = 7;

/** A gradient, not `context.filter = "blur()"`: the filter alone cost three of four frames on a slow phone. */
function drawSoftShadow(context: CanvasRenderingContext2D, radiusX: number, radiusY: number, softness: number) {
  const reachX = radiusX + softness;
  const reachY = radiusY + softness;
  context.save();
  context.translate(0.008, 0.012);
  context.scale(reachX, reachY);
  const shade = context.createRadialGradient(0, 0, Math.max(0, 1 - 2 * softness / Math.min(reachX, reachY)), 0, 0, 1);
  shade.addColorStop(0, "rgba(23, 33, 29, .28)");
  shade.addColorStop(.5, "rgba(23, 33, 29, .14)");
  shade.addColorStop(1, "rgba(23, 33, 29, 0)");
  context.fillStyle = shade;
  context.beginPath();
  context.arc(0, 0, 1, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

export function drawRobot(
  context: CanvasRenderingContext2D,
  robotX: number,
  robotY: number,
  heading: number,
  profile: RobotProfile,
  pixelsPerMeter: number,
  now: number,
  pulse: number,
) {
  // A hidden stage has no size: nothing to draw, and a shadow measured in pixels would be infinite.
  if (pixelsPerMeter === 0) return;
  const footprint = robotFootprintDimensions(profile);
  const length = footprint.length;
  const width = footprint.width;
  const visual = ROBOT_RENDER_STYLES[profile.simulationSpec.render.style];
  const bodyLength = length * visual.bodyLengthRatio;
  const bodyWidth = width * visual.bodyWidthRatio;

  context.save();
  context.translate(robotX, robotY);
  context.rotate(heading);
  context.scale(pixelsPerMeter, pixelsPerMeter);
  drawSoftShadow(context, length * .5, width * .5, SHADOW_SOFTNESS_PIXELS / pixelsPerMeter);
  drawAxles(context, profile, length, width);
  drawWheels(context, profile, length, width, now);

  const sensorRadius = Math.min(length, width) * visual.sensorMountRatio;
  switch (visual.bodyShape) {
    case "disc":
      drawDiscBody(context, profile, bodyWidth, sensorRadius, pulse);
      break;
    case "car":
      drawCarBody(context, profile, bodyLength, bodyWidth, sensorRadius, pulse);
      break;
    case "compact-rover":
      drawCompactRoverBody(context, profile, bodyLength, bodyWidth, sensorRadius, pulse);
      break;
    case "heavy-rover":
      drawHeavyRoverBody(context, profile, bodyLength, bodyWidth, sensorRadius, pulse);
      break;
  }
  context.restore();
}

function drawArena(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  frame: ReplayFrame,
  trail: ReplayFrame[],
  profile: RobotProfile,
  lidar: RobotLidarRaycast,
  arena: ArenaDimensions,
  now: number,
  horizonRadiusMeters: number | null,
) {
  const pulse = (Math.sin(now / 440) + 1) / 2;
  const palette = arenaPalette();
  const pixelsPerMeter = Math.min(width / arena.widthMeters, height / arena.heightMeters);
  context.clearRect(0, 0, width, height);
  // Physics collides with the true arena edge; the floor's rim marks exactly that wall.
  drawFloor(context, width, height, arena, palette);
  drawLidarField(context, frame, arena, pixelsPerMeter, lidar.maximumRangeMeters, lidar.fieldOfViewRadians, pulse, palette);
  for (const obstacle of frame.obstacles) drawObstacle(context, obstacle, pixelsPerMeter, palette);
  drawGoal(context, frame.goalX * pixelsPerMeter, frame.goalY * pixelsPerMeter, pixelsPerMeter, now, palette);
  drawTrail(context, trail.slice(-90), pixelsPerMeter, palette);

  const robotX = frame.x * pixelsPerMeter;
  const robotY = frame.y * pixelsPerMeter;
  const footprint = robotFootprintDimensions(profile);
  drawRobotMarker(context, robotX, robotY, frame.heading, Math.max(footprint.length, footprint.width) / 2 * pixelsPerMeter, palette);
  drawRobot(context, robotX, robotY, frame.heading, profile, pixelsPerMeter, now, pulse);
  if (horizonRadiusMeters) drawHorizonRing(context, robotX, robotY, horizonRadiusMeters * pixelsPerMeter, palette.target);
}

export function ArenaCanvas({ scenario, customLevel, arena, robotId, sensorRigId, lidarRays, obstacleLayoutMode = "fixed", replay, replayDescription, playbackKey = 0, onReplayPlaybackStart, onReplayCursorEnd, onReplayEnd, horizonRadiusMeters = null, onReplayFrame }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latestPropsRef = useRef({ scenario, customLevel, arena, robotId, sensorRigId, lidarRays, obstacleLayoutMode, replay, playbackKey, onReplayPlaybackStart, onReplayCursorEnd, onReplayEnd, horizonRadiusMeters, onReplayFrame });

  useEffect(() => {
    latestPropsRef.current = { scenario, customLevel, arena, robotId, sensorRigId, lidarRays, obstacleLayoutMode, replay, playbackKey, onReplayPlaybackStart, onReplayCursorEnd, onReplayEnd, horizonRadiusMeters, onReplayFrame };
  }, [scenario, customLevel, arena, robotId, sensorRigId, lidarRays, obstacleLayoutMode, replay, playbackKey, onReplayPlaybackStart, onReplayCursorEnd, onReplayEnd, horizonRadiusMeters, onReplayFrame]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    let animationFrame = 0;
    let replayStart = performance.now();
    let activeReplay = latestPropsRef.current.replay;
    let activePlaybackKey = latestPropsRef.current.playbackKey;
    let reportedFrame: ReplayFrame | null | undefined;
    let finished = false;
    let cursorFinished = false;

    const resize = () => {
      const rectangle = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      if (resizeCanvasBuffer(canvas, rectangle.width, rectangle.height, ratio)) {
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
      }
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const draw = (now: number) => {
      const current = latestPropsRef.current;
      if (current.replay !== activeReplay || current.playbackKey !== activePlaybackKey) {
        activeReplay = current.replay;
        activePlaybackKey = current.playbackKey;
        replayStart = now;
        finished = false;
        cursorFinished = false;
        if (activeReplay) current.onReplayPlaybackStart?.(canvas);
      }
      const rectangle = canvas.getBoundingClientRect();
      const renderedArena = activeReplay ? replayArena(activeReplay) : current.arena;
      const frames = activeReplay?.frames?.length ? activeReplay.frames : [previewFrame(current.scenario, current.customLevel, renderedArena, current.robotId, current.lidarRays, current.obstacleLayoutMode)];
      const { index, progress } = activeReplay
        ? replayCursor(now, replayStart, FRAME_DURATION, frames.length)
        : { index: 0, progress: 0 };
      const frame = interpolateFrame(frames[index], frames[index + 1], progress);
      const trail = [...frames.slice(0, index + 1), frame];
      const profile = getRobotProfile(activeReplay?.robotId ?? current.robotId);
      const activeSensorRigId = activeReplay?.sensorRigId ?? current.sensorRigId;
      const sensorRig = getRobotSensorRig(profile.id, activeSensorRigId)
        ?? getRobotSensorRig(profile.id, defaultRobotSensorRigId(profile.id));
      if (!sensorRig?.lidarRaycast) throw new Error(`No compatible lidar rig selected for ${profile.name}`);
      drawArena(context, rectangle.width, rectangle.height, frame, trail, profile, sensorRig.lidarRaycast, renderedArena, now, current.horizonRadiusMeters);
      // Which replay frame is on screen, for browser checks that the robot moves.
      const shownFrame = activeReplay ? String(index) : undefined;
      if (canvas.dataset.replayFrame !== shownFrame) {
        if (shownFrame === undefined) delete canvas.dataset.replayFrame;
        else canvas.dataset.replayFrame = shownFrame;
      }
      const onScreen = activeReplay ? frames[index] : null;
      if (onScreen !== reportedFrame) {
        reportedFrame = onScreen;
        current.onReplayFrame?.(onScreen);
      }

      const replayDuration = Math.max(frames.length - 1, 0) * FRAME_DURATION;
      if (activeReplay && index === frames.length - 1 && !cursorFinished) {
        cursorFinished = true;
        current.onReplayCursorEnd?.();
      }
      if (activeReplay && index === frames.length - 1 && !finished && now - replayStart > replayDuration + 700) {
        finished = true;
        current.onReplayEnd();
      }
      animationFrame = requestAnimationFrame(draw);
    };
    animationFrame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(animationFrame); observer.disconnect(); };
  }, []);

  const ariaLabel = replay
    ? replayDescription ?? `Animated replay of completed training episode ${replay.episode}`
    : "Preview of the selected robot, goal, and obstacles; completed training episodes replay here";

  return <canvas ref={canvasRef} className="arena-canvas" role="img" aria-label={ariaLabel} data-scenario={scenario} data-horizon-radius={horizonRadiusMeters?.toFixed(2)} />;
}
