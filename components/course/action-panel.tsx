import { useEffect, useState } from "react";
import type { DiscreteAction } from "../../lib/discrete-actions";
import type { FrameAction, ReplayFrame } from "../../lib/types";
import { ActionBars } from "./action-bars";
import { ActionCone } from "./action-cone";
import { ExperienceMeter } from "./experience-meter";
import styles from "./course.module.css";

type Props = {
  /** Called with every replay frame the arena shows; its action was recorded while the run trained. */
  listeners: Set<(frame: ReplayFrame | null) => void>;
  commands: readonly DiscreteAction[];
  rolloutSteps: number;
  replayCapacity: number;
};

/** Lesson 7: what the robot on screen decided at this step, and how much experience it keeps. */
export function ActionPanel({ listeners, commands, rolloutSteps, replayCapacity }: Props) {
  const [action, setAction] = useState<FrameAction | null>(null);
  useEffect(() => {
    // A try's first frame is its start, before any step: keep the last action until the next one.
    const listener = (frame: ReplayFrame | null) => { if (frame?.action) setAction(frame.action); else if (!frame) setAction(null); };
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, [listeners]);
  if (!action) return null;
  return (
    <div className={styles.actionPanel}>
      {action.algorithmId === "dqn"
        ? <ActionBars labels={commands.map(({ label }) => label)} qValues={action.qValues} actionIndex={action.actionIndex} explored={action.explored} epsilon={action.epsilon} />
        : <ActionCone mean={action.mean} sigma={action.sigma} />}
      {action.algorithmId === "dqn"
        ? <ExperienceMeter kind="memory" filled={Math.min(action.samples, replayCapacity)} capacity={replayCapacity} />
        : <ExperienceMeter kind="rollout" filled={action.samples % rolloutSteps} capacity={rolloutSteps} />}
    </div>
  );
}
