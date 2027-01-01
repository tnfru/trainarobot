// Crashes: the outline of each robot, and no driving through thin or moving obstacles between two steps.
import { customLevelProblems } from "../lib/config.ts";
import { RobotEnvironment } from "../lib/environment.ts";
import { firstSweptCollisionTime, interpolateObstacles, interpolatePose } from "../lib/geometry.ts";
import { getRobotProfile, POLICY_CONTROL_HZ, ROBOT_IDS } from "../lib/robots.ts";
import type { RobotProfile } from "../lib/robots.ts";

const piCarProfile = getRobotProfile("picar-x");

const contactObstacle = { x: 0.6, y: 0.35, width: 0.1, height: 0.3 };
const projectedHalfExtentX = (profile: RobotProfile, heading: number) => {
  const footprint = profile.simulationSpec.collisionFootprint;
  if (footprint.shape === "circle") return footprint.diameter / 2;
  return Math.abs(Math.cos(heading)) * footprint.length / 2 + Math.abs(Math.sin(heading)) * footprint.width / 2;
};
for (const robotId of ROBOT_IDS) {
  const profile = getRobotProfile(robotId);
  for (const heading of [0, Math.PI / 4, Math.PI / 2]) {
    const halfExtent = projectedHalfExtentX(profile, heading);
    const level = { robot: { x: 0.3, y: 0.5 }, goal: { x: 0.9, y: 0.15 }, obstacles: [contactObstacle] };
    const clearEnvironment = new RobotEnvironment("custom", () => 0.5, { level, robotId });
    clearEnvironment.x = contactObstacle.x - halfExtent - 0.001;
    clearEnvironment.y = 0.5;
    clearEnvironment.heading = heading;
    if (clearEnvironment.step([0, 0]).reason === "collision") {
      throw new Error(`${robotId} collided before its footprint reached a box at heading ${heading}`);
    }

    const contactEnvironment = new RobotEnvironment("custom", () => 0.5, { level, robotId });
    contactEnvironment.x = contactObstacle.x - halfExtent;
    contactEnvironment.y = 0.5;
    contactEnvironment.heading = heading;
    if (contactEnvironment.step([0, 0]).reason !== "collision") {
      throw new Error(`${robotId} missed exact box contact at heading ${heading}`);
    }

    const wallEnvironment = new RobotEnvironment("custom", () => 0.5, {
      level: { robot: { x: 0.3, y: 0.5 }, goal: { x: 0.9, y: 0.15 }, obstacles: [] },
      robotId,
    });
    wallEnvironment.x = halfExtent + 0.001;
    wallEnvironment.y = 0.5;
    wallEnvironment.heading = heading;
    if (wallEnvironment.step([0, 0]).reason === "collision") {
      throw new Error(`${robotId} collided before its footprint reached the arena wall at heading ${heading}`);
    }
  }
}

const turtleProfile = getRobotProfile("turtlebot3");
const turtleFootprint = turtleProfile.simulationSpec.collisionFootprint;
if (turtleFootprint.shape !== "circle") throw new Error("TurtleBot collision regression needs a circle footprint");
const turtleRadius = turtleFootprint.diameter / 2;
const cornerObstacle = { x: 0.6, y: 0.6, width: 0.1, height: 0.1 };
const cornerGap = 0.002;
const cornerOffset = (turtleRadius + cornerGap) / Math.sqrt(2);
const clearCornerEnvironment = new RobotEnvironment("custom", () => 0.5, {
  level: { robot: { x: 0.3, y: 0.3 }, goal: { x: 0.9, y: 0.2 }, obstacles: [cornerObstacle] },
  robotId: "turtlebot3",
});
clearCornerEnvironment.x = cornerObstacle.x - cornerOffset;
clearCornerEnvironment.y = cornerObstacle.y - cornerOffset;
if (clearCornerEnvironment.step([0, 0]).reason === "collision") {
  throw new Error("TurtleBot circle collided across a visible box-corner gap");
}
const touchingCornerEnvironment = new RobotEnvironment("custom", () => 0.5, {
  level: { robot: { x: 0.3, y: 0.3 }, goal: { x: 0.9, y: 0.2 }, obstacles: [cornerObstacle] },
  robotId: "turtlebot3",
});
touchingCornerEnvironment.x = cornerObstacle.x - turtleRadius / Math.sqrt(2);
touchingCornerEnvironment.y = cornerObstacle.y - turtleRadius / Math.sqrt(2);
if (touchingCornerEnvironment.step([0, 0]).reason !== "collision") {
  throw new Error("TurtleBot circle missed exact box-corner contact");
}

