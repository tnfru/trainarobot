import type { PpoUpdateDiagnostics } from "../types.ts";

/**
 * PPO's action noise σ after an update, as one number: the geometric mean over the action
 * dimensions, recovered from the diagonal Gaussian's entropy, which is the sum over the
 * dimensions of log σ + ½ log(2πe).
 */
export function policySigma(diagnostics: Pick<PpoUpdateDiagnostics, "policyEntropy">, actionSize: number) {
  return Math.exp(diagnostics.policyEntropy / actionSize - 0.5 * Math.log(2 * Math.PI * Math.E));
}
