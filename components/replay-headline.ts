import type { LinkedReplay } from "../lib/replay-link";
import { getRobotProfile } from "../lib/robots";
import { levels } from "./challenge-levels";

/** One sentence for a shared run. */
export function replayHeadline({ lesson, steps, robotId }: Pick<LinkedReplay, "lesson" | "steps" | "robotId">) {
  const floor = lesson === "custom" ? "a custom floor" : `${levels.find((level) => level.id === lesson)?.name} (level ${lesson})`;
  return `A ${getRobotProfile(robotId).name} solved ${floor} in ${steps} steps`;
}
