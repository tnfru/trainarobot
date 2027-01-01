// Checks on the source text of pages and styles: what a browser test would find late or not at all,
// such as a storage key the privacy page does not name.
import { readdirSync, readFileSync } from "node:fs";
import { ALGORITHM_IDS } from "../lib/algorithms.ts";
import { DEFAULT_ROBOT_ID } from "../lib/robots.ts";
import {
  resolveTheme,
  storedThemePreference,
  THEME_STORAGE_KEY,
  themeBootstrapScript,
} from "../lib/theme.ts";
import { algorithmLearningOverview, trainingParameterDefinitions } from "../lib/training-parameters.ts";
import { labPageSource } from "./lab-page-source.ts";

if (resolveTheme("system", true) !== "dark" || resolveTheme("system", false) !== "light" || resolveTheme("dark", false) !== "dark") {
  throw new Error("Theme resolution did not respect preference and system mode");
}
if (storedThemePreference("light") !== "light" || storedThemePreference("broken") !== "system" || storedThemePreference(null) !== "system") {
  throw new Error("Stored theme preference normalization failed");
}
if (!themeBootstrapScript().includes(THEME_STORAGE_KEY)) throw new Error("Theme bootstrap omitted its storage key");

const editorStyles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const arenaCanvasSource = readFileSync(new URL("../components/arena-canvas.tsx", import.meta.url), "utf8");
// Since #55 the floor, wall shade and wall rim are drawn in arena-style.ts.
const arenaStyleSource = readFileSync(new URL("../components/arena-style.ts", import.meta.url), "utf8");
const pageSource = labPageSource;
// Route files only compose; the trainer worker lives in the session hook so other routes can mount it (#26).
// The landing is evaluation only (#29): it never mounts a trainer session.
const landingRouteSource = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
const labRouteSource = readFileSync(new URL("../app/lab/page.tsx", import.meta.url), "utf8");
const labWorkspaceSource = readFileSync(new URL("../components/lab-workspace.tsx", import.meta.url), "utf8");
const landingSource = readFileSync(new URL("../components/landing/landing.tsx", import.meta.url), "utf8");
const trainerSessionSource = readFileSync(new URL("../components/use-trainer-session.ts", import.meta.url), "utf8");
for (const [path, source] of [["app/page.tsx", landingRouteSource], ["app/lab/page.tsx", labRouteSource]]) {
  if (source.split("\n").length >= 40 || /Worker\b|postMessage|useState|useEffect/.test(source)) {
    throw new Error(`${path} must only compose; logic belongs to components/ and lib/`);
  }
}
if (!labWorkspaceSource.includes("useTrainerSession()") || !trainerSessionSource.includes("new TrainerWorker()")) {
  throw new Error("The lab composes the trainer session; the trainer worker belongs to components/use-trainer-session.ts");
}
if (/useTrainerSession|useLessonTrainer|TrainerWorker|\?worker/.test(landingSource)) {
  throw new Error("The landing must not start a trainer: its robot is evaluation only");
}
const trainerWorkerSource = readFileSync(new URL("../workers/trainer.worker.ts", import.meta.url), "utf8");
const privacySource = readFileSync(new URL("../app/datenschutz/page.tsx", import.meta.url), "utf8");
if (pageSource.includes("profile.navigationCompatibility")
  || !pageSource.includes('className="robot-sensor-picker"')
  || !pageSource.includes("robotProfile.sensorRigs.map")) {
  throw new Error("Robot cards must stay selectable while sensor compatibility is handled by the explicit rig picker");
}
if (pageSource.includes("No cloud. No ROS. Your browser does the work.")
  || !pageSource.includes("Runs stay in your browser unless you share them. GitHub hosts this site and logs IP addresses.")) {
  throw new Error("Privacy copy must distinguish local training from website delivery");
}
if (!pageSource.includes('href="/" aria-label="Train a Robot home"')
  || !pageSource.includes('IMPRINT_URL = "https://lars.ai/en/imprint"') || !pageSource.includes('href="/datenschutz/"')
  || !privacySource.includes("GitHub, Inc.")
  || !privacySource.includes("GitHub states that it logs and stores the IP addresses of visitors")
  || !privacySource.includes("EU-US Data Privacy Framework")
  || !privacySource.includes('href="https://lars.ai/en/contact"')
  || !privacySource.includes('href="https://lars.ai/en/privacy"')
  || !privacySource.includes("You can object at any time")) {
  throw new Error("Every page must link the imprint and a privacy policy that names the host, the transfer, the contact form and the rights");
}
// Every browser-storage key the client ships must be named in the privacy policy (section 4 lists them one by one).
const clientStorageKeys = new Set(["app", "components", "lib"].flatMap((directory) => readdirSync(new URL(`../${directory}/`, import.meta.url), { recursive: true, encoding: "utf8" })
  .filter((path) => /\.(ts|tsx)$/.test(path))
  .flatMap((path) => [...readFileSync(new URL(`../${directory}/${path}`, import.meta.url), "utf8").matchAll(/"(train-a-robot[-:][\w:-]+)"/g)].map((match) => match[1]))));
