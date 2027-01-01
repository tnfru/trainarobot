// lib/pending-requests.ts, which the lab's policy snapshots go through: a worker that fails
// answers no request id, and one that hangs answers nothing; either way no caller may wait forever.
import assert from "node:assert/strict";

import { createPendingRequests } from "../lib/pending-requests.ts";

const requests = createPendingRequests<string>({ ms: 60_000, reason: "timed out" });
const answered = requests.add(1);
const interrupted = requests.add(2);
requests.resolve(1, "policy");
assert.equal(await answered, "policy");
requests.rejectAll("The training worker stopped.");
await assert.rejects(interrupted, /The training worker stopped/);
requests.resolve(2, "late");
const refused = requests.add(3);
requests.reject(3, "Stale policy snapshot request");
await assert.rejects(refused, /Stale policy snapshot request/);
// A worker that neither answers nor fails is cut off.
const hanging = createPendingRequests<string>({ ms: 5, reason: "Policy snapshot timed out" }).add(4);
await assert.rejects(hanging, /Policy snapshot timed out/);

console.log("pending requests smoke passed");
