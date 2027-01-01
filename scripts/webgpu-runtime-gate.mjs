import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createServer } from "vite";

const modeArgument = process.argv.find((argument) => argument.startsWith("--mode="));
const mode = modeArgument?.slice("--mode=".length);
assert.ok(mode === "functional" || mode === "hardware", "Use --mode=functional or --mode=hardware");
const hardwareRequired = process.env.WEBGPU_REQUIRED === "1";
const allScenarios = [
  "ppo-two-epoch-remainder",
  "ppo-target-kl-enabled",
  "ppo-sigma-floor",
  "ppo-adam-reset",
  "ppo-reward-normalization",
  "dqn-linear-floor",
  "dqn-parity",
  "tensor-lifecycle",
];
const requestedScenario = process.env.WEBGPU_SCENARIO;
assert.ok(!requestedScenario || allScenarios.includes(requestedScenario), `Unknown WEBGPU_SCENARIO: ${requestedScenario}`);
const scenarios = requestedScenario ? [requestedScenario] : allScenarios;
const launchFlags = [
  "--headless=new",
  "--remote-debugging-address=127.0.0.1",
  "--remote-debugging-port=0",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  "--disable-dev-shm-usage",
  "--no-sandbox",
  "--enable-unsafe-webgpu",
];
if (mode === "functional") {
  launchFlags.push(
    "--enable-features=Vulkan",
    "--disable-vulkan-surface",
    "--use-vulkan=swiftshader",
  );
}