const piCarCollisionFootprint = piCarProfile.simulationSpec.collisionFootprint;
if (piCarCollisionFootprint.shape !== "rectangle") throw new Error("PiCar-X collision regression needs a rectangle footprint");
const tunnelObstacle = { x: 0.55, y: 0.48, width: 0.04, height: 0.04 };
const tunnelStart = { x: 0.35, y: 0.5, heading: 0 };
const tunnelEnd = { x: 0.75, y: 0.5, heading: 0 };
const staticTunnelTime = firstSweptCollisionTime(piCarCollisionFootprint, tunnelStart, tunnelEnd, {
  at: () => [tunnelObstacle],
  maximumCenterSpeeds: [0],
});
if (staticTunnelTime === null || staticTunnelTime <= 0 || staticTunnelTime >= 1) {
  throw new Error("Continuous collision detection let PiCar-X tunnel through a static box");
}
const staticContactPose = interpolatePose(tunnelStart, tunnelEnd, staticTunnelTime);
const staticSweepGap = tunnelObstacle.x - (staticContactPose.x + piCarCollisionFootprint.length / 2);
if (staticSweepGap < -1e-7 || staticSweepGap > 1e-7) {
  throw new Error(`Static sweep did not resolve to render-accurate contact: ${staticSweepGap}`);
}

const movingObstacleStart = { x: 0.35, y: 0.48, width: 0.04, height: 0.04, moving: true };
const movingObstacleEnd = { ...movingObstacleStart, x: 0.61 };
const parkedTurtle = { x: 0.5, y: 0.5, heading: 0 };
const movingTunnelTime = firstSweptCollisionTime(turtleFootprint, parkedTurtle, parkedTurtle, {
  at: (progress) => interpolateObstacles([movingObstacleStart], [movingObstacleEnd], progress),
  maximumCenterSpeeds: [movingObstacleEnd.x - movingObstacleStart.x],
});
if (movingTunnelTime === null || movingTunnelTime <= 0 || movingTunnelTime >= 1) {
  throw new Error("Continuous collision detection let a moving box tunnel through TurtleBot");
}
const movingContactObstacle = interpolateObstacles([movingObstacleStart], [movingObstacleEnd], movingTunnelTime)[0];
const movingSweepGap = parkedTurtle.x - (movingContactObstacle.x + movingContactObstacle.width) - turtleRadius;
if (movingSweepGap < -1e-7 || movingSweepGap > 1e-7) {
  throw new Error(`Moving-obstacle sweep did not resolve to render-accurate contact: ${movingSweepGap}`);
}

const terminalObstacle = { x: 0.53, y: 0.4, width: 0.1, height: 0.2 };
const terminalStartX = terminalObstacle.x - piCarCollisionFootprint.length / 2 - 0.012;
const terminalEnvironment = new RobotEnvironment("custom", () => 0.5, {
  level: { robot: { x: terminalStartX, y: 0.5 }, goal: { x: 0.9, y: 0.5 }, obstacles: [terminalObstacle] },
  robotId: "picar-x",
});
const previousTerminalFrame = terminalEnvironment.frame();
const terminalResult = terminalEnvironment.step([20, 0]);
const terminalFrame = terminalEnvironment.frame();
const terminalGap = terminalObstacle.x - (terminalFrame.x + piCarCollisionFootprint.length / 2);
if (terminalResult.reason !== "collision" || terminalGap < -1e-7 || terminalGap > 1e-6 || previousTerminalFrame.x >= terminalFrame.x) {
  throw new Error(`Terminal replay frame was not clamped to static contact: ${terminalGap}`);
}
if (!terminalResult.done || !terminalResult.terminated || terminalResult.truncated) {
  throw new Error("Collision did not report a true termination");
}
const terminalObservation = terminalResult.observation;
const resetObservation = terminalEnvironment.reset();
if (terminalObservation.join(",") === resetObservation.join(",")) {
  throw new Error("Terminal observation was replaced by the reset observation");
}

