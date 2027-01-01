import { execFileSync } from "node:child_process";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

const argumentsByName = Object.fromEntries(process.argv.slice(2).map((argument) => {
  const [name, value] = argument.replace(/^--/, "").split("=", 2);
  return [name, value ?? "true"];
}));
if (!argumentsByName.output) throw new Error("--output=<path> is required");
const distDirectory = resolve(argumentsByName.dist ?? "dist/client");
const outputPath = resolve(argumentsByName.output);

function gitOutput(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function filesBelow(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? filesBelow(path) : [path];
  });
}

function sizesForFiles(paths) {
  if (paths.length === 0) return { fileCount: 0, rawBytes: 0, gzipBytes: 0, brotliBytes: 0 };
  const buffers = paths.map((path) => readFileSync(path));
  return {
    fileCount: paths.length,
    rawBytes: buffers.reduce((sum, buffer) => sum + buffer.byteLength, 0),
    gzipBytes: buffers.reduce((sum, buffer) => sum + gzipSync(buffer, { level: 9 }).byteLength, 0),
    brotliBytes: buffers.reduce((sum, buffer) => sum + brotliCompressSync(buffer, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).byteLength, 0),
  };
}

function asset(path) {
  return {
    path: relative(distDirectory, path),
    ...sizesForFiles([path]),
  };
}

if (!statSync(distDirectory).isDirectory()) throw new Error(`${distDirectory} is not a directory`);
const files = filesBelow(distDirectory);
const trainerWorkers = files.filter((path) => /trainer\.worker-[^/]+\.js$/.test(path));
const rolloutWorkers = files.filter((path) => /rollout\.worker-[^/]+\.js$/.test(path));
const wasmFiles = files.filter((path) => path.endsWith(".wasm"));
const javascriptFiles = files.filter((path) => path.endsWith(".js"));
const manifestPath = resolve(distDirectory, ".vite/manifest.json");
const artifact = {
  schemaVersion: 1,
  kind: "wasm-bundle-report",
  createdAt: new Date().toISOString(),
  source: {
    revision: gitOutput("rev-parse", "HEAD"),
    branch: gitOutput("branch", "--show-current"),
    dirty: gitOutput("status", "--porcelain").length > 0,
  },
  distDirectory: relative(process.cwd(), distDirectory) || ".",
  manifestPresent: existsSync(manifestPath) && statSync(manifestPath).isFile(),
  groups: {
    trainerWorker: sizesForFiles(trainerWorkers),
    rolloutWorker: sizesForFiles(rolloutWorkers),
    wasm: sizesForFiles(wasmFiles),
    clientJavaScript: sizesForFiles(javascriptFiles),
    allClientAssets: sizesForFiles(files),
  },
  assets: {
    trainerWorkers: trainerWorkers.map(asset),
    rolloutWorkers: rolloutWorkers.map(asset),
    wasm: wasmFiles.map(asset),
  },
};

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`);
console.log(`WASM_BUNDLE_REPORT ${JSON.stringify({
  output: outputPath,
  trainerWorkerBytes: artifact.groups.trainerWorker.rawBytes,
  rolloutWorkerBytes: artifact.groups.rolloutWorker.rawBytes,
  wasmBytes: artifact.groups.wasm.rawBytes,
  clientJavaScriptBytes: artifact.groups.clientJavaScript.rawBytes,
})}`);
