import assert from "node:assert/strict";
import {
  WASM_BENCHMARK_ARENAS,
  WASM_BENCHMARK_MATRIX,
  WASM_BENCHMARK_RAY_COUNTS,
  WASM_BENCHMARK_WORKER_COUNTS,
  WASM_PRODUCTION_GATE_CASES,
  wasmBenchmarkSeed,
} from "../benchmarks/wasm/cases.ts";
import { ROBOT_IDS } from "../lib/robots.ts";
import {
  gitDirtyMetadata,
  sanitizedErrorDetails,
} from "./wasm-benchmark-artifact-sanitize.mjs";
import {
  cpuListsEquivalent,
  normalizeBenchmarkBrowsers,
  normalizeCpuList,
} from "./wasm-benchmark-cli.mjs";

assert.equal(WASM_BENCHMARK_MATRIX.length, 4 * 5 * 4 * 2 * 3, "factor matrix must contain 480 cases");
assert.equal(new Set(WASM_BENCHMARK_MATRIX.map(({ id }) => id)).size, WASM_BENCHMARK_MATRIX.length);
assert.deepEqual(new Set(WASM_BENCHMARK_MATRIX.map(({ arenaId }) => arenaId)), new Set(WASM_BENCHMARK_ARENAS.map(({ id }) => id)));
assert.deepEqual(new Set(WASM_BENCHMARK_MATRIX.map(({ robotId }) => robotId)), new Set(ROBOT_IDS));
assert.deepEqual(new Set(WASM_BENCHMARK_MATRIX.map(({ lidarRays }) => lidarRays)), new Set(WASM_BENCHMARK_RAY_COUNTS));
assert.deepEqual(new Set(WASM_BENCHMARK_MATRIX.map(({ movement }) => movement)), new Set(["static", "moving"]));
assert.deepEqual(new Set(WASM_BENCHMARK_MATRIX.map(({ workerCount }) => workerCount)), new Set(WASM_BENCHMARK_WORKER_COUNTS));

assert.equal(WASM_PRODUCTION_GATE_CASES.length, 3);
for (const gateCase of WASM_PRODUCTION_GATE_CASES) {
  assert.ok(WASM_BENCHMARK_MATRIX.some(({ id }) => id === gateCase.id), `${gateCase.id} must belong to the factor matrix`);
  assert.equal(gateCase.lidarRays, 360, `${gateCase.id} must remain a predeclared CPU-bound high-ray case`);
  assert.equal(wasmBenchmarkSeed(gateCase, 0), wasmBenchmarkSeed(gateCase, 0));
  assert.notEqual(wasmBenchmarkSeed(gateCase, 0), wasmBenchmarkSeed(gateCase, 1));
}

const localRepository = "/home/example/Documents/private/train-a-robot";
const localError = new Error(`failed at ${localRepository}/secret-customer-name.json and /tmp/browser-profile/private`);
localError.stack = `Error: failed\n    at file://${localRepository}/scripts/probe.mjs:1:1`;
const sanitizedError = sanitizedErrorDetails(localError, localRepository);
assert.equal(sanitizedError.message, "failed at <repo>/secret-customer-name.json and <tmp>/browser-profile/private");
assert.equal(sanitizedError.stack, "Error: failed\n    at file://<repo>/scripts/probe.mjs:1:1");
assert.doesNotMatch(JSON.stringify(sanitizedError), /\/home\/example|\/tmp\//);
assert.deepEqual(gitDirtyMetadata(" M secret-customer-name.json\n?? private-key.pem"), {
  dirty: true,
  statusEntryCount: 2,
});
assert.deepEqual(gitDirtyMetadata(""), { dirty: false, statusEntryCount: 0 });

assert.deepEqual(normalizeBenchmarkBrowsers(undefined), ["chromium", "firefox"]);
assert.deepEqual(normalizeBenchmarkBrowsers(["chromium, firefox", "chromium"]), ["chromium", "firefox"]);
assert.throws(() => normalizeBenchmarkBrowsers([""]), /must select at least one browser/);
assert.throws(() => normalizeBenchmarkBrowsers([", ,"]), /must select at least one browser/);
assert.throws(() => normalizeBenchmarkBrowsers(["webkit"]), /Unknown browser/);

assert.equal(normalizeCpuList("0,1"), "0-1");
assert.equal(normalizeCpuList("3,0-1,2"), "0-3");
assert.equal(cpuListsEquivalent("0,1", "0-1"), true);
assert.equal(cpuListsEquivalent("1,0", "0-1"), true);
assert.equal(cpuListsEquivalent("0-1,3", "0,1,3"), true);
assert.equal(cpuListsEquivalent("0-1", "0-2"), false);
assert.equal(cpuListsEquivalent(null, "0"), false);
assert.equal(cpuListsEquivalent("invalid", "0"), false);

console.log("WASM benchmark contract smoke passed");
