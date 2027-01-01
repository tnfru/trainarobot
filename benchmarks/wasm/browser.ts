import {
  runWasmBrowserBenchmark,
  type WasmBrowserBenchmarkConfig,
} from "./browser-benchmark.ts";

const status = document.querySelector<HTMLElement>("#status");
if (status) status.textContent = "Benchmark harness ready";

window.__wasmBenchmark = {
  async run(config: WasmBrowserBenchmarkConfig) {
    if (status) status.textContent = `Running ${config.scope} benchmark`;
    try {
      const result = await runWasmBrowserBenchmark(config);
      if (status) status.textContent = "Benchmark complete";
      return result;
    } catch (error) {
      if (status) status.textContent = error instanceof Error ? error.message : "Benchmark failed";
      throw error;
    }
  },
};
