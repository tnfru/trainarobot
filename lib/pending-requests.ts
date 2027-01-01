/**
 * Answers a worker owes by request id. A worker that fails reports no id, so `rejectAll`
 * settles everything still waiting, and a request never answered is cut off by `timeout`:
 * nothing may wait forever. Stopping a worker that is still busy is the caller's job.
 */
export function createPendingRequests<Value>(timeout: { ms: number; reason: string }) {
  const pending = new Map<number, { resolve: (value: Value) => void; reject: (reason: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const settle = (requestId: number) => {
    const entry = pending.get(requestId);
    if (!entry) return null;
    clearTimeout(entry.timer);
    pending.delete(requestId);
    return entry;
  };
  return {
    add(requestId: number) {
      return new Promise<Value>((resolve, reject) => {
        const timer = setTimeout(() => settle(requestId)?.reject(new Error(timeout.reason)), timeout.ms);
        pending.set(requestId, { resolve, reject, timer });
      });
    },
    resolve(requestId: number, value: Value) {
      settle(requestId)?.resolve(value);
    },
    reject(requestId: number, reason: string) {
      settle(requestId)?.reject(new Error(reason));
    },
    rejectAll(reason: string) {
      for (const requestId of [...pending.keys()]) settle(requestId)?.reject(new Error(reason));
    },
  };
}

/** A policy snapshot serialises the network once; a worker that has not answered in 15 s is stuck. */
export const POLICY_SNAPSHOT_TIMEOUT = { ms: 15_000, reason: "Policy snapshot timed out" };
