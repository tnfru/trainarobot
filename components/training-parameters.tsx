"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  NETWORK_DEPTH_MAX,
  NETWORK_DEPTH_MIN,
  NETWORK_WIDTH_MAX,
  NETWORK_WIDTH_MIN,
  NETWORK_WIDTH_STEP,
  getAlgorithmProfile,
  getNetworkPreset,
  networkParameterCounts,
  networkShapeForConfig,
  type AlgorithmId,
} from "../lib/algorithms";
import {
  createAlgorithmTrainingMemory,
  selectTrainingAlgorithm,
} from "../lib/config";
import { discreteActionsForDrive } from "../lib/discrete-actions";
import { observationSize } from "../lib/environment";
import { getRobotProfile, type RobotId } from "../lib/robots";
import {
  advancedTrainingSummary,
  algorithmLearningOverview,
  classifyTrainingConfigTransition,
  restoreAdvancedDefaults,
  trainingConfigImpactLabel,
  trainingParameterDefinitions,
  type TrainingParameterDefinition,
} from "../lib/training-parameters";
import type { TrainerStats, TrainingConfig, TrainingConfigValue, TrainingRuntimePhase } from "../lib/types";
import { keepLearnedSettings, settingGroups, settingLesson, type SettingLesson } from "../lib/course/lab-unlocks";
import { useCourseProgress } from "./course/use-course-progress";
import { LabSettingGroups, SettingLessonHint } from "./lab-setting-groups";

type Props = {
  config: TrainingConfig;
  appliedConfig: TrainingConfig;
  robotId: RobotId;
  phase: TrainingRuntimePhase;
  disabled: boolean;
  runtime: Pick<TrainerStats, "runtimeBackend" | "runtimeBackendFallback" | "rolloutWorkerCount" | "rolloutWorkerFallback" | "ppoUpdateDiagnostics">;
  onChange: (config: TrainingConfig) => void;
  onCancel: () => void;
};

type ParameterControlProps = {
  definition: TrainingParameterDefinition;
  value: TrainingConfigValue;
  disabled: boolean;
  /** The lesson that teaches a setting the learner has not met yet (soft lock). */
  lesson?: SettingLesson | null;
  onChange: (value: TrainingConfigValue) => void;
};

function parameterDisplayLabel(definition: Pick<TrainingParameterDefinition, "id" | "label">) {
  return definition.id === "ppoMinimumExplorationSigma" ? "MIN SIGMA" : definition.label;
}

function parameterAccessibleLabel(definition: Pick<TrainingParameterDefinition, "id" | "label">) {
  return definition.id === "ppoMinimumExplorationSigma" ? "Minimum exploration sigma" : definition.label;
}

