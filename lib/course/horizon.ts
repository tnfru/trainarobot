import { getRobotProfile, POLICY_CONTROL_HZ, type RobotId } from "../robots.ts";

/** The effective horizon in policy steps: a reward this far out weighs about 1/e of one now. */
export function horizonSteps(discountFactor: number) {
  return 1 / (1 - discountFactor);
}

export function horizonSeconds(discountFactor: number) {
  return horizonSteps(discountFactor) / POLICY_CONTROL_HZ;
}

/** How far the robot gets within its horizon at full speed: the ring Lesson 5 draws. */
export function horizonRadiusMeters(discountFactor: number, robotId: RobotId) {
  return horizonSeconds(discountFactor) * getRobotProfile(robotId).simulationSpec.drive.maximumLinearSpeedMetersPerSecond;
}
