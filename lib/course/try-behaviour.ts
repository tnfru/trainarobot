import { stepReward } from "../reward-preset.ts";
import { POLICY_CONTROL_HZ } from "../robots.ts";

export type RobotPose = { x: number; y: number; heading: number; goalX: number; goalY: number };

export type TrySummary = {
  /** Metres driven. */
  pathLength: number;
  /** Mean |turn rate| in rad/s. */
  meanTurnRate: number;
  /** Mean |change of the turn per step| in radians: how much the trail zig-zags. */
  wobble: number;
  /** What Lesson 4's near-pay preset would have paid for this try, whatever the run paid. */
  nearPayReturn: number;
};

/** The near-pay preset's per-step term; ending terms are left out (`ending: null`). */
const NEAR_PAY_WITHOUT_ENDINGS = { rewardPreset: "near-pay", goalReward: 0, collisionPenalty: 0 } as const;

function pose({ x, y, heading, goalX, goalY }: RobotPose): RobotPose {
  return { x, y, heading, goalX, goalY };
}

function turn(from: number, to: number) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/**
 * Follows one try pose by pose for the course benchmark: how far and how wiggly the robot
 * drove, and what the near-pay preset would have paid per step for that drive (the ending
 * terms excluded), so every run can be compared with the near-pay robot.
 */
export class TryBehaviour {
  private previous: RobotPose;
  private previousTurn: number | null = null;
  private steps = 0;
  private length = 0;
  private turnSum = 0;
  private wobbleSum = 0;
  private wobbleSteps = 0;
  private nearPay = 0;
  private readonly arenaDiagonal: number;

  constructor(start: RobotPose, arenaDiagonal: number) {
    this.previous = pose(start);
    this.arenaDiagonal = arenaDiagonal;
  }

  step(next: RobotPose) {
    const headingChange = turn(this.previous.heading, next.heading);
    this.steps += 1;
    this.length += Math.hypot(next.x - this.previous.x, next.y - this.previous.y);
    this.turnSum += Math.abs(headingChange) * POLICY_CONTROL_HZ;
    if (this.previousTurn !== null) {
      this.wobbleSum += Math.abs(headingChange - this.previousTurn);
      this.wobbleSteps += 1;
    }
    this.previousTurn = headingChange;
    const distance = Math.hypot(next.goalX - next.x, next.goalY - next.y);
    this.nearPay += stepReward(NEAR_PAY_WITHOUT_ENDINGS, { oldDistance: distance, newDistance: distance, angular: 0, arenaDiagonal: this.arenaDiagonal, ending: null });
    this.previous = pose(next);
  }

  summary(): TrySummary {
    return {
      pathLength: this.length,
      meanTurnRate: this.steps ? this.turnSum / this.steps : 0,
      wobble: this.wobbleSteps ? this.wobbleSum / this.wobbleSteps : 0,
      nearPayReturn: this.nearPay,
    };
  }
}
