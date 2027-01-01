"use client";

import { preload } from "react-dom";
import { DEFAULT_ARENA } from "../../lib/arena";
import { DEFAULT_CUSTOM_LEVEL, DEFAULT_TRAINING_CONFIG } from "../../lib/config";
import { CHECKPOINT_ROBOT, CHECKPOINT_SENSOR_RIG, COURSE_CHECKPOINTS } from "../../lib/course/checkpoints";
import { ArenaCanvas } from "../arena-canvas";
import { TrailFan } from "./trail-fan";
import { useCheckpointDemo } from "./use-checkpoint-demo";

const DEMO = COURSE_CHECKPOINTS["open-mat"];

/**
 * The trained robot of the landing and the path: a course checkpoint driving the Open mat try
 * after try, with the paths of its earlier tries behind it. Evaluation only, no worker.
 */
export function useDemoFloor() {
  // Fetched with the page, not after hydration: the robot must move within 2 s (vision §2, principle 10).
  preload(DEMO.path, { as: "fetch", crossOrigin: "anonymous" });
  const demo = useCheckpointDemo(DEMO);
  const floor = (
    <>
      <ArenaCanvas
        scenario={DEMO.level}
        customLevel={DEFAULT_CUSTOM_LEVEL}
        arena={DEFAULT_ARENA}
        robotId={CHECKPOINT_ROBOT}
        sensorRigId={CHECKPOINT_SENSOR_RIG}
        lidarRays={DEFAULT_TRAINING_CONFIG.lidarRays}
        replay={demo.replay}
        replayDescription="A trained robot driving to the goal on the Open mat"
        onReplayEnd={demo.next}
      />
      {demo.trails.length > 0 && <TrailFan arena={DEFAULT_ARENA} trails={demo.trails} />}
    </>
  );
  return { floor, error: demo.error };
}
