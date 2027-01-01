// The floor editor: dragging and resizing obstacles, and the canvas behind it.
import { LEGACY_DEFAULT_ARENA } from "../lib/arena.ts";
import { resizeCanvasBuffer } from "../lib/canvas.ts";
import { normalizeCustomLevel } from "../lib/config.ts";
import { createLatestValueCommitter } from "../lib/latest-value-committer.ts";
import {
  ARENA_INSET,
  normalizeArenaPointer,
  OBSTACLE_MAX_SIZE,
  OBSTACLE_MIN_SIZE,
  resizeObstacle,
  resizePointerForKeyboard,
  resizePointerFromDrag,
} from "../lib/level-editor.ts";

const committedValues: number[] = [];
const scheduledCommits = new Map<number, () => void>();
let nextScheduledCommit = 1;
const canceledCommits: number[] = [];
const latestCommitter = createLatestValueCommitter(
  (value: number) => committedValues.push(value),
  200,
  (callback) => {
    const handle = nextScheduledCommit++;
    scheduledCommits.set(handle, callback);
    return handle as unknown as ReturnType<typeof setTimeout>;
  },
  (handle) => {
    const numericHandle = handle as unknown as number;
    canceledCommits.push(numericHandle);
    scheduledCommits.delete(numericHandle);
  },
);
latestCommitter.queue(1);
latestCommitter.queue(2);
if (scheduledCommits.size !== 1) throw new Error("Stats coalescing scheduled more than one UI commit");
const firstScheduledCommit = scheduledCommits.get(1);
scheduledCommits.delete(1);
firstScheduledCommit?.();
latestCommitter.queue(3);
latestCommitter.commitNow(4);
const remainingScheduledCommits = [...scheduledCommits.keys()].length;
if (committedValues.join(",") !== "2,4" || !canceledCommits.includes(2) || remainingScheduledCommits !== 0) {
  throw new Error("Stats coalescing did not commit the latest value or cancel stale UI work");
}

const canvasBuffer = { width: 508, height: 508 };
if (resizeCanvasBuffer(canvasBuffer, 508, 508, 1)) {
  throw new Error("Canvas backing store reset without a layout change");
}

const letterboxedPointer = normalizeArenaPointer(510, 420, { left: 110, top: 20, width: 800, height: 800 }, LEGACY_DEFAULT_ARENA);
if (letterboxedPointer.x !== 0.5 || letterboxedPointer.y !== 0.5) throw new Error("Editor pointer conversion ignored the letterboxed square arena");
if (!resizeCanvasBuffer(canvasBuffer, 509, 508, 1) || canvasBuffer.width !== 509) {
  throw new Error("Canvas backing store did not update after a layout change");
}

