/** Share of seeds a claim must hold on: 4 of 5 (vision §2, principle 13). */
const REQUIRED_SHARE = 0.8;

/** A claim passes when it holds on the lesson seed and on at least 80 % of all measured seeds. */
export function claimPasses(holdsBySeed: Readonly<Record<number, boolean>>, lessonSeed: number) {
  const results = Object.values(holdsBySeed);
  const count = results.filter(Boolean).length;
  return holdsBySeed[lessonSeed] === true && count >= Math.ceil(REQUIRED_SHARE * results.length);
}
