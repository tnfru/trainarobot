/**
 * Lesson 5's horizon ring: a dashed circle around the robot as far as it can drive within
 * its effective horizon (`lib/course/horizon.ts`). Drawn on the arena canvas after the robot.
 */
export function drawHorizonRing(context: CanvasRenderingContext2D, centerX: number, centerY: number, radiusPixels: number, color: string) {
  context.save();
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.setLineDash([6, 5]);
  context.beginPath();
  context.arc(centerX, centerY, radiusPixels, 0, Math.PI * 2);
  context.stroke();
  context.restore();
}