const movingTerminalEnvironment = new RobotEnvironment("custom", () => 0.5, {
  level: {
    robot: { x: 0.5, y: 0.5 },
    goal: { x: 0.9, y: 0.2 },
    obstacles: [{ x: 0.34, y: 0.48, width: 0.04, height: 0.04, moving: true, motion: "horizontal", amplitude: 0.3, speed: 2.5, phase: 0 }],
  },
  robotId: "turtlebot3",
});
const movingTerminalResult = movingTerminalEnvironment.step([0, 0]);
const movingTerminalFrame = movingTerminalEnvironment.frame();
const movingTerminalObstacle = movingTerminalFrame.obstacles[0];
const closestMovingX = Math.max(movingTerminalObstacle.x, Math.min(movingTerminalFrame.x, movingTerminalObstacle.x + movingTerminalObstacle.width));
const closestMovingY = Math.max(movingTerminalObstacle.y, Math.min(movingTerminalFrame.y, movingTerminalObstacle.y + movingTerminalObstacle.height));
const movingTerminalGap = Math.hypot(movingTerminalFrame.x - closestMovingX, movingTerminalFrame.y - closestMovingY) - turtleRadius;
if (movingTerminalResult.reason !== "collision" || Math.abs(movingTerminalGap) > 1e-6) {
  throw new Error(`Terminal replay frame lost moving-obstacle contact: ${movingTerminalGap}`);
}

const ugvRotationEnvironment = new RobotEnvironment("custom", () => 0.5, {
  level: { robot: { x: 0.2, y: 0.5 }, goal: { x: 0.9, y: 0.5 }, obstacles: [] },
  robotId: "ugv-rover",
});
ugvRotationEnvironment.x = 0.05700307056785811;
ugvRotationEnvironment.y = 0.5;
ugvRotationEnvironment.heading = 0.6410431688506869;
const ugvRotationResult = ugvRotationEnvironment.step([0, 0.7026712780452923]);
if (ugvRotationResult.reason !== "collision") {
  throw new Error("Continuous collision detection missed a rotating UGV wall tangency");
}

const reversalSpeed = 2.5;
const reversalPhase = Math.PI / 2 - reversalSpeed / (2 * POLICY_CONTROL_HZ);
const reversalRobotX = 0.7149;
const reversalEnvironment = new RobotEnvironment("custom", () => 0.5, {
  level: {
    robot: { x: reversalRobotX, y: 0.5 },
    goal: { x: 0.9, y: 0.2 },
    obstacles: [{
      x: 0.3,
      y: 0.48,
      width: 0.04,
      height: 0.04,
      moving: true,
      motion: "horizontal",
      amplitude: 0.27,
      speed: reversalSpeed,
      phase: reversalPhase,
    }],
  },
  robotId: "turtlebot3",
});
const reversalStart = reversalEnvironment.frame().obstacles[0].x;
const reversalResult = reversalEnvironment.step([0, 0]);
const reversalFrame = reversalEnvironment.frame();
const reversalContactX = reversalRobotX - turtleRadius - 0.04;
if (reversalResult.reason !== "collision" || Math.abs(reversalFrame.obstacles[0].x - reversalContactX) > 1e-6) {
  throw new Error(`Moving-obstacle reversal missed its midpoint contact: ${reversalStart}, ${reversalFrame.obstacles[0].x}`);
}

const radiusProbeLevel = {
  robot: { x: 0.2, y: 0.5 },
  goal: { x: 0.9, y: 0.5 },
  obstacles: [{ x: 0.315, y: 0.45, width: 0.1, height: 0.1 }],
};
const turtleRadiusProbe = new RobotEnvironment("custom", () => 0.5, { level: radiusProbeLevel, robotId: "turtlebot3" }).step([0, 0]);
const roverRadiusProbe = new RobotEnvironment("custom", () => 0.5, { level: radiusProbeLevel, robotId: "ugv-rover" }).step([0, 0]);
if (turtleRadiusProbe.reason === "collision" || roverRadiusProbe.reason !== "collision") {
  throw new Error("Collision detection did not use the selected robot radius");
}
if (customLevelProblems(radiusProbeLevel, "turtlebot3").length !== 0 || !customLevelProblems(radiusProbeLevel, "ugv-rover").includes("The robot starts inside an obstacle.")) {
  throw new Error("Custom level validation did not use the selected robot radius");
}

console.log("Collision passed");
