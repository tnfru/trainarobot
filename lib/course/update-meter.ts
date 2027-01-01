// The "change per update" meter shows PPO's approximate KL between the policy before and
// after an update, on a log scale. Zone limits are measured on Open mat (course benchmark,
// learning-rate): 0.00005 stays below SMALL, 0.001 between, 0.02 above LARGE on all seeds.
export const UPDATE_SIZE_SMALL = 0.004;
export const UPDATE_SIZE_LARGE = 0.04;
const SCALE_MINIMUM = 0.0001;
const SCALE_MAXIMUM = 1;

export type UpdateSizeZone = "small" | "steady" | "large";

export function updateSizeZone(approximateKl: number): UpdateSizeZone {
  if (approximateKl < UPDATE_SIZE_SMALL) return "small";
  return approximateKl > UPDATE_SIZE_LARGE ? "large" : "steady";
}

/** Position on the meter, 0 to 1. */
export function updateSizePosition(approximateKl: number) {
  const clamped = Math.min(SCALE_MAXIMUM, Math.max(SCALE_MINIMUM, approximateKl));
  return Math.log(clamped / SCALE_MINIMUM) / Math.log(SCALE_MAXIMUM / SCALE_MINIMUM);
}

export const UPDATE_SIZE_LABELS: Record<UpdateSizeZone, string> = {
  small: "almost nothing",
  steady: "steady",
  large: "far too much",
};