for (const key of ["train-a-robot-theme", "train-a-robot:obstacle-layout", "train-a-robot:tutorial", "train-a-robot:course", "train-a-robot:best-runs"]) {
  if (!clientStorageKeys.has(key)) throw new Error(`Storage key scan missed ${key}`);
}
for (const key of clientStorageKeys) {
  if (!privacySource.includes(`<code>${key}</code>`)) throw new Error(`Privacy policy must name the browser storage key ${key}`);
}
if ([arenaCanvasSource, arenaStyleSource].some((source) => source.includes("context.ellipse(goalX"))) {
  throw new Error("Goal marker must not regain a directional drop shadow");
}
if ([arenaCanvasSource, arenaStyleSource].some((source) => source.includes("setLineDash([5, 5])")
  || source.includes("playfieldInsetMeters")
  || source.includes("fillRect(8, 8, width - 16, 9)")
  || source.includes("fillRect(8, height - 17, width - 16, 9)"))
  || !arenaStyleSource.includes("strokeRect(rim / 2, rim / 2, width - rim, height - rim)")) {
  throw new Error("Canvas must show the wall rim on the arena edge and no dashed playfield inset");
}
// Visible UI copy must remain readable at narrow widths. The canvas itself may
// draw compact labels, but DOM controls and explanatory copy use this floor.
const undersizedUiType = [...editorStyles.matchAll(/font(?:-size)?\s*:\s*([^;{}]+)/g)]
  .flatMap((match) => {
    const declaration = match[0];
    return [...match[1].matchAll(/(\d*\.?\d+)\s*(px|rem)\b/g)]
      .filter((size) => Number(size[1]) * (size[2] === "rem" ? 16 : 1) < 12)
      .map(() => declaration);
  });
