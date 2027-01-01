// How the bundled course checkpoints are trained, chosen and measured. Shared by the
// generator and the smoke that checks the shipped files still reproduce.
const SELECTION_SEEDS = Array.from({ length: 12 }, (_, index) => 9_001 + index);

export const CHECKPOINT_PROTOCOL = {
  floors: {
    "open-mat": { trainingSamples: 80_000, candidateSeeds: [1, 2, 3] },
    "stone-garden": { trainingSamples: 160_000, candidateSeeds: [1, 2, 3] },
  },
  /** Chosen on other floors than the lesson seeds, so the reported test stays honest. */
  selectionSeeds: SELECTION_SEEDS,
  selectionTries: 2,
  /** Tries per lesson seed in the reported frozen test. */
  testTries: 20,
  demoSearchSeeds: 200,
  demoGoalsInARow: 5,
} as const;
