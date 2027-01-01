import type { TrainingBackendPreference, TrainingRuntimeBackend } from "./types.ts";

export type ComputeBackendSelectionPhase = "active" | "staged" | "initializing" | "error";

export type ComputeBackendSelectionState = {
  preference: TrainingBackendPreference;
  activeBackend: TrainingRuntimeBackend;
  phase: ComputeBackendSelectionPhase;
  error: string | null;
};

export function shouldInitializeComputeBackend(
  preference: TrainingBackendPreference,
  activeBackend: TrainingRuntimeBackend,
  attemptedForSession: boolean,
) {
  if (preference === "cpu" || activeBackend === "webgpu") return false;
  if (preference === "webgpu") return true;
  return !attemptedForSession;
}

function preferenceIsActive(
  preference: TrainingBackendPreference,
  activeBackend: TrainingRuntimeBackend,
) {
  if (preference === "auto") return true;
  if (preference === "cpu") return activeBackend === "js-cpu";
  return activeBackend === "webgpu";
}

export function createComputeBackendSelection(
  preference: TrainingBackendPreference,
  activeBackend: TrainingRuntimeBackend,
): ComputeBackendSelectionState {
  return { preference, activeBackend, phase: "active", error: null };
}

export function selectComputeBackendPreference(
  current: ComputeBackendSelectionState,
  preference: TrainingBackendPreference,
): ComputeBackendSelectionState {
  if (preference === current.preference) return current;
  return {
    ...current,
    preference,
    phase: "staged",
    error: null,
  };
}

export function beginComputeBackendInitialization(
  current: ComputeBackendSelectionState,
  preference: TrainingBackendPreference,
): ComputeBackendSelectionState {
  const selected = selectComputeBackendPreference(current, preference);
  return { ...selected, phase: "initializing", error: null };
}

export function observeActiveComputeBackend(
  current: ComputeBackendSelectionState,
  activeBackend: TrainingRuntimeBackend,
): ComputeBackendSelectionState {
  if (activeBackend === current.activeBackend) return current;
  return {
    ...current,
    activeBackend,
    phase: current.phase === "error"
      ? "error"
      : preferenceIsActive(current.preference, activeBackend) ? "active" : "staged",
  };
}

export function completeComputeBackendInitialization(
  current: ComputeBackendSelectionState,
  attemptedPreference: TrainingBackendPreference,
  activeBackend: TrainingRuntimeBackend,
): ComputeBackendSelectionState {
  if (attemptedPreference !== current.preference) {
    return observeActiveComputeBackend(current, activeBackend);
  }
  if (!preferenceIsActive(attemptedPreference, activeBackend)) {
    return {
      ...current,
      activeBackend,
      phase: "error",
      error: "Hardware WebGPU was requested, but the runtime is still using JavaScript CPU.",
    };
  }
  return { ...current, activeBackend, phase: "active", error: null };
}

export function failComputeBackendInitialization(
  current: ComputeBackendSelectionState,
  attemptedPreference: TrainingBackendPreference,
  activeBackend: TrainingRuntimeBackend,
  reason: string,
): ComputeBackendSelectionState {
  if (
    attemptedPreference !== "webgpu"
    || current.phase !== "initializing"
    || attemptedPreference !== current.preference
  ) {
    return observeActiveComputeBackend(current, activeBackend);
  }
  return {
    ...current,
    activeBackend,
    phase: "error",
    error: reason,
  };
}

export function dismissComputeBackendError(
  current: ComputeBackendSelectionState,
): ComputeBackendSelectionState {
  if (current.phase !== "error") return current;
  return {
    ...current,
    phase: preferenceIsActive(current.preference, current.activeBackend) ? "active" : "staged",
    error: null,
  };
}

export function computeBackendErrorDetail(reason: string) {
  return reason.replace(/^JS CPU ACTIVE\s*·\s*/i, "");
}
