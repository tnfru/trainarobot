export type SupportedDriveModel = "differential" | "ackermann";

export type DiscreteAction = {
  id: string;
  label: string;
  command: readonly [linearCommand: number, turnCommand: number];
};

// Commands are normalized policy outputs. RobotEnvironment applies each profile's
// speed, steering and angular limits after the shared tanh boundary.
export const DRIVE_ACTION_SETS = {
  differential: [
    { id: "forward", label: "Forward", command: [2.2, 0] },
    { id: "forward-left", label: "Forward left", command: [1.6, 1.25] },
    { id: "forward-right", label: "Forward right", command: [1.6, -1.25] },
    { id: "reverse", label: "Reverse", command: [-1.7, 0] },
    { id: "rotate-left", label: "Rotate left", command: [0, 1.8] },
    { id: "rotate-right", label: "Rotate right", command: [0, -1.8] },
    { id: "stop", label: "Stop", command: [0, 0] },
  ],
  ackermann: [
    { id: "forward", label: "Forward", command: [2.2, 0] },
    { id: "forward-left", label: "Forward left", command: [1.7, 1.25] },
    { id: "forward-right", label: "Forward right", command: [1.7, -1.25] },
    { id: "reverse", label: "Reverse", command: [-1.7, 0] },
    { id: "reverse-left", label: "Reverse left", command: [-1.45, 1.25] },
    { id: "reverse-right", label: "Reverse right", command: [-1.45, -1.25] },
    { id: "stop", label: "Stop", command: [0, 0] },
  ],
} as const satisfies Record<SupportedDriveModel, readonly DiscreteAction[]>;

export function discreteActionsForDrive(driveModel: SupportedDriveModel): readonly DiscreteAction[] {
  return DRIVE_ACTION_SETS[driveModel];
}
