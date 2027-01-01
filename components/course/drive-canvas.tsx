"use client";

import { useEffect, useRef, type RefObject } from "react";
import { resizeCanvasBuffer } from "../../lib/canvas";
import { DRIVE_STEP_MS } from "../../lib/course/drive";
import { lidarEndpoint } from "../../lib/lidar";
import { robotFootprintDimensions } from "../../lib/robots";
import { drawRobot, interpolateFrame } from "../arena-canvas";
import { arenaPalette, drawRobotMarker } from "../arena-style";
import type { DriveView } from "./use-drive";

/** Length of the goal arrow in meters: a direction, not a distance. */
const GOAL_ARROW_METERS = 0.55;
const GOAL_ARROW_MINIMUM_PIXELS = 46;
/** The robot's front: the steering and the goal's bearing start from it. White, because this floor is dark in both themes. */
const HEADING_COLOR = "#f6f7f2";
const HEADING_MINIMUM_RADIUS_PIXELS = 10;

/**
 * Robot view for the drive: the floor is dimmed, so the learner sees what the policy
 * sees: the laser distances and the arrow toward the goal, never the goal itself.
 */
export function DriveCanvas({ viewRef }: { viewRef: RefObject<DriveView> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let animationFrame = 0;
    const resize = () => {
      const rectangle = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      if (resizeCanvasBuffer(canvas, rectangle.width, rectangle.height, ratio)) context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const draw = (now: number) => {
      animationFrame = requestAnimationFrame(draw);
      const { session, frames } = viewRef.current;
      if (!session || !frames) return;
      const { width, height } = canvas.getBoundingClientRect();
      const theme = getComputedStyle(document.documentElement);
      const color = (variable: string) => theme.getPropertyValue(variable).trim();
      // The frame timestamp can be a little older than the step's performance.now().
      const frame = interpolateFrame(frames.previous, frames.current, Math.min(1, Math.max(0, (now - frames.at) / DRIVE_STEP_MS)));
      const scale = Math.min(width / session.arena.widthMeters, height / session.arena.heightMeters);
      const robotX = frame.x * scale;
      const robotY = frame.y * scale;

      context.clearRect(0, 0, width, height);
      context.fillStyle = color("--canvas-floor-end");
      context.fillRect(0, 0, width, height);
      context.fillStyle = "rgba(6,8,9,.78)";
      context.fillRect(0, 0, width, height);
      context.save();
      context.globalAlpha = 0.18;
      context.fillStyle = color("--canvas-frame");
      for (const obstacle of frame.obstacles) context.fillRect(obstacle.x * scale, obstacle.y * scale, obstacle.width * scale, obstacle.height * scale);
      context.restore();

      // Each ray ends where the robot's reading ends; a reading of 1 hit nothing in range.
      const { rangeMeters, fieldOfViewRadians } = session.lidar;
      context.lineWidth = 1;
      frame.lidar.forEach((reading, ray) => {
        const end = lidarEndpoint(frame.x, frame.y, frame.heading, reading, ray, frame.lidar.length, rangeMeters, fieldOfViewRadians);
        context.strokeStyle = reading < 0.995 ? "rgba(185,242,70,.55)" : "rgba(185,242,70,.16)";
        context.beginPath();
        context.moveTo(robotX, robotY);
        context.lineTo(end.x * scale, end.y * scale);
        context.stroke();
        if (reading < 0.995) {
          context.fillStyle = "rgba(205,255,96,.95)";
          context.beginPath();
          context.arc(end.x * scale, end.y * scale, 2.2, 0, Math.PI * 2);
          context.fill();
        }
      });

      const angle = Math.atan2(frame.goalY - frame.y, frame.goalX - frame.x);
      const length = Math.max(GOAL_ARROW_MINIMUM_PIXELS, GOAL_ARROW_METERS * scale);
      const tipX = robotX + Math.cos(angle) * length;
      const tipY = robotY + Math.sin(angle) * length;
      const head = Math.max(8, length * 0.22);
      context.strokeStyle = color("--canvas-target");
      context.fillStyle = color("--canvas-target");
      context.lineWidth = 3;
      context.beginPath();
      context.moveTo(robotX, robotY);
      context.lineTo(tipX, tipY);
      context.stroke();
      context.beginPath();
      context.moveTo(tipX, tipY);
      context.lineTo(tipX - Math.cos(angle - 0.45) * head, tipY - Math.sin(angle - 0.45) * head);
      context.lineTo(tipX - Math.cos(angle + 0.45) * head, tipY - Math.sin(angle + 0.45) * head);
      context.closePath();
      context.fill();

      const footprint = robotFootprintDimensions(session.robotProfile);
      const radius = Math.max(HEADING_MINIMUM_RADIUS_PIXELS, Math.max(footprint.length, footprint.width) / 2 * scale);
      drawRobotMarker(context, robotX, robotY, frame.heading, radius, { ...arenaPalette(), robot: HEADING_COLOR });
      drawRobot(context, robotX, robotY, frame.heading, session.robotProfile, scale, now, 0.5);
    };
    animationFrame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(animationFrame);
      observer.disconnect();
    };
  }, [viewRef]);

  return <canvas ref={canvasRef} className="arena-canvas" role="img" aria-label="Robot view: laser distances and an arrow to the goal" data-testid="drive-canvas" />;
}