const editableObstacle = { x: 0.3, y: 0.35, width: 0.16, height: 0.12, moving: true, motion: "vertical" as const, amplitude: 0.18, speed: 1.2, phase: 0.4 };
const resizeCorners = {
  "north-west": { pointer: { x: 0.2, y: 0.25 }, expected: { x: 0.2, y: 0.25, width: 0.26, height: 0.22 } },
  "north-east": { pointer: { x: 0.58, y: 0.25 }, expected: { x: 0.3, y: 0.25, width: 0.28, height: 0.22 } },
  "south-west": { pointer: { x: 0.2, y: 0.55 }, expected: { x: 0.2, y: 0.35, width: 0.26, height: 0.2 } },
  "south-east": { pointer: { x: 0.58, y: 0.55 }, expected: { x: 0.3, y: 0.35, width: 0.28, height: 0.2 } },
} as const;
for (const [corner, expectation] of Object.entries(resizeCorners) as [keyof typeof resizeCorners, (typeof resizeCorners)[keyof typeof resizeCorners]][]) {
  const resized = resizeObstacle(editableObstacle, corner, expectation.pointer);
  for (const property of ["x", "y", "width", "height"] as const) {
    if (Math.abs(resized[property] - expectation.expected[property]) > 1e-12) throw new Error(`${corner} resize did not keep its opposite corner anchored`);
  }
  if (resized.motion !== editableObstacle.motion || resized.amplitude !== editableObstacle.amplitude || resized.phase !== editableObstacle.phase) {
    throw new Error(`${corner} resize changed moving obstacle behavior`);
  }
}
const minimumResized = resizeObstacle(editableObstacle, "south-east", { x: 0.301, y: 0.351 });
if (Math.abs(minimumResized.width - OBSTACLE_MIN_SIZE) > 1e-12 || Math.abs(minimumResized.height - OBSTACLE_MIN_SIZE) > 1e-12) throw new Error("Resize did not clamp its minimum dimensions");
const maximumResized = resizeObstacle(editableObstacle, "north-west", { x: -1, y: -1 });
const maximumAnchoredWidth = Math.min(OBSTACLE_MAX_SIZE, editableObstacle.x + editableObstacle.width - ARENA_INSET);
const maximumAnchoredHeight = Math.min(OBSTACLE_MAX_SIZE, editableObstacle.y + editableObstacle.height - ARENA_INSET);
if (Math.abs(maximumResized.width - maximumAnchoredWidth) > 1e-12 || Math.abs(maximumResized.height - maximumAnchoredHeight) > 1e-12 || maximumResized.x < ARENA_INSET || maximumResized.y < ARENA_INSET) throw new Error("Resize did not clamp its maximum dimensions and arena edge");
const keyboardResize = resizeObstacle(editableObstacle, "south-east", resizePointerForKeyboard(editableObstacle, "south-east", { x: 0.01, y: 0.01 }));
if (Math.abs(keyboardResize.width - editableObstacle.width - 0.01) > 1e-12 || Math.abs(keyboardResize.height - editableObstacle.height - 0.01) > 1e-12) throw new Error("Keyboard resize did not preserve the corner coordinate");
const handlePressOffset = { x: 0.014, y: -0.009 };
const dragStart = resizePointerForKeyboard(editableObstacle, "south-east", handlePressOffset);
const dragEnd = { x: dragStart.x + 0.08, y: dragStart.y + 0.05 };
const exactPointerUp = resizeObstacle(editableObstacle, "south-east", resizePointerFromDrag(editableObstacle, "south-east", dragStart, dragEnd));
const clickWithoutMove = resizeObstacle(editableObstacle, "south-east", resizePointerFromDrag(editableObstacle, "south-east", dragStart, dragStart));
if (Math.abs(exactPointerUp.width - (editableObstacle.width + 0.08)) > 1e-12 || Math.abs(exactPointerUp.height - (editableObstacle.height + 0.05)) > 1e-12 || Math.abs(clickWithoutMove.width - editableObstacle.width) > 1e-12 || Math.abs(clickWithoutMove.height - editableObstacle.height) > 1e-12) {
  throw new Error("Resize did not retain the exact pointer-up coordinate");
}
const serializedResize = normalizeCustomLevel({ robot: { x: 0.1, y: 0.1 }, goal: { x: 0.9, y: 0.9 }, obstacles: [keyboardResize] });
if (Math.abs(serializedResize.obstacles[0].width - keyboardResize.width) > 1e-12
  || Math.abs(serializedResize.obstacles[0].height - keyboardResize.height) > 1e-12
  || serializedResize.obstacles[0].motion !== keyboardResize.motion) throw new Error("Obstacle resizing did not survive custom-level serialization");
const largePointer = normalizeArenaPointer(800, 450, { left: 80, top: 0, width: 1440, height: 900 }, { widthMeters: 8, heightMeters: 5 });
if (largePointer.x !== 4 || largePointer.y !== 2.5) throw new Error("Editor pointer did not invert the 8 × 5 m projection");
const largeResize = resizeObstacle(
  { x: 2, y: 1, width: 0.2, height: 0.2 },
  "south-east",
  { x: 3.4, y: 2.2 },
  { widthMeters: 8, heightMeters: 5 },
);
if (Math.abs(largeResize.width - 1.4) > 1e-12 || Math.abs(largeResize.height - 1.2) > 1e-12) {
  throw new Error("Direct box resize did not use physical metres in a large arena");
}

console.log("Level editor passed");