function ParameterControl({ definition, value, disabled, lesson = null, onChange }: ParameterControlProps) {
  const helpId = useId();
  const displayLabel = parameterDisplayLabel(definition);
  const accessibleLabel = parameterAccessibleLabel(definition);
  const formattedValue = definition.format(value);

  return (
    <div className="parameter-control" data-parameter={definition.id}>
      <span className="parameter-heading">
        <strong>{displayLabel}</strong>
        <output>{formattedValue}</output>
      </span>
      {definition.kind === "range" ? (
        <input
          aria-label={accessibleLabel}
          aria-describedby={helpId}
          aria-valuetext={formattedValue}
          type="range"
          min={definition.minimum}
          max={definition.maximum}
          step={definition.step}
          value={Number(value)}
          disabled={disabled}
          onChange={(event) => onChange(Number(event.target.value))}
        />
      ) : (
        <div className="segmented-control" role="group" aria-label={accessibleLabel} aria-describedby={helpId}>
          {definition.options?.map((option) => (
            <button
              key={String(option.value)}
              type="button"
              className={value === option.value ? "active" : ""}
              disabled={disabled}
              aria-pressed={value === option.value}
              onClick={() => onChange(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
      <small id={helpId}>{definition.help}</small>
      <SettingLessonHint lesson={lesson} />
    </div>
  );
}

type TrainingHelpProps = {
  algorithmId: AlgorithmId;
  definitions: readonly TrainingParameterDefinition[];
};

function TrainingHelp({ algorithmId, definitions }: TrainingHelpProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const overview = algorithmLearningOverview(algorithmId);

  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const trapFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab") return;
    const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )];
    const first = focusable.at(0);
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return <>
    <button
      ref={triggerRef}
      className="training-help-trigger"
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => setOpen(true)}
    >
      <span aria-hidden="true">?</span>
      EXPLAIN TRAINING SETTINGS
    </button>
    {open && (
      <div className="training-help-backdrop" onMouseDown={(event) => event.target === event.currentTarget && close()}>
        <section
          className="training-help-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
          onKeyDown={trapFocus}
        >
          <header>
            <div>
              <span>RL FIELD GUIDE · {getAlgorithmProfile(algorithmId).label}</span>
              <h2 id={titleId}>What the settings change</h2>
              <p id={descriptionId}>Short explanations for the controls in this panel. The entries update for PPO or DQN and match the settings you can change here. Nothing changes while this guide is open.</p>
            </div>
            <button ref={closeRef} type="button" onClick={close} aria-label="Close training settings guide">×</button>
          </header>
          <div className="training-help-body">
            <section className="training-help-overview" aria-label={`${getAlgorithmProfile(algorithmId).label} training behavior`}>
              <h3>{overview.heading}</h3>
              <p>{overview.summary}</p>
              <dl>
                {overview.details.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              </dl>
            </section>
            <section aria-labelledby={`${titleId}-controls`}>
              <h3 id={`${titleId}-controls`}>Controls you can tune</h3>
              <div className="training-help-topics">
                {definitions.map(({ id, label, learning }) => (
                  <details key={id}>
                    <summary><strong>{parameterDisplayLabel({ id, label })}</strong><small>{learning.start}</small></summary>
                    <dl>
                      <div><dt>CHANGES</dt><dd>{learning.whatChanges}</dd></div>
                      {learning.higher && <div><dt>HIGHER</dt><dd>{learning.higher}</dd></div>}
                      {learning.lower && <div><dt>LOWER</dt><dd>{learning.lower}</dd></div>}
                      <div><dt>START</dt><dd>{learning.start}</dd></div>
                      <div><dt>WATCH</dt><dd>{learning.watchFor}</dd></div>
                    </dl>
                  </details>
                ))}
              </div>
            </section>
          </div>
          <footer><span>TIP: CHANGE ONE SETTING, THEN COMPARE A FULL RUN.</span><button type="button" onClick={close}>BACK TO SETTINGS</button></footer>
        </section>
      </div>
    )}
  </>;
}

function formatParameterCount(value: number) {
  return value.toLocaleString("en-US");
}

function formatMemory(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

type NetworkShapeControlProps = {
  config: TrainingConfig;
  disabled: boolean;
  observationWidth: number;
  actionSize: number;
  runtimeBackend: TrainerStats["runtimeBackend"];
  onChange: (config: TrainingConfig) => void;
};

function NetworkShapeControl({
  config,
  disabled,
  observationWidth,
  actionSize,
  runtimeBackend,
  onChange,
}: NetworkShapeControlProps) {
  const depthHelpId = useId();
  const widthHelpId = useId();
  const algorithm = getAlgorithmProfile(config.algorithmId);
  const shape = networkShapeForConfig(
    config.algorithmId,
    config.networkPreset,
    config.networkDepth,
    config.networkWidth,
  );
  const counts = networkParameterCounts(
    config.algorithmId,
    observationWidth,
    actionSize,
    shape.hiddenLayers,
  );
  const optimizerStateMultiplier = config.optimizerId === "adam" ? 2 : 1;
  const persistentValues = counts.totalModelParameterCount
    + counts.trainableParameterCount * optimizerStateMultiplier;
  const persistentBytes = persistentValues * (runtimeBackend === "webgpu" ? 4 : 8);
  const cpuWarning = config.computeBackend === "cpu" && counts.totalModelParameterCount >= 100_000;
  const largeWarning = counts.totalModelParameterCount >= 500_000;
  const resourceWarning = largeWarning
    ? "LARGE NETWORK · Expect slower updates and higher memory use. GPU compute is strongly recommended."
    : cpuWarning
      ? "CPU NETWORK · This shape may update slowly in JavaScript. AUTO or GPU is recommended."
      : null;

  const updateShape = (depth: number, width: number) => {
    const nextShape = networkShapeForConfig(config.algorithmId, "custom", depth, width);
    onChange({
      ...config,
      networkPreset: nextShape.presetId,
      networkDepth: nextShape.depth,
      networkWidth: nextShape.width,
    });
  };

  return (
    <div className="network-shape-control" data-parameter="networkPreset">
      <span className="parameter-heading">
        <strong>NETWORK SHAPE</strong>
        <output>{shape.depth} × {shape.width}</output>
      </span>
      <div className="network-preset-control" role="group" aria-label="Network shape presets">
        {algorithm.network.presets.map((preset) => {
          const presetShape = getNetworkPreset(config.algorithmId, preset.id);
          const isActive = shape.presetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              className={isActive ? "active" : ""}
              disabled={disabled}
              aria-pressed={isActive}
              onClick={() => updateShape(presetShape.hiddenLayers.length, presetShape.hiddenLayers[0])}
            >
              <strong>{preset.label}</strong>
              <small>{presetShape.hiddenLayers.length} × {presetShape.hiddenLayers[0]}</small>
            </button>
          );
        })}
      </div>
      <div className="network-shape-sliders">
        <label>
          <span><strong>HIDDEN LAYERS</strong><output>{shape.depth}</output></span>
          <input
            aria-describedby={depthHelpId}
            aria-valuetext={`${shape.depth} hidden layers`}
            type="range"
            min={NETWORK_DEPTH_MIN}
            max={NETWORK_DEPTH_MAX}
            step={1}
            value={shape.depth}
            disabled={disabled}
            onChange={(event) => updateShape(Number(event.target.value), shape.width)}
          />
          <small id={depthHelpId}>{NETWORK_DEPTH_MIN}–{NETWORK_DEPTH_MAX} dense layers</small>
        </label>
        <label>
          <span><strong>UNITS / LAYER</strong><output>{shape.width}</output></span>
          <input
            aria-describedby={widthHelpId}
            aria-valuetext={`${shape.width} units per layer`}
            type="range"
            min={NETWORK_WIDTH_MIN}
            max={NETWORK_WIDTH_MAX}
            step={NETWORK_WIDTH_STEP}
            value={shape.width}
            disabled={disabled}
            onChange={(event) => updateShape(shape.depth, Number(event.target.value))}
          />
          <small id={widthHelpId}>{NETWORK_WIDTH_MIN}–{NETWORK_WIDTH_MAX}, steps of {NETWORK_WIDTH_STEP}</small>
        </label>
      </div>
      <small>{algorithm.network.help} Any shape change starts a new policy.</small>
      <p className="network-size-note" aria-live="polite">
        <strong>{formatParameterCount(counts.trainableParameterCount)} TRAINABLE PARAMS</strong>
        <span>{shape.hiddenLayers.join(" × ")} hidden · {observationWidth} inputs · {actionSize} outputs</span>
        {counts.auxiliaryParameterCount > 0 && (
          <span>+ {formatParameterCount(counts.auxiliaryParameterCount)} params in the target copy</span>
        )}
        <span>≈ {formatMemory(persistentBytes)} persistent model + {config.optimizerId.toUpperCase()} state on the reported backend</span>
        {resourceWarning && <em className="network-resource-warning">{resourceWarning}</em>}
      </p>
    </div>
  );
}

export function TrainingParameters({ config, appliedConfig, robotId, phase, disabled, runtime, onChange, onCancel }: Props) {
  const algorithmMemory = useRef(createAlgorithmTrainingMemory(config));
  const definitions = useMemo(
    () => trainingParameterDefinitions(config.algorithmId, robotId),
    [config.algorithmId, robotId],
  );
  const transition = useMemo(
    () => classifyTrainingConfigTransition(appliedConfig, config),
    [appliedConfig, config],
  );
  const robotProfile = getRobotProfile(robotId);
  const observationWidth = observationSize(config.lidarRays, config.lidarFrameStack);
  const actionSize = config.algorithmId === "ppo"
    ? 2
    : discreteActionsForDrive(robotProfile.simulationSpec.drive.model).length;
  const [progress] = useCourseProgress();
  const groups = settingGroups(definitions, definitions.filter(({ group }) => group === "basic"), progress);
  const advanced = definitions.filter(({ group, id }) => group === "advanced" && !groups.learned.some((learned) => learned.id === id));
  const rolloutRuntimeLabel = runtime.rolloutWorkerCount > 0
    ? `${runtime.rolloutWorkerCount} CPU ${runtime.rolloutWorkerCount === 1 ? "WORKER" : "WORKERS"}`
    : "INLINE CPU PHYSICS";

  useEffect(() => {
    algorithmMemory.current[config.algorithmId].exploration = config.exploration;
  }, [config.algorithmId, config.exploration]);

  const setParameter = (definition: TrainingParameterDefinition, value: TrainingConfigValue) => {
    if (definition.id === "algorithmId") {
      const algorithmId = value as AlgorithmId;
      const remembered = algorithmMemory.current[algorithmId];
      const nextConfig = selectTrainingAlgorithm(
        config,
        algorithmId,
        robotId,
        remembered.exploration,
        config.networkPreset,
        config.networkDepth,
        config.networkWidth,
      );
      if (nextConfig !== config) onChange(nextConfig);
      return;
    }
    onChange({ ...config, [definition.id]: value } as TrainingConfig);
  };

  return (
    <div className="parameter-list" aria-label="Training parameters">
      <TrainingHelp algorithmId={config.algorithmId} definitions={definitions} />
      {disabled && <p className="parameter-reset-note">Pause training to edit settings.</p>}
      <LabSettingGroups
        groups={groups}
        render={(definition, lesson) => (
          <ParameterControl
            key={definition.id}
            definition={definition}
            value={config[definition.id]}
            disabled={disabled}
            lesson={lesson}
            onChange={(value) => setParameter(definition, value)}
          />
        )}
      />

      <details className="advanced-training">
        <summary>
          <span><strong>ADVANCED TRAINING</strong><small>{advancedTrainingSummary(config)}</small></span>
          <i aria-hidden="true">＋</i>
        </summary>
        <div className="advanced-training-body">
          <div className="advanced-intro">
            <span>{runtime.runtimeBackend === "webgpu" ? "HARDWARE GPU NETWORK" : "JS CPU NETWORK"} · {rolloutRuntimeLabel}</span>
            <small>{runtime.runtimeBackendFallback ?? runtime.rolloutWorkerFallback ?? "Physics runs in parallel rollout workers. Neural-network inference and updates use the reported backend."}</small>
          </div>
          {appliedConfig.algorithmId === "ppo" && (
            <>
              <div className="ppo-update-diagnostics">
                <span>PPO UPDATE DIAGNOSTICS</span>
                {runtime.ppoUpdateDiagnostics ? (
                  <>
                    <strong>
                      KL {runtime.ppoUpdateDiagnostics.approximateKl.toFixed(4)} · {Math.round(runtime.ppoUpdateDiagnostics.clipFraction * 100)}% CLIPPED · {runtime.ppoUpdateDiagnostics.executedEpochs}/{runtime.ppoUpdateDiagnostics.configuredEpochs} EPOCHS
                    </strong>
                    <strong>
                      MIN SIGMA {runtime.ppoUpdateDiagnostics.minimumExplorationSigma.toFixed(3)} · ENTROPY {runtime.ppoUpdateDiagnostics.policyEntropy.toFixed(3)} · VALUE LOSS {runtime.ppoUpdateDiagnostics.valueLoss.toFixed(3)}
                    </strong>
                    <small>{runtime.ppoUpdateDiagnostics.earlyStopped ? `TARGET-KL STOP · next rollout continues normally` : runtime.ppoUpdateDiagnostics.targetKl > 0 ? `Target ${runtime.ppoUpdateDiagnostics.targetKl.toFixed(3)} · stop threshold ${(runtime.ppoUpdateDiagnostics.targetKl * 1.5).toFixed(3)}` : "Target-KL limit is disabled."}</small>
                  </>
                ) : <small>Available after the first completed PPO update.</small>}
              </div>
              <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
                {runtime.ppoUpdateDiagnostics?.earlyStopped
                  ? `PPO target KL stopped the remaining epochs at KL ${runtime.ppoUpdateDiagnostics.approximateKl.toFixed(4)}. The next rollout continues normally.`
                  : ""}
              </span>
            </>
          )}
          {advanced.map((definition) => {
            if (definition.id === "networkDepth" || definition.id === "networkWidth") return null;
            if (definition.id === "networkPreset") {
              return (
                <div key={definition.id}>
                  <NetworkShapeControl
                    config={config}
                    disabled={disabled}
                    observationWidth={observationWidth}
                    actionSize={actionSize}
                    runtimeBackend={runtime.runtimeBackend}
                    onChange={onChange}
                  />
                </div>
              );
            }
            return (
              <div key={definition.id}>
                <ParameterControl
                  definition={definition}
                  value={config[definition.id]}
                  disabled={disabled}
                  lesson={settingLesson(definition.id)}
                  onChange={(value) => setParameter(definition, value)}
                />
              </div>
            );
          })}
          <button
            className="advanced-defaults"
            type="button"
            disabled={disabled}
            onClick={() => onChange(keepLearnedSettings(restoreAdvancedDefaults(config), config, progress))}
          >
            RESTORE ADVANCED DEFAULTS
          </button>
        </div>
      </details>

      <div className={transition.changes.length ? "staged-config active" : "staged-config"} role="status" aria-live="polite">
        <div>
          <strong>{transition.changes.length ? `${transition.changes.length} CHANGE${transition.changes.length === 1 ? "" : "S"} STAGED` : phase === "paused" ? "POLICY PAUSED" : "SETTINGS READY"}</strong>
          <small>{transition.changes.length ? trainingConfigImpactLabel(transition) : phase === "paused" ? "Policy and optimizer state are preserved." : "Changes apply when training starts."}</small>
        </div>
        {transition.changes.length > 0 && (
          <button type="button" onClick={onCancel} disabled={disabled}>CANCEL CHANGES</button>
        )}
      </div>
      {!disabled && <p className="parameter-reset-note">
        {transition.startsFreshPolicy ? "This configuration starts a new policy on resume." : "Resume applies all staged settings in one transaction."}
      </p>}
      <span className="sr-only">Current algorithm: {getAlgorithmProfile(config.algorithmId).label}</span>
    </div>
  );
}
