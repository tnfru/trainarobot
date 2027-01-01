#!/usr/bin/env node

import { execFile, execFileSync } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { cpus, freemem, loadavg, platform, release, tmpdir, totalmem } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { chromium, firefox } from "playwright";
import { build, preview } from "vite";
import {
  gitDirtyMetadata,
  sanitizedErrorDetails,
  sanitizeArtifactText,
} from "./wasm-benchmark-artifact-sanitize.mjs";
import {
  cpuListsEquivalent,
  normalizeBenchmarkBrowsers,
} from "./wasm-benchmark-cli.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const REPOSITORY_ROOT = path.resolve(path.dirname(SCRIPT_PATH), "..");
const BENCHMARK_ROOT = path.join(REPOSITORY_ROOT, "benchmarks", "wasm");
const VITE_CONFIG = path.join(BENCHMARK_ROOT, "vite.config.ts");
const VIEWPORT = Object.freeze({ width: 1280, height: 720 });
const DEFAULT_CPU_AFFINITY = "0-7";
const PREVIEW_HOST = "127.0.0.2";
const PREVIEW_PORT = 3000;

const SCOPE_DEFAULTS = Object.freeze({
  smoke: { repetitions: 1, samples: 64, warmupSamples: 16 },
  matrix: { repetitions: 3, samples: 512, warmupSamples: 128 },
  gate: { repetitions: 5, samples: 4096, warmupSamples: 512 },
});

function usage() {
  return `Usage:
  node scripts/run-wasm-browser-benchmark.mjs --output <directory> [options]

Options:
  --scope <smoke|matrix|gate>       Benchmark scope. Default: smoke
  --browser <chromium|firefox>      Browser to run. Repeat or comma-separate. Default: both
  --repetitions <count>             Override the scope repetition count
  --samples <count>                 Override measured samples per repetition
  --warmup-samples <count>          Override warm-up samples per pass
  --structured-clone-iterations <n> Clone microbenchmark iterations. Default: 64
  --case-id <id>                    Restrict to a case inside the selected scope. Repeatable
  --phase-trace                     Save per-batch trace data for gate profile passes
  --cpu-affinity <list|current>     Pin the runner and browser tree. Default: ${DEFAULT_CPU_AFFINITY}
  --help                            Show this help

Scope defaults:
  smoke: 1 repetition, 64 samples, 16 warm-up samples
  matrix: 3 repetitions, 512 samples, 128 warm-up samples
  gate: 5 repetitions, 4096 samples, 512 warm-up samples`;
}

function positiveInteger(name, value, { allowZero = false } = {}) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < (allowZero ? 0 : 1)) {
    throw new Error(`${name} must be ${allowZero ? "a non-negative" : "a positive"} integer`);
  }
  return parsed;
}

function parseCli() {
  const { values } = parseArgs({
    options: {
      output: { type: "string" },
      scope: { type: "string", default: "smoke" },
      browser: { type: "string", multiple: true },
      repetitions: { type: "string" },
      samples: { type: "string" },
      "warmup-samples": { type: "string" },
      "structured-clone-iterations": { type: "string" },
      "case-id": { type: "string", multiple: true },
      "phase-trace": { type: "boolean", default: false },
      "cpu-affinity": { type: "string", default: DEFAULT_CPU_AFFINITY },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: false,
    strict: true,
  });
  if (values.help) {
    process.stdout.write(`${usage()}\n`);
    process.exit(0);
  }
  if (!values.output) throw new Error("--output is required so raw evidence has an explicit durable destination");
  if (!(values.scope in SCOPE_DEFAULTS)) throw new Error(`Unknown scope: ${values.scope}`);
  if (values["phase-trace"] && values.scope !== "gate") throw new Error("--phase-trace is valid only with --scope gate");
  const defaults = SCOPE_DEFAULTS[values.scope];
  const browsers = normalizeBenchmarkBrowsers(values.browser);
  const affinity = values["cpu-affinity"];
  if (affinity !== "current" && !/^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.test(affinity)) {
    throw new Error("--cpu-affinity must be 'current' or a Linux CPU list such as 0-7 or 0,2,4-7");
  }
  return {
    outputRoot: path.resolve(values.output),
    scope: values.scope,
    browsers,
    repetitions: values.repetitions === undefined ? defaults.repetitions : positiveInteger("repetitions", values.repetitions),
    samples: values.samples === undefined ? defaults.samples : positiveInteger("samples", values.samples),
    warmupSamples: values["warmup-samples"] === undefined
      ? defaults.warmupSamples
      : positiveInteger("warmup-samples", values["warmup-samples"], { allowZero: true }),
    structuredCloneIterations: values["structured-clone-iterations"] === undefined
      ? 64
      : positiveInteger("structured-clone-iterations", values["structured-clone-iterations"]),
    caseIds: values["case-id"]?.length ? values["case-id"] : undefined,
    capturePhaseTrace: values["phase-trace"],
    cpuAffinity: affinity,
  };
}

function execFileText(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd: REPOSITORY_ROOT, encoding: "utf8", ...options }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve(stdout.trimEnd());
    });
  });
}