if (!editorStyles.includes("--type-compact: 12px;")
  || !editorStyles.includes("--type-readable: 14px;")
  || undersizedUiType.length > 0) {
  throw new Error(`Visible UI typography fell below the 12px floor: ${undersizedUiType.join(", ")}`);
}
if (!pageSource.includes('stats.phase === "paused" ? "train-button paused" : "train-button"')
  || !editorStyles.includes('.train-button.paused { border: 1px solid var(--line-strong); background: var(--inverse-surface); color: var(--inverse-ink);')
  || !editorStyles.includes('.train-button.paused:hover:not(:disabled) { border-color: var(--inverse-ink);')
  || !editorStyles.includes('.train-button.paused .train-icon { border-color: var(--inverse-ink); color: var(--inverse-ink); }')
  || !editorStyles.includes('.train-button:disabled { cursor: wait; filter: grayscale(.7); opacity: .6;')
  || !editorStyles.includes('button:focus-visible, a:focus-visible, input:focus-visible { outline: 2px solid var(--focus);')) {
  throw new Error("Paused training control must keep its native button semantics and visible dark-theme text, icon, hover, and focus states");
}
if (editorStyles.includes(".arena.wide-arena")) {
  throw new Error("Arena size must not change the outer simulator stage");
}
if (!editorStyles.includes(".arena { min-height: 0; height: auto; aspect-ratio: 2 / 1; }")
  || !editorStyles.includes(".arena-preset-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));")) {
  throw new Error("Desktop arena stage and preset selector must support the fixed 2:1 physical floors");
}
if (!editorStyles.includes("appearance: none; -webkit-appearance: none;")
  || !editorStyles.includes(".editor-point { width: 68px; height: 68px; border: 0; border-radius: 50%; background: transparent;")
  || !editorStyles.includes(".editor-obstacle-wrapper { position: absolute; border: 1px dashed")
  || !editorStyles.includes(".resize-handle { position: absolute; z-index: 2; width: 28px; height: 28px;")
  || !editorStyles.includes(".editor-obstacle { z-index: 1; left: var(--obstacle-center-x); top: var(--obstacle-center-y); width: var(--obstacle-width); height: var(--obstacle-height); border: 0; background: transparent;")
  || !editorStyles.includes(".editor-obstacle { left: clamp(22px, var(--obstacle-center-x), calc(100% - 22px));")
  || !editorStyles.includes(".resize-handle.south-east.mobile-offset.mobile-east { left: calc(100% + 52px); }")
  || !editorStyles.includes(".level-editor-overlay.disabled { cursor: wait; pointer-events: none; }")) {
  throw new Error("Editor drag targets must not use native pressed chrome or tint the simulator floor");
}
const replayStyles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const trainingParametersSource = readFileSync(new URL("../components/training-parameters.tsx", import.meta.url), "utf8");
for (const algorithmId of ALGORITHM_IDS) {
  const definitions = trainingParameterDefinitions(algorithmId, DEFAULT_ROBOT_ID);
  if (definitions.some(({ learning }) => !learning.whatChanges || !learning.start || !learning.watchFor)) {
    throw new Error(`Training help is missing a usable explanation for ${algorithmId}`);
  }
  const overview = algorithmLearningOverview(algorithmId);
  if (!overview.heading || overview.details.length < 5) {
    throw new Error(`Training help is missing fixed ${algorithmId} behavior`);
  }
}
if (!trainingParametersSource.includes('aria-modal="true"')
  || !trainingParametersSource.includes("EXPLAIN TRAINING SETTINGS")
  || !trainingParametersSource.includes("Nothing changes while this guide is open.")) {
  throw new Error("Training help must remain an accessible, non-mutating modal guide");
}
if (trainingParametersSource.includes('className="ppo-update-diagnostics" role="status"')
  || !trainingParametersSource.includes('className="sr-only" role="status" aria-live="polite"')) {
  throw new Error("Continuously changing PPO metrics must stay outside the live region; only target-KL stops are announced");
}
if (!trainerWorkerSource.includes("slot.reward += result.reward")
  || !trainerWorkerSource.includes("reward: slot.reward")
  || !trainerWorkerSource.includes("reward: result.reward")
  || !trainerWorkerSource.includes("engine.resetRewardNormalization()")) {
  throw new Error("Learner reward normalization leaked into raw metrics or lost its reset boundary");
}
const trainingButtonDefinitionCount = [...pageSource.matchAll(/<button ref=\{buttonRef\} className=\{buttonClassName\}/g)].length;
const trainingToggleBindingCount = [...pageSource.matchAll(/onClick=\{toggleTraining\}/g)].length;
if (trainingButtonDefinitionCount !== 1
  || trainingToggleBindingCount !== 1
  || !pageSource.includes('id="training-controls" aria-label="Training controls"')
  || !pageSource.includes('const STACKED_WORKSPACE_QUERY = "(max-width: 900px)";')
  || !pageSource.includes('useSyncExternalStore(subscribe, stackedWorkspaceSnapshot, desktopWorkspaceSnapshot)')
  || !pageSource.includes('isStackedWorkspace && <div className="mobile-training-action-slot">{trainingAction}</div>')
  || !pageSource.includes('{!isStackedWorkspace && trainingAction}')
  || !editorStyles.includes('.primary-training-action { display: grid; gap: 9px;')
  || !editorStyles.includes('.mobile-training-action-slot .primary-training-action { padding: 0 0 14px; border-bottom: 1px solid var(--line); }')
  || !editorStyles.includes('.primary-training-feedback { display: grid; }')) {
  throw new Error("The single training action must move between the mobile stage and desktop panel without duplication");
}
for (const algorithmId of ALGORITHM_IDS) {
  const definitions = trainingParameterDefinitions(algorithmId, DEFAULT_ROBOT_ID);
  const definedIds = new Set(definitions.map(({ id }) => id));
  if (definedIds.size !== definitions.length
    // The basics render through the soft lock's groups (lib/course/lab-unlocks.ts, scripts/lab-unlocks-smoke.ts).
    || !trainingParametersSource.includes("<LabSettingGroups")
    || !trainingParametersSource.includes("{advanced.map((definition) => {")
    || !trainingParametersSource.includes('if (definition.id === "networkDepth" || definition.id === "networkWidth") return null;')
    || !trainingParametersSource.includes("<NetworkShapeControl")) {
    throw new Error(`Each ${algorithmId} guide entry must map to a real Tune control`);
  }
  for (const definition of definitions) {
    if (!definition.algorithms.includes(algorithmId) || !definition.effect) {
      throw new Error(`${algorithmId} parameter ${definition.id} lacks an algorithm/runtime contract`);
    }
  }
}
if (!replayStyles.includes("grid-template-columns: 8px minmax(0, 1fr) 124px")
  || !replayStyles.includes("block-size: 64px")
  || !replayStyles.includes(".skip-replay-button.is-unavailable { visibility: hidden; pointer-events: none; }")
  || !replayStyles.includes("grid-template-columns: 8px minmax(0, 1fr) 104px")) {
  throw new Error("Replay HUD must reserve a stable skip-control slot without expanding the arena layout");
}
if (!arenaStyleSource.includes("const obstacleWidth = obstacle.width * pixelsPerMeter;")
  || !arenaStyleSource.includes("const obstacleHeight = obstacle.height * pixelsPerMeter;")) {
  throw new Error("Canvas obstacle rendering no longer consumes physical metre geometry");
}

console.log("Site source passed");
