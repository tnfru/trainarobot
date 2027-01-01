type CanvasBuffer = {
  width: number;
  height: number;
};

/**
 * Updating a canvas backing store clears every painted pixel. Only do it for
 * actual layout/DPR changes so interactive state updates keep the last frame.
 */
export function resizeCanvasBuffer(canvas: CanvasBuffer, cssWidth: number, cssHeight: number, devicePixelRatio: number) {
  const width = Math.round(cssWidth * devicePixelRatio);
  const height = Math.round(cssHeight * devicePixelRatio);
  if (canvas.width === width && canvas.height === height) return false;
  canvas.width = width;
  canvas.height = height;
  return true;
}