async function chromiumExecutable() {
  const candidates = [
    process.env.CHROMIUM_BIN,
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  throw new Error("WebGPU runtime gate requires Chromium; set CHROMIUM_BIN to its executable");
}

function waitForDevTools(browser) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Chromium DevTools did not start within 20 seconds")), 20_000);
    let stderr = "";
    browser.stderr.on("data", (chunk) => {
      stderr += chunk;
      const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
      if (!match) return;
      clearTimeout(timeout);
      resolve(match[1]);
    });
    browser.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Chromium exited before DevTools was ready (${code})\n${stderr.slice(-4_000)}`));
    });
    browser.once("error", (error) => {
      clearTimeout(timeout);
      reject(new Error(`Chromium could not start: ${error.message}`, { cause: error }));
    });
  });
}

async function stopBrowser(browser) {
  if (!browser || browser.pid === undefined || browser.exitCode !== null || browser.signalCode !== null) return;
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(() => {
      if (!browser.kill("SIGKILL")) finish();
    }, 3_000);
    browser.once("exit", finish);
    browser.once("close", finish);
    if (!browser.kill("SIGTERM")) finish();
  });
}

class CdpClient {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.closedError = null;
    this.socket = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Chromium DevTools WebSocket did not open within 15 seconds")), 15_000);
      const settle = (callback, value) => {
        clearTimeout(timeout);
        callback(value);
      };
      this.socket.addEventListener("open", () => settle(resolve), { once: true });
      this.socket.addEventListener("error", (event) => settle(reject, event), { once: true });
      this.socket.addEventListener("close", () => settle(reject, new Error("Chromium DevTools WebSocket closed before opening")), { once: true });
    });
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id) return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timeout);
      if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
      else pending.resolve(message.result);
    });
    const rejectPending = () => {
      this.closedError ??= new Error("Chromium DevTools connection closed before the command completed");
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timeout);
        pending.reject(this.closedError);
      }
      this.pending.clear();
    };
    this.socket.addEventListener("close", rejectPending);
    this.socket.addEventListener("error", rejectPending);
  }

  async send(method, params = {}, timeoutMs = 15_000) {
    await this.ready;
    if (this.closedError) throw this.closedError;
    const id = this.nextId++;
    const response = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Chromium DevTools command timed out after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { reject, resolve, timeout });
    });
    try {
      this.socket.send(JSON.stringify({ id, method, params }));
    } catch (error) {
      const pending = this.pending.get(id);
      if (pending) clearTimeout(pending.timeout);
      this.pending.delete(id);
      pending?.reject(error);
    }
    return response;
  }

  close() {
    this.socket.close();
  }
}

async function evaluate(client, expression) {
  const result = await client.send("Runtime.evaluate", {
    awaitPromise: true,
    expression,
    returnByValue: true,
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}

async function waitForResult(client) {
  for (let attempt = 0; attempt < 1_800; attempt += 1) {
    const result = await evaluate(client, "globalThis.__webGpuRuntimeGateResult ?? null");
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("WebGPU runtime worker did not finish within 180 seconds");
}

const temporaryRoot = await mkdtemp(join(tmpdir(), "train-a-robot-webgpu-gate-"));
const profile = join(temporaryRoot, "chromium-profile");
const cacheDir = join(temporaryRoot, "vite-cache");
const server = await createServer({
  appType: "custom",
  cacheDir,
  configFile: false,
  logLevel: "error",
  root: process.cwd(),
  server: {
    host: "127.0.0.1",
    port: 0,
    strictPort: false,
  },
  plugins: [{
    name: "webgpu-runtime-gate-page",
    configureServer(viteServer) {
      viteServer.middlewares.use("/__webgpu_runtime_gate__", (_request, response) => {
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.end(`<!doctype html>
<meta charset="utf-8">
<title>WebGPU runtime gate</title>
<script type="module">
  globalThis.__webGpuRuntimeGateResult = null;
  const scenario = new URLSearchParams(location.search).get("scenario");
  const gateWorker = new Worker("/scripts/webgpu-runtime-gate.worker.ts", { type: "module" });
  gateWorker.addEventListener("message", (event) => {
    globalThis.__webGpuRuntimeGateResult = event.data;
  }, { once: true });
  gateWorker.addEventListener("error", (event) => {
    globalThis.__webGpuRuntimeGateResult = {
      failure: event.message || "WebGPU runtime worker failed before reporting a result",
      scenario,
      stage: "worker-load",
      status: "FAIL",
    };
  }, { once: true });
  gateWorker.postMessage({ mode: ${JSON.stringify(mode)}, scenario });
</script>`);
      });
    },
  }],
});

async function runScenario(executable, gateUrl, scenario) {
  const scenarioProfile = `${profile}-${scenario}`;
  let browser;
  let client;
  try {
    browser = spawn(executable, [
      ...launchFlags,
      `--user-data-dir=${scenarioProfile}`,
      "about:blank",
    ], { stdio: ["ignore", "ignore", "pipe"] });
    const browserUrl = new URL(await waitForDevTools(browser));
    const scenarioUrl = `${gateUrl}?scenario=${encodeURIComponent(scenario)}`;
    const target = await fetch(`http://127.0.0.1:${browserUrl.port}/json/new?${encodeURIComponent(scenarioUrl)}`, { method: "PUT" }).then((response) => response.json());
    client = new CdpClient(target.webSocketDebuggerUrl);
    await client.send("Runtime.enable");
    await client.send("Page.enable");
    return await waitForResult(client);
  } finally {
    if (client) {
      await client.send("Page.close").catch(() => {});
      client.close();
    }
    await stopBrowser(browser);
    await rm(scenarioProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

try {
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address !== "string", "Vite did not expose its listening port");
  const gateUrl = `http://127.0.0.1:${address.port}/__webgpu_runtime_gate__`;
  const executable = await chromiumExecutable();
  const scenarioResults = {};
  let terminalResult;
  for (const scenario of scenarios) {
    const result = await runScenario(executable, gateUrl, scenario);
    scenarioResults[scenario] = result;
    if (result.status !== "PASS") {
      terminalResult = result;
      break;
    }
  }
  const first = scenarioResults[scenarios[0]];
  const result = terminalResult ?? {
    adapter: first.adapter,
    browser: first.browser,
    executionContext: "dedicated-worker",
    executionMode: first.executionMode,
    nativeProductRejection: first.nativeProductRejection,
    requestedMode: mode,
    scenarioIsolation: "Each scenario uses a fresh Chromium process, dedicated worker, and TFJS WebGPU backend so backend state cannot mask parity or lifecycle failures between cases.",
    stage: "complete",
    status: "PASS",
    suite: Object.fromEntries(scenarios.map((scenario) => [scenario, scenarioResults[scenario].suite])),
  };
  const report = {
    ...result,
    ...(terminalResult ? { scenarioResults } : {}),
    browserExecutable: executable,
    hardwareRequired,
    launchFlags,
  };
  console.log(JSON.stringify(report, null, 2));
  if (result.status === "SKIP_UNAVAILABLE") {
    assert.equal(mode, "hardware", "The mandatory software-functional gate cannot skip");
    assert.equal(hardwareRequired, false, `Hardware WebGPU is unavailable: ${result.reason}`);
  } else {
    assert.equal(result.status, "PASS", `WebGPU runtime gate failed at ${result.stage}: ${result.failure ?? "unknown failure"}`);
  }
} finally {
  await server.close();
  await rm(temporaryRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