async function readOptional(filePath) {
  try {
    return (await readFile(filePath, "utf8")).trim();
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "EACCES") return null;
    throw error;
  }
}

async function currentAffinity() {
  const status = await readFile("/proc/self/status", "utf8");
  return status.match(/^Cpus_allowed_list:\s*(.+)$/m)?.[1]?.trim() ?? null;
}

async function pinCpuAffinity(requested) {
  const before = await currentAffinity();
  if (requested === "current") return { requested, before, after: before, commandOutput: null };
  let commandOutput;
  try {
    commandOutput = execFileSync("taskset", ["-pc", requested, String(process.pid)], { encoding: "utf8" }).trim();
  } catch (error) {
    throw new Error(`Could not pin CPU affinity to ${requested}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const after = await currentAffinity();
  if (!cpuListsEquivalent(after, requested)) {
    throw new Error(`CPU affinity request ${requested} resolved to ${after ?? "unknown"}`);
  }
  return { requested, before, after, commandOutput };
}

async function gitMetadata() {
  const [revision, branch, statusText] = await Promise.all([
    execFileText("git", ["rev-parse", "HEAD"]),
    execFileText("git", ["branch", "--show-current"]),
    execFileText("git", ["status", "--porcelain=v1", "--untracked-files=all"]),
  ]);
  return {
    revision,
    shortRevision: revision.slice(0, 12),
    branch: branch || null,
    ...gitDirtyMetadata(statusText),
  };
}

async function packageVersion(packageName) {
  const packagePath = path.join(REPOSITORY_ROOT, "node_modules", packageName, "package.json");
  return JSON.parse(await readFile(packagePath, "utf8")).version;
}

async function hostMetadata(affinity) {
  const cpuList = cpus();
  return {
    platform: platform(),
    release: release(),
    architecture: process.arch,
    node: process.version,
    cpu: {
      model: cpuList[0]?.model ?? null,
      logicalCount: cpuList.length,
      speedMHzAtStart: cpuList.map(({ speed }) => speed),
    },
    affinity,
    loadAverageAtStart: loadavg(),
    memoryBytesAtStart: { total: totalmem(), free: freemem() },
    cpuGovernor: await readOptional("/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor"),
    cpuBoost: await readOptional("/sys/devices/system/cpu/cpufreq/boost"),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

async function createRunDirectory(outputRoot, scope, shortRevision) {
  await mkdir(outputRoot, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:.]/g, "");
  const baseName = `${stamp}-${shortRevision}-${scope}`;
  for (let suffix = 0; suffix < 100; suffix += 1) {
    const name = suffix === 0 ? baseName : `${baseName}-${suffix}`;
    const candidate = path.join(outputRoot, name);
    try {
      await mkdir(candidate);
      return candidate;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }
  throw new Error(`Could not allocate a unique run directory under ${outputRoot}`);
}

async function writeJsonExclusive(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
}

async function scanBundle(directory) {
  const assets = [];
  async function visit(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await visit(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      const bytes = (await stat(absolute)).size;
      const contents = await readFile(absolute);
      assets.push({
        path: path.relative(directory, absolute),
        bytes,
        gzipBytes: gzipSync(contents).byteLength,
      });
    }
  }
  await visit(directory);
  assets.sort((left, right) => left.path.localeCompare(right.path));
  const javascript = assets.filter((asset) => /\.(?:js|mjs)$/.test(asset.path));
  return {
    totalBytes: assets.reduce((total, asset) => total + asset.bytes, 0),
    totalGzipBytes: assets.reduce((total, asset) => total + asset.gzipBytes, 0),
    javascriptBytes: javascript.reduce((total, asset) => total + asset.bytes, 0),
    javascriptGzipBytes: javascript.reduce((total, asset) => total + asset.gzipBytes, 0),
    assets,
  };
}

async function childPids(pid) {
  let taskEntries;
  try {
    taskEntries = await readdir(`/proc/${pid}/task`, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  const children = new Set();
  await Promise.all(taskEntries.filter((entry) => entry.isDirectory()).map(async (entry) => {
    const value = await readOptional(`/proc/${pid}/task/${entry.name}/children`);
    if (!value) return;
    for (const child of value.split(/\s+/)) {
      const parsed = Number(child);
      if (Number.isInteger(parsed) && parsed > 0) children.add(parsed);
    }
  }));
  return [...children];
}

async function processTreePids(rootPid) {
  const found = new Set();
  const pending = [rootPid];
  while (pending.length) {
    const pid = pending.pop();
    if (!pid || found.has(pid)) continue;
    found.add(pid);
    for (const child of await childPids(pid)) {
      if (!found.has(child)) pending.push(child);
    }
  }
  return [...found].sort((left, right) => left - right);
}

function smapsValue(contents, name) {
  return Number(contents.match(new RegExp(`^${name}:\\s+(\\d+)\\s+kB$`, "m"))?.[1] ?? 0);
}

async function processMemory(pid) {
  try {
    const [rollup, name] = await Promise.all([
      readFile(`/proc/${pid}/smaps_rollup`, "utf8"),
      readOptional(`/proc/${pid}/comm`),
    ]);
    return {
      pid,
      name,
      pssKiB: smapsValue(rollup, "Pss"),
      rssKiB: smapsValue(rollup, "Rss"),
    };
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ESRCH") return null;
    throw error;
  }
}

async function linuxProcessTreePss(rootPid) {
  if (platform() !== "linux") return null;
  const pids = await processTreePids(rootPid);
  const processes = (await Promise.all(pids.map(processMemory))).filter(Boolean);
  return {
    capturedAt: new Date().toISOString(),
    rootPid,
    processCount: processes.length,
    totalPssKiB: processes.reduce((total, processValue) => total + processValue.pssKiB, 0),
    totalRssKiB: processes.reduce((total, processValue) => total + processValue.rssKiB, 0),
    processes,
  };
}

function browserLaunchConditions(name) {
  const common = {
    headless: true,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  };
  if (name === "chromium") {
    const args = [
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--enable-precise-memory-info",
      "--no-first-run",
    ];
    return { launchOptions: { ...common, args }, recorded: { headless: true, args, firefoxUserPrefs: null } };
  }
  const firefoxUserPrefs = {
    "dom.min_background_timeout_value": 0,
    "dom.timeout.background_throttling_max_budget": -1,
    "privacy.reduceTimerPrecision": false,
  };
  return {
    launchOptions: { ...common, firefoxUserPrefs },
    recorded: { headless: true, args: [], firefoxUserPrefs },
  };
}

async function navigationSnapshot(page) {
  return page.evaluate(() => {
    const navigation = performance.getEntriesByType("navigation")[0];
    if (!(navigation instanceof PerformanceNavigationTiming)) return null;
    return {
      type: navigation.type,
      startTime: navigation.startTime,
      fetchStart: navigation.fetchStart,
      responseStart: navigation.responseStart,
      responseEnd: navigation.responseEnd,
      domInteractive: navigation.domInteractive,
      domContentLoadedEventEnd: navigation.domContentLoadedEventEnd,
      loadEventEnd: navigation.loadEventEnd,
      duration: navigation.duration,
      transferSize: navigation.transferSize,
      encodedBodySize: navigation.encodedBodySize,
      decodedBodySize: navigation.decodedBodySize,
    };
  });
}

function artifactName(browserName, scope) {
  if (scope === "matrix") return `${browserName}-baseline.json`;
  if (scope === "gate") return `${browserName}-gate-js.json`;
  return `${browserName}-smoke.json`;
}

async function runBrowser({
  browserName,
  browserType,
  url,
  cli,
  commonMetadata,
  runDirectory,
}) {
  const startedAt = new Date().toISOString();
  const executablePath = browserType.executablePath();
  await access(executablePath, fsConstants.X_OK);
  const conditions = browserLaunchConditions(browserName);
  const browserStartupStartedAt = performance.now();
  let browserServer;
  let browser;
  let context;
  const hostMemorySamples = [];
  try {
    browserServer = await browserType.launchServer({
      executablePath,
      ...conditions.launchOptions,
    });
    const browserProcess = browserServer.process();
    if (!browserProcess?.pid) throw new Error(`${browserName} launchServer did not expose a process id`);
    browser = await browserType.connect(browserServer.wsEndpoint());
    const browserStartupMs = performance.now() - browserStartupStartedAt;
    const contextStartedAt = performance.now();
    context = await browser.newContext({
      viewport: VIEWPORT,
      screen: VIEWPORT,
      deviceScaleFactor: 1,
      locale: "en-US",
      timezoneId: "UTC",
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    const contextStartupMs = performance.now() - contextStartedAt;
    const page = await context.newPage();
    page.on("pageerror", (error) => process.stderr.write(`[${browserName}] page error: ${error.message}\n`));
    await page.exposeFunction("__wasmBenchmarkProgress", async ({ type, caseId, caseIndex, caseCount }) => {
      if (type === "case-start") process.stdout.write(`[${browserName}] ${caseIndex + 1}/${caseCount} ${caseId}\n`);
    });
    await page.exposeFunction("__wasmBenchmarkHostSample", async (checkpoint) => {
      const sample = await linuxProcessTreePss(browserProcess.pid);
      hostMemorySamples.push({ checkpoint, sample });
      return sample;
    });
    const pageLoadStartedAt = performance.now();
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => typeof window.__wasmBenchmark?.run === "function");
    const pageLoadWallMs = performance.now() - pageLoadStartedAt;
    const navigation = await navigationSnapshot(page);
    const runtimeBefore = await page.evaluate(() => ({
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
      crossOriginIsolated,
      viewport: { width: innerWidth, height: innerHeight },
      devicePixelRatio,
    }));
    const benchmark = await page.evaluate((config) => window.__wasmBenchmark.run(config), {
      scope: cli.scope,
      repetitions: cli.repetitions,
      samples: cli.samples,
      warmupSamples: cli.warmupSamples,
      capturePhaseTrace: cli.capturePhaseTrace,
      structuredCloneIterations: cli.structuredCloneIterations,
      caseIds: cli.caseIds,
    });
    const artifact = {
      schemaVersion: 1,
      kind: "wasm-browser-benchmark-artifact",
      status: "complete",
      startedAt,
      endedAt: new Date().toISOString(),
      source: commonMetadata.source,
      command: commonMetadata.command,
      host: commonMetadata.host,
      tooling: commonMetadata.tooling,
      viteBuild: commonMetadata.viteBuild,
      browser: {
        name: browserName,
        version: browser.version(),
        executable: path.basename(executablePath),
        processId: browserProcess.pid,
        startupMs: browserStartupMs,
        contextStartupMs,
        launch: conditions.recorded,
        context: {
          viewport: VIEWPORT,
          screen: VIEWPORT,
          deviceScaleFactor: 1,
          locale: "en-US",
          timezoneId: "UTC",
          colorScheme: "light",
          reducedMotion: "reduce",
          freshProfile: true,
        },
        runtime: runtimeBefore,
      },
      load: {
        pageLoadWallMs,
        navigation,
        wasmCompileMs: null,
      },
      hostMemorySamples,
      benchmark,
      limitations: [
        "Linux recursive browser-process PSS is the primary memory metric and includes browser support processes.",
        "performance.memory is Chromium-only supplemental evidence and is null where unavailable.",
        "The JS baseline has no WebAssembly fetch, compile, or instantiation phase.",
        "The benchmark mirrors rollout collection but does not render UI or post trainer stats to the application thread.",
      ],
    };
    const filePath = path.join(runDirectory, artifactName(browserName, cli.scope));
    await writeJsonExclusive(filePath, artifact);
    return { browser: browserName, status: "complete", file: path.basename(filePath) };
  } catch (error) {
    const artifact = {
      schemaVersion: 1,
      kind: "wasm-browser-benchmark-artifact",
      status: "failed",
      startedAt,
      endedAt: new Date().toISOString(),
      source: commonMetadata.source,
      command: commonMetadata.command,
      host: commonMetadata.host,
      tooling: commonMetadata.tooling,
      viteBuild: commonMetadata.viteBuild,
      browser: { name: browserName, executable: path.basename(executablePath), launch: conditions.recorded },
      hostMemorySamples,
      error: sanitizedErrorDetails(error, REPOSITORY_ROOT),
    };
    const filePath = path.join(runDirectory, artifactName(browserName, cli.scope));
    await writeJsonExclusive(filePath, artifact);
    return { browser: browserName, status: "failed", file: path.basename(filePath), error: artifact.error };
  } finally {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await browserServer?.close().catch(() => {});
  }
}

async function main() {
  const cli = parseCli();
  const affinity = await pinCpuAffinity(cli.cpuAffinity);
  const source = await gitMetadata();
  const runDirectory = await createRunDirectory(cli.outputRoot, cli.scope, source.shortRevision);
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), "train-a-robot-wasm-browser-"));
  const buildDirectory = path.join(temporaryRoot, "dist");
  let previewServer;
  const runStartedAt = new Date().toISOString();
  try {
    const host = await hostMetadata(affinity);
    const tooling = {
      node: process.version,
      vite: await packageVersion("vite"),
      playwright: await packageVersion("playwright"),
    };
    const buildStartedAt = performance.now();
    await build({
      configFile: VITE_CONFIG,
      root: BENCHMARK_ROOT,
      logLevel: "warn",
      build: { outDir: buildDirectory, emptyOutDir: true },
    });
    const buildMs = performance.now() - buildStartedAt;
    const viteBuild = {
      startedFromCleanProcess: true,
      buildMs,
      bundle: await scanBundle(buildDirectory),
    };
    previewServer = await preview({
      configFile: VITE_CONFIG,
      root: BENCHMARK_ROOT,
      logLevel: "warn",
      build: { outDir: buildDirectory },
      preview: { host: PREVIEW_HOST, port: PREVIEW_PORT, strictPort: true },
    });
    const command = {
      cwd: ".",
      argv: process.argv.map((argument) => sanitizeArtifactText(argument, REPOSITORY_ROOT)),
      normalizedOptions: {
        scope: cli.scope,
        browsers: cli.browsers,
        repetitions: cli.repetitions,
        samples: cli.samples,
        warmupSamples: cli.warmupSamples,
        structuredCloneIterations: cli.structuredCloneIterations,
        caseIds: cli.caseIds ?? null,
        capturePhaseTrace: cli.capturePhaseTrace,
        cpuAffinity: cli.cpuAffinity,
        host: PREVIEW_HOST,
        port: PREVIEW_PORT,
        outputRoot: path.relative(REPOSITORY_ROOT, cli.outputRoot) || ".",
      },
    };
    const commonMetadata = { source, command, host, tooling, viteBuild };
    const url = `http://${PREVIEW_HOST}:${PREVIEW_PORT}/`;
    const browserTypes = { chromium, firefox };
    const results = [];
    for (const browserName of cli.browsers) {
      results.push(await runBrowser({
        browserName,
        browserType: browserTypes[browserName],
        url,
        cli,
        commonMetadata,
        runDirectory,
      }));
    }
    const manifest = {
      schemaVersion: 1,
      kind: "wasm-browser-benchmark-run",
      status: results.every(({ status }) => status === "complete") ? "complete" : "failed",
      startedAt: runStartedAt,
      endedAt: new Date().toISOString(),
      source,
      command,
      host,
      tooling,
      viteBuild,
      results,
    };
    await writeJsonExclusive(path.join(runDirectory, "manifest.json"), manifest);
    process.stdout.write(`${JSON.stringify({ runDirectory, status: manifest.status, results })}\n`);
    if (manifest.status !== "complete") process.exitCode = 1;
  } catch (error) {
    await writeJsonExclusive(path.join(runDirectory, "runner-failure.json"), {
      schemaVersion: 1,
      kind: "wasm-browser-benchmark-runner-failure",
      status: "failed",
      startedAt: runStartedAt,
      endedAt: new Date().toISOString(),
      source,
      error: sanitizedErrorDetails(error, REPOSITORY_ROOT),
    }).catch(() => {});
    throw error;
  } finally {
    await previewServer?.close().catch(() => {});
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  const details = sanitizedErrorDetails(error, REPOSITORY_ROOT);
  process.stderr.write(`${details.stack ?? details.message}\n`);
  process.exitCode = 1;
});
