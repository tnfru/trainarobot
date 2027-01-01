"use client";

import { TrainingWorkspace } from "./training-workspace";
import { useTrainerSession } from "./use-trainer-session";

/** The lab: one trainer session and the full workspace, open from the start. */
export function LabWorkspace() {
  return <TrainingWorkspace session={useTrainerSession()} />;
}
