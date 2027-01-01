type TimerHandle = ReturnType<typeof setTimeout>;
type ScheduleTimer = (callback: () => void, delayMs: number) => TimerHandle;
type CancelTimer = (timer: TimerHandle) => void;

export function createLatestValueCommitter<T>(
  commit: (value: T) => void,
  intervalMs: number,
  scheduleTimer: ScheduleTimer = (callback, delayMs) => setTimeout(callback, delayMs),
  cancelTimer: CancelTimer = (timer) => clearTimeout(timer),
) {
  let timer: TimerHandle | null = null;
  let pendingValue: T | undefined;
  let hasPendingValue = false;

  const flush = () => {
    timer = null;
    if (!hasPendingValue) return;
    const value = pendingValue as T;
    pendingValue = undefined;
    hasPendingValue = false;
    commit(value);
  };

  const cancelPending = () => {
    if (timer !== null) cancelTimer(timer);
    timer = null;
    pendingValue = undefined;
    hasPendingValue = false;
  };

  return {
    queue(value: T) {
      pendingValue = value;
      hasPendingValue = true;
      if (timer === null) timer = scheduleTimer(flush, intervalMs);
    },
    commitNow(value: T) {
      cancelPending();
      commit(value);
    },
    dispose: cancelPending,
  };
}
