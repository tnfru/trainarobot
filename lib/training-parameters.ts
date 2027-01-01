import {
  ALGORITHM_PROFILE_LIST,
  NETWORK_DEPTH_MAX,
  NETWORK_DEPTH_MIN,
  NETWORK_WIDTH_MAX,
  NETWORK_WIDTH_MIN,
  NETWORK_WIDTH_STEP,
  getAlgorithmProfile,
  networkShapeForConfig,
  type AlgorithmId,
} from "./algorithms.ts";
import { getRobotProfile, type RobotId } from "./robots.ts";
import type {
  LearningRateScheduleId,
  OptimizerId,
  RolloutEnvironmentCount,
  TrainingBackendPreference,
  TrainingConfig,
  TrainingConfigEffect,
  TrainingConfigTransitionSummary,
  TrainingConfigValue,
} from "./types.ts";

export type TrainingParameterId = keyof TrainingConfig;
export type TrainingParameterGroup = "basic" | "advanced";

export type TrainingParameterOption = {
  value: TrainingConfigValue;
  label: string;
};

export type TrainingParameterLearning = {
  /** The mechanism this control changes in the running trainer. */
  whatChanges: string;
  /** Only present when a numeric direction is meaningful. */
  higher?: string;
  /** Only present when a numeric direction is meaningful. */
  lower?: string;
  /** A bounded suggestion, never a universal "best" value. */
  start: string;
  /** The failure mode worth remembering before experimentation. */
  watchFor: string;
};

export type TrainingParameterDefinition = {
  id: TrainingParameterId;
  group: TrainingParameterGroup;
  kind: "range" | "options";
  label: string;
  shortLabel: string;
  help: string;
  learning: TrainingParameterLearning;
  unit: string | null;
  defaultValue: TrainingConfigValue;
  minimum?: number;
  maximum?: number;
  step?: number;
  options?: readonly TrainingParameterOption[];
  algorithms: readonly AlgorithmId[];
  effect: TrainingConfigEffect;
  format(value: TrainingConfigValue): string;
};

export const ROLLOUT_ENVIRONMENT_OPTIONS = [1, 2, 4, 8] as const satisfies readonly RolloutEnvironmentCount[];
export const COMPUTE_BACKEND_OPTIONS = ["auto", "webgpu", "cpu"] as const satisfies readonly TrainingBackendPreference[];
export const OPTIMIZER_OPTIONS = ["adam", "rmsprop"] as const satisfies readonly OptimizerId[];
export const LEARNING_RATE_SCHEDULE_OPTIONS = ["constant", "linear-100k"] as const satisfies readonly LearningRateScheduleId[];

export const DEFAULT_ROLLOUT_ENVIRONMENTS: RolloutEnvironmentCount = 4;
export const DEFAULT_OPTIMIZER_ID: OptimizerId = "adam";
export const DEFAULT_MAX_GRADIENT_NORM = 0.7;
export const DEFAULT_LEARNING_RATE_SCHEDULE: LearningRateScheduleId = "constant";
export const DEFAULT_PPO_EPOCHS = 2;
export const LINEAR_SCHEDULE_SAMPLES = 100_000;
export const LINEAR_SCHEDULE_FINAL_FACTOR = 0.1;
export const DEFAULT_LEARNING_RATE_FLOOR_RATIO = LINEAR_SCHEDULE_FINAL_FACTOR;
export const DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA = 0;

const ALL_ALGORITHMS = ALGORITHM_PROFILE_LIST.map(({ id }) => id);

const PARAMETER_EFFECTS = {
  algorithmId: "fresh-policy",
  learningRate: "keep-policy",
  exploration: "keep-policy",
  explorationDecaySteps: "keep-policy",
  goalReward: "reset-experience",
  collisionPenalty: "reset-experience",
  rewardPreset: "reset-experience",
  lidarRays: "fresh-policy",
  lidarFrameStack: "fresh-policy",
  rolloutEnvironments: "reset-collectors",
  computeBackend: "fresh-policy",
  optimizerId: "reset-optimizer",
  maxGradientNorm: "keep-policy",
  learningRateSchedule: "keep-policy",
  learningRateFloorRatio: "keep-policy",
  normalizeRewardMagnitude: "reset-experience",
  discountFactor: "reset-experience",
  ppoGaeLambda: "reset-experience",
  ppoClipRange: "keep-policy",
  ppoTargetKl: "keep-policy",
  ppoEntropyCoefficient: "keep-policy",
  ppoMinimumExplorationSigma: "reset-collectors",
  ppoValueCoefficient: "keep-policy",
  ppoRolloutSteps: "reset-collectors",
  ppoEpochs: "keep-policy",
  ppoMinibatchSize: "keep-policy",
  dqnReplayCapacity: "fresh-policy",
  dqnWarmupTransitions: "keep-policy",
  dqnBatchSize: "keep-policy",
  dqnLearnEverySteps: "keep-policy",
  dqnTargetSyncUpdates: "keep-policy",
  networkPreset: "fresh-policy",
  networkDepth: "fresh-policy",
  networkWidth: "fresh-policy",
} as const satisfies Record<TrainingParameterId, TrainingConfigEffect>;

function parameterEffect(parameterId: TrainingParameterId, algorithmId: AlgorithmId): TrainingConfigEffect {
  if (parameterId === "exploration" && algorithmId === "ppo") return "fresh-policy";
  return PARAMETER_EFFECTS[parameterId];
}

function numeric(value: TrainingConfigValue) {
  return typeof value === "number" ? value : 0;
}

function advancedNumber(
  id: TrainingParameterId,
  label: string,
  help: string,
  learning: TrainingParameterLearning,
  defaultValue: number,
  minimum: number,
  maximum: number,
  step: number,
  algorithms: readonly AlgorithmId[],
  effect: TrainingConfigEffect,
): TrainingParameterDefinition {
  return {
    id,
    group: "advanced",
    kind: "range",
    label,
    shortLabel: label.replace(/ .*/, ""),
    help,
    learning,
    unit: null,
    defaultValue,
    minimum,
    maximum,
    step,
    algorithms,
    effect,
    format: (value) => numeric(value).toFixed(step < 0.01 ? 3 : step < 0.1 ? 2 : 0),
  };
}

export function trainingParameterDefinitions(algorithmId: AlgorithmId, robotId: RobotId): TrainingParameterDefinition[] {
  const algorithm = getAlgorithmProfile(algorithmId);
  const exploration = algorithm.exploration;
  const lidar = getRobotProfile(robotId).policyPreprocessing.lidar;
  const explorationMinimum = exploration.kind === "gaussian-noise"
    ? exploration.minimum
    : exploration.minimum;
  const explorationMaximum = exploration.kind === "gaussian-noise"
    ? exploration.maximum
    : exploration.maximum;
  const explorationDefault = exploration.kind === "gaussian-noise" ? exploration.defaultValue : exploration.start;

  return [
    {
      id: "algorithmId",
      group: "basic",
      kind: "options",
      label: "ALGORITHM",
      shortLabel: "Algorithm",
      help: `${algorithm.implementation}. Switching starts a new policy while keeping your experiment settings.`,
      learning: algorithmId === "ppo"
        ? {
            whatChanges: "PPO learns from the newest routes, then discards that rollout.",
            start: "Start with PPO for smooth forward, reverse, and turn commands.",
            watchFor: "Switching algorithm starts a new policy. It does not convert learned weights.",
          }
        : {
            whatChanges: "DQN learns values for a small set of discrete drive commands from replayed routes.",
            start: "Try DQN when you want to compare replay-based learning with PPO.",
            watchFor: "Switching algorithm starts a new policy. DQN cannot use PPO's continuous actions.",
          },
      unit: null,
      defaultValue: algorithmId,
      options: ALGORITHM_PROFILE_LIST.map(({ id, label }) => ({ value: id, label })),
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.algorithmId,
      format: (value) => getAlgorithmProfile(value).label,
    },
    {
      id: "learningRate",
      group: "basic",
      kind: "range",
      label: "LEARNING RATE",
      shortLabel: "LR",
      help: algorithm.learningRate.help,
      learning: {
        whatChanges: "The size of each network update.",
        higher: "Learns faster, but can overshoot and make rewards unstable.",
        lower: "Makes steadier, slower progress and can appear stuck.",
        start: `Keep ${algorithm.learningRate.defaultValue.toFixed(5)} until the reward curve is consistently unstable or flat.`,
        watchFor: "Change one setting at a time. A noisy curve alone is not proof that the rate is wrong.",
      },
      unit: null,
      defaultValue: algorithm.learningRate.defaultValue,
      minimum: algorithm.learningRate.minimum,
      maximum: algorithm.learningRate.maximum,
      step: algorithm.learningRate.step,
      algorithms: [algorithmId],
      effect: PARAMETER_EFFECTS.learningRate,
      format: (value) => numeric(value).toFixed(5),
    },
    {
      id: "exploration",
      group: "basic",
      kind: "range",
      label: exploration.kind === "gaussian-noise" ? "EXPLORATION σ" : "INITIAL EPSILON",
      shortLabel: exploration.kind === "gaussian-noise" ? "Explore σ" : "Epsilon",
      help: exploration.help,
      learning: exploration.kind === "gaussian-noise"
        ? {
            whatChanges: "PPO's initial spread around its chosen continuous wheel commands.",
            higher: "Tries wider turns and speeds, so early routes vary more.",
            lower: "Repeats tighter, safer-looking routes, but may miss useful alternatives.",
            start: `Start at σ ${exploration.defaultValue.toFixed(2)} for an unfamiliar arena.`,
            watchFor: "Sigma is trainable PPO policy state here. Changing it starts a fresh PPO policy.",
          }
        : {
            whatChanges: "DQN's initial chance of taking a random discrete command. It decays to 0.05 over the configured decay duration.",
            higher: "Explores more at the beginning and delays greedy behavior.",
            lower: "Uses current Q-value guesses sooner and risks locking into a bad early habit.",
            start: "Start at 1.00 for a new arena. Lower it only when comparing a deliberate experiment.",
            watchFor: "This changes the remaining epsilon schedule. It does not reset DQN replay.",
          },
      unit: null,
      defaultValue: explorationDefault,
      minimum: explorationMinimum,
      maximum: explorationMaximum,
      step: exploration.step,
      algorithms: [algorithmId],
      effect: parameterEffect("exploration", algorithmId),
      format: (value) => exploration.kind === "gaussian-noise"
        ? numeric(value).toFixed(2)
        : `${numeric(value).toFixed(2)} → ${exploration.end.toFixed(2)}`,
    },
    ...(exploration.kind === "epsilon-schedule" ? [{
      id: "explorationDecaySteps" as const,
      group: "basic" as const,
      kind: "range" as const,
      label: "EPSILON DECAY",
      shortLabel: "Decay",
      help: "How many DQN environment steps epsilon takes to fall from its initial value toward 0.05. PPO does not use epsilon decay.",
      learning: {
        whatChanges: "The duration of DQN's random-action phase.",
        higher: "Keeps trying random commands for longer, which can help in unfamiliar layouts but delays exploitation.",
        lower: "Uses current Q-value estimates sooner, which is faster but can lock in an early mistake.",
        start: "Keep 60k steps for the default schedule. Raise it when exploration ends before the agent reaches new parts of a level.",
        watchFor: "This changes future epsilon values. It keeps DQN replay and does not apply to PPO.",
      },
      unit: "steps",
      defaultValue: exploration.decaySteps,
      minimum: 10_000,
      maximum: 300_000,
      step: 10_000,
      algorithms: ["dqn"] as const,
      effect: "keep-policy" as const,
      format: (value: TrainingConfigValue) => `${Math.round(numeric(value) / 1_000)}k steps`,
    }] satisfies TrainingParameterDefinition[] : []),
    {
      id: "goalReward",
      group: "basic",
      kind: "range",
      label: "GOAL REWARD",
      shortLabel: "Goal",
      help: "Bonus for reaching the target. Changing rewards clears collected experience, not the policy.",
      learning: {
        whatChanges: "How much the final target matters relative to every other reward term.",
        higher: "Makes successful arrival more important than route quality.",
        lower: "Makes progress and collision terms relatively more important.",
        start: "Keep the default while learning a level. Change it only with the collision penalty as a pair.",
        watchFor: "Reward values are raw. Changing them clears old experience because its meaning no longer matches.",
      },
      unit: "reward",
      defaultValue: 18,
      minimum: 4,
      maximum: 40,
      step: 1,
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.goalReward,
      format: (value) => `+${numeric(value)}`,
    },
    {
      id: "collisionPenalty",
      group: "basic",
      kind: "range",
      label: "COLLISION PENALTY",
      shortLabel: "Collision",
      help: "Cost of touching a wall or obstacle. Changing rewards clears collected experience, not the policy.",
      learning: {
        whatChanges: "How costly a collision is relative to reaching the goal and making progress.",
        higher: "Makes risky shortcuts less attractive and can produce overly cautious routes.",
        lower: "Allows more risk and can make repeated crashes look acceptable.",
        start: "Keep it below the goal reward unless the task is explicitly safety-first.",
        watchFor: "A high mean reward can still happen without success. Inspect the ending reason as well.",
      },
      unit: "reward",
      defaultValue: 12,
      minimum: 2,
      maximum: 30,
      step: 1,
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.collisionPenalty,
      format: (value) => `−${numeric(value)}`,
    },
    {
      id: "rewardPreset",
      group: "basic",
      kind: "options",
      label: "REWARD MODE",
      shortLabel: "Reward",
      help: "Dense rewards progress. Sparse rewards only episode endings.",
      learning: {
        whatChanges: "Whether the agent receives progress feedback during a route or only at its end.",
        start: "Use dense rewards to learn navigation. Use sparse rewards to test whether the goal signal alone is enough.",
        watchFor: "PPO standardizes advantages, not raw rewards or returns. DQN trains on raw reward targets.",
      },
      unit: null,
      defaultValue: "product",
      // Lesson 4's near-pay preset is a reward hack on purpose; the lab does not offer it.
      options: [{ value: "product", label: "DENSE" }, { value: "sparse", label: "SPARSE" }],
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.rewardPreset,
      format: (value) => value === "sparse" ? "SPARSE" : value === "near-pay" ? "NEAR" : "DENSE",
    },
    {
      id: "lidarRays",
      group: "basic",
      kind: "options",
      label: "LIDAR RAYS",
      shortLabel: "Lidar",
      help: "More detail costs simulation time. A new ray count changes the observation shape and starts a new policy.",
      learning: {
        whatChanges: "How many distance measurements the policy receives around the robot.",
        higher: "Sees finer obstacle detail, but makes every simulation step and network input larger.",
        lower: "Runs faster and generalizes a coarser view, but can miss narrow geometry.",
        start: `Start with ${lidar.defaultRayCount} rays. Increase only when geometry is the limiting factor.`,
        watchFor: "Changing ray count changes the observation shape and starts a new policy.",
      },
      unit: "rays",
      defaultValue: lidar.defaultRayCount,
      options: lidar.rayOptions.map((value) => ({ value, label: String(value) })),
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.lidarRays,
      format: (value) => String(value),
    },
    {
      id: "lidarFrameStack",
      group: "basic",
      kind: "range",
      label: "LIDAR FRAMES",
      shortLabel: "Frames",
      help: "Stacks the newest LiDAR scan with up to three earlier scans. Goal and motion state are still included once. More frames show motion, but enlarge the network input.",
      learning: {
        whatChanges: "How many consecutive LiDAR scans the policy sees, newest first.",
        higher: "Can reveal obstacle movement and recent motion, but increases model size and samples needed.",
        lower: "Keeps the original single-scan policy input and the smallest network.",
        start: "Start at 1. Try 2 only when a single scan cannot distinguish approaching from receding obstacles.",
        watchFor: "Changing frame count changes the observation schema and starts a new policy.",
      },
      unit: "frames",
      defaultValue: 1,
      minimum: 1,
      maximum: 4,
      step: 1,
      algorithms: ALL_ALGORITHMS,
      effect: "fresh-policy",
      format: (value) => `${numeric(value)} ${numeric(value) === 1 ? "frame" : "frames"}`,
    },
    {
      id: "rolloutEnvironments",
      group: "advanced",
      kind: "options",
      label: "ROLLOUT WORKERS",
      shortLabel: "Workers",
      help: "Each worker runs one independent physics environment on the CPU. Changing the count restarts unfinished episodes; PPO drops its partial rollout and DQN keeps replay.",
      learning: {
        whatChanges: "How many independent CPU physics environments collect experience for one shared learner.",
        higher: "Shows the learner more varied starts at once, but can add CPU overhead instead of raw speed.",
        lower: "Makes runs easier to follow and reduces CPU pressure, with less route diversity per update.",
        start: `Start with ${DEFAULT_ROLLOUT_ENVIRONMENTS}. Measure steps per second before increasing it.`,
        watchFor: "This restarts unfinished episodes. PPO drops its partial rollout; DQN keeps replay.",
      },
      unit: "workers",
      defaultValue: DEFAULT_ROLLOUT_ENVIRONMENTS,
      options: ROLLOUT_ENVIRONMENT_OPTIONS.map((value) => ({ value, label: String(value) })),
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.rolloutEnvironments,
      format: (value) => `${value} WORKER${value === 1 ? "" : "S"}`,
    },
    {
      id: "computeBackend",
      group: "advanced",
      kind: "options",
      label: "NETWORK COMPUTE",
      shortLabel: "Compute",
      help: "Auto benchmarks JavaScript CPU against a verified hardware WebGPU training step and keeps the faster backend. Physics remains on CPU rollout workers.",
      learning: {
        whatChanges: "Where network inference and updates run. Physics and LiDAR stay on CPU workers.",
        start: "Use Auto first. Choose GPU only after the runtime confirms verified hardware WebGPU.",
        watchFor: "A browser can expose WebGPU without using hardware acceleration. The app falls back when verification fails.",
      },
      unit: null,
      defaultValue: "auto",
      options: [
        { value: "auto", label: "AUTO · BENCHMARK" },
        { value: "webgpu", label: "GPU · HARDWARE" },
        { value: "cpu", label: "CPU · JAVASCRIPT" },
      ],
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.computeBackend,
      format: (value) => String(value).toUpperCase(),
    },
    {
      id: "networkPreset",
      group: "advanced",
      kind: "options",
      label: "NETWORK SIZE",
      shortLabel: "Network",
      help: `${algorithm.network.help} A topology change starts a new policy.`,
      learning: {
        whatChanges: "The hidden-layer shape used to turn observations into actions or Q-values.",
        higher: "A larger preset gives more capacity and costs more memory and update time.",
        lower: "A smaller preset trains faster and may underfit complex arenas.",
        start: `Start with ${algorithm.network.defaultPreset} for ${algorithm.label}.`,
        watchFor: "Changing topology changes tensor shapes and starts a new policy.",
      },
      unit: null,
      defaultValue: algorithm.network.defaultPreset,
      options: algorithm.network.presets.map(({ id, label, hiddenLayers }) => ({
        value: id,
        label: `${label} · ${hiddenLayers.join("×")}`,
      })),
      algorithms: [algorithmId],
      effect: PARAMETER_EFFECTS.networkPreset,
      format: (value) => String(value).toUpperCase(),
    },
    {
      id: "networkDepth",
      group: "advanced",
      kind: "range",
      label: "HIDDEN LAYERS",
      shortLabel: "Depth",
      help: "More layers can learn more complex features, but make every policy update heavier. A topology change starts a new policy.",
      learning: {
        whatChanges: "How many dense transformations the network applies before its output.",
        higher: "Can represent more layered patterns, with slower updates and harder tuning.",
        lower: "Keeps the model simpler and faster, with less representational depth.",
        start: "Use the preset depth before making a custom shape.",
        watchFor: "Depth and width together define the topology. Either change starts a new policy.",
      },
      unit: "layers",
      defaultValue: networkShapeForConfig(algorithmId, algorithm.network.defaultPreset).depth,
      minimum: NETWORK_DEPTH_MIN,
      maximum: NETWORK_DEPTH_MAX,
      step: 1,
      algorithms: [algorithmId],
      effect: PARAMETER_EFFECTS.networkDepth,
      format: (value) => `${numeric(value)} LAYER${numeric(value) === 1 ? "" : "S"}`,
    },
    {
      id: "networkWidth",
      group: "advanced",
      kind: "range",
      label: "UNITS PER LAYER",
      shortLabel: "Width",
      help: "Wider layers increase capacity and parameter count quickly. Width is validated in multiples of 16.",
      learning: {
        whatChanges: "How many units each hidden layer has.",
        higher: "Adds capacity quickly and can increase memory and update time sharply.",
        lower: "Uses fewer parameters and may miss distinctions in harder layouts.",
        start: "Use the preset width before making a custom shape.",
        watchFor: "A wide model does not fix a poor reward signal or insufficient exploration.",
      },
      unit: "units",
      defaultValue: networkShapeForConfig(algorithmId, algorithm.network.defaultPreset).width,
      minimum: NETWORK_WIDTH_MIN,
      maximum: NETWORK_WIDTH_MAX,
      step: NETWORK_WIDTH_STEP,
      algorithms: [algorithmId],
      effect: PARAMETER_EFFECTS.networkWidth,
      format: (value) => `${numeric(value)} UNITS`,
    },
    {
      id: "optimizerId",
      group: "advanced",
      kind: "options",
      label: "OPTIMIZER",
      shortLabel: "Optimizer",
      help: "Switching keeps policy weights but resets optimizer moments.",
      learning: {
        whatChanges: "How accumulated gradients turn into parameter updates.",
        start: "Start with Adam. Try RMSprop only as a controlled comparison.",
        watchFor: "Switching keeps weights but resets optimizer moments, so the next updates are not directly comparable.",
      },
      unit: null,
      defaultValue: DEFAULT_OPTIMIZER_ID,
      options: [{ value: "adam", label: "ADAM" }, { value: "rmsprop", label: "RMSPROP" }],
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.optimizerId,
      format: (value) => String(value).toUpperCase(),
    },
    {
      id: "maxGradientNorm",
      group: "advanced",
      kind: "range",
      label: "MAX GRAD NORM",
      shortLabel: "Grad",
      help: "Clips large updates. Applies on resume while keeping optimizer state.",
      learning: {
        whatChanges: "The maximum norm of the already minibatch-averaged gradient before the optimizer applies it.",
        higher: "Allows larger corrective updates and gives less protection from spikes.",
        lower: "Limits spikes more strongly and can make learning too cautious.",
        start: `Keep ${DEFAULT_MAX_GRADIENT_NORM.toFixed(1)} unless updates become clearly unstable.`,
        watchFor: "This clips gradients. It does not normalize rewards, returns, or the learning curve.",
      },
      unit: "norm",
      defaultValue: DEFAULT_MAX_GRADIENT_NORM,
      minimum: 0.1,
      maximum: 2,
      step: 0.1,
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.maxGradientNorm,
      format: (value) => numeric(value).toFixed(1),
    },
    {
      id: "learningRateSchedule",
      group: "advanced",
      kind: "options",
      label: "LEARNING-RATE DECAY",
      shortLabel: "Decay",
      help: "Linear reaches the configured decay floor after 100,000 total samples.",
      learning: {
        whatChanges: "Whether the learning rate stays fixed or falls linearly with total samples.",
        start: "Use constant for short comparisons. Try linear decay for a long run that has already found workable routes.",
        watchFor: "Linear ends at the selected floor after 100,000 total samples. It does not reset the optimizer.",
      },
      unit: null,
      defaultValue: DEFAULT_LEARNING_RATE_SCHEDULE,
      options: [{ value: "constant", label: "CONSTANT" }, { value: "linear-100k", label: "LINEAR · 100K" }],
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.learningRateSchedule,
      format: (value) => value === "linear-100k" ? "LINEAR 100K" : "CONSTANT",
    },
    {
      ...advancedNumber(
        "learningRateFloorRatio",
        "LR DECAY FLOOR",
        "Linear decay stops at this share of the selected learning rate after 100,000 total samples.",
        {
          whatChanges: "The final learning-rate multiplier for the linear schedule.",
          higher: "Keeps larger updates late in training.",
          lower: "Makes late updates smaller.",
          start: `Keep ${Math.round(DEFAULT_LEARNING_RATE_FLOOR_RATIO * 100)}% to preserve the established linear schedule.`,
          watchFor: "This setting has no effect while decay is constant.",
        },
        DEFAULT_LEARNING_RATE_FLOOR_RATIO,
        0.05,
        0.5,
        0.05,
        ALL_ALGORITHMS,
        PARAMETER_EFFECTS.learningRateFloorRatio,
      ),
      format: (value: TrainingConfigValue) => `${Math.round(numeric(value) * 100)}%`,
    },
    {
      id: "normalizeRewardMagnitude",
      group: "advanced",
      kind: "options",
      label: "NORMALIZE REWARD MAGNITUDE",
      shortLabel: "Reward scale",
      help: "Scales learner rewards by running discounted-return variance. Applying a toggle discards PPO's partial rollout or DQN replay. Charts, metrics, and replays stay raw.",
      learning: {
        whatChanges: "The reward magnitude used inside PPO advantages or DQN targets.",
        start: "Leave it off for raw, directly comparable learner targets. Turn it on when reward magnitudes destabilize updates.",
        watchFor: "Applying either toggle discards collected experience, but keeps policy weights. Visible rewards stay raw.",
      },
      unit: null,
      defaultValue: false,
      options: [{ value: false, label: "OFF" }, { value: true, label: "ON" }],
      algorithms: ALL_ALGORITHMS,
      effect: PARAMETER_EFFECTS.normalizeRewardMagnitude,
      format: (value) => value === true ? "ON" : "OFF",
    },
    advancedNumber(
      "discountFactor", "DISCOUNT FACTOR γ",
      "How much future reward contributes to PPO advantages or DQN TD targets. Changing it clears collected experience.",
      { whatChanges: "The weight of later reward.", higher: "Looks farther ahead.", lower: "Prioritizes immediate reward.", start: "Keep 0.99 for navigation.", watchFor: "Old experience is cleared because its return targets changed." },
      0.99, 0.8, 0.999, 0.001, ALL_ALGORITHMS, PARAMETER_EFFECTS.discountFactor,
    ),
    ...(algorithmId === "ppo" ? [
      advancedNumber("ppoGaeLambda", "GAE LAMBDA", "Balances one-step and long-horizon PPO advantage estimates. Changing it clears the partial rollout.", { whatChanges: "PPO advantage trace length.", higher: "Uses longer, less biased traces.", lower: "Uses shorter, noisier estimates.", start: "Keep 0.95 initially.", watchFor: "The partial PPO rollout is discarded." }, 0.95, 0.8, 1, 0.01, ["ppo"], PARAMETER_EFFECTS.ppoGaeLambda),
      advancedNumber("ppoClipRange", "PPO CLIP RANGE", "Limits how far an update can move from the policy that collected a rollout.", { whatChanges: "PPO policy-update constraint.", higher: "Allows larger policy changes.", lower: "Makes updates more conservative.", start: "Keep 0.20 initially.", watchFor: "Too wide can destabilize updates." }, 0.2, 0.05, 0.4, 0.01, ["ppo"], PARAMETER_EFFECTS.ppoClipRange),
      {
        ...advancedNumber("ppoTargetKl", "PPO TARGET KL", "Stops the remaining epochs of one PPO update when the policy moved too far. Set zero to disable it.", { whatChanges: "A safety limit on policy movement within each rollout update.", higher: "Allows more policy movement before stopping later epochs.", lower: "Stops aggressive updates sooner.", start: "Start at 0.010. Set zero for a controlled no-limit comparison.", watchFor: "This does not stop training. It only skips the remaining epochs of the current rollout." }, 0.01, 0, 0.05, 0.005, ["ppo"], PARAMETER_EFFECTS.ppoTargetKl),
        format: (value: TrainingConfigValue) => numeric(value) === 0 ? "OFF" : numeric(value).toFixed(3),
      },
      advancedNumber("ppoEntropyCoefficient", "PPO ENTROPY", "Adds a bonus that delays collapse to a single action pattern.", { whatChanges: "PPO exploration pressure during updates.", higher: "Keeps action choices broader.", lower: "Lets the policy become decisive sooner.", start: "Keep 0.002 initially.", watchFor: "Too much can prevent convergence." }, 0.002, 0, 0.02, 0.001, ["ppo"], PARAMETER_EFFECTS.ppoEntropyCoefficient),
      {
        ...advancedNumber(
          "ppoMinimumExplorationSigma",
          "MINIMUM PPO SIGMA",
          "Optionally prevents learned Gaussian action noise from falling below a selected sigma. Applying it restarts collectors and drops the partial PPO rollout.",
          {
            whatChanges: "The lower bound for learned PPO action noise.",
            higher: "Preserves more late-training exploration.",
            lower: "Allows a narrower final policy.",
            start: "Leave it off unless a controlled run shows sigma collapse.",
            watchFor: "A high floor can stop a converged policy from becoming precise.",
          },
          DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
          0,
          0.5,
          0.05,
          ["ppo"],
          PARAMETER_EFFECTS.ppoMinimumExplorationSigma,
        ),
        format: (value: TrainingConfigValue) => numeric(value) === 0 ? "OFF" : numeric(value).toFixed(2),
      },
      advancedNumber("ppoValueCoefficient", "PPO VALUE COEFFICIENT", "Scales critic updates relative to actor updates.", { whatChanges: "Relative critic learning strength.", higher: "Makes value fitting more influential.", lower: "Emphasizes the actor more.", start: "Keep the default initially.", watchFor: "An imbalanced critic can make advantages noisy." }, 7 / 3, 0.25, 4, 0.25, ["ppo"], PARAMETER_EFFECTS.ppoValueCoefficient),
      advancedNumber("ppoRolloutSteps", "PPO ROLLOUT STEPS", "Fresh transitions collected before a PPO update. Changing it discards an unfinished rollout.", { whatChanges: "Experience collected per PPO update.", higher: "Makes each update use more routes.", lower: "Updates more often from less experience.", start: "Start at 512.", watchFor: "The partial rollout is discarded." }, 512, 256, 1024, 256, ["ppo"], PARAMETER_EFFECTS.ppoRolloutSteps),
      advancedNumber("ppoEpochs", "PPO UPDATE EPOCHS", "How many passes PPO makes over one rollout.", { whatChanges: "Reuse of each PPO rollout.", higher: "Extracts more updates from each rollout.", lower: "Reduces overfitting to a rollout.", start: "Start at two.", watchFor: "Many epochs can overfit stale routes." }, DEFAULT_PPO_EPOCHS, 1, 8, 1, ["ppo"], PARAMETER_EFFECTS.ppoEpochs),
      advancedNumber("ppoMinibatchSize", "PPO MINIBATCH SIZE", "Transitions used in each PPO gradient update.", { whatChanges: "Gradient batch size.", higher: "Makes gradients steadier and heavier.", lower: "Makes updates noisier and more frequent.", start: "Start at 64.", watchFor: "The value should divide the rollout where practical." }, 64, 32, 128, 32, ["ppo"], PARAMETER_EFFECTS.ppoMinibatchSize),
    ] : [
      advancedNumber("dqnReplayCapacity", "DQN REPLAY CAPACITY", "Maximum remembered transitions. Changing capacity starts a new DQN policy because the buffer shape changes.", { whatChanges: "How much DQN history is retained.", higher: "Keeps more varied older routes.", lower: "Adapts faster with less memory.", start: "Start at 12,000.", watchFor: "Changing capacity starts a new DQN policy." }, 12000, 4000, 24000, 4000, ["dqn"], PARAMETER_EFFECTS.dqnReplayCapacity),
      advancedNumber("dqnWarmupTransitions", "DQN WARMUP", "Transitions gathered before DQN begins updates.", { whatChanges: "How much experience exists before learning starts.", higher: "Delays updates for a broader initial buffer.", lower: "Starts updates earlier.", start: "Start at 1,000.", watchFor: "It affects future updates without clearing replay." }, 1000, 500, 2000, 500, ["dqn"], PARAMETER_EFFECTS.dqnWarmupTransitions),
      advancedNumber("dqnBatchSize", "DQN BATCH SIZE", "Replay transitions sampled for each DQN update.", { whatChanges: "Gradient batch size.", higher: "Makes updates steadier and heavier.", lower: "Makes updates noisier and lighter.", start: "Start at 64.", watchFor: "The buffer must contain enough transitions." }, 64, 32, 128, 32, ["dqn"], PARAMETER_EFFECTS.dqnBatchSize),
      advancedNumber("dqnLearnEverySteps", "DQN LEARN EVERY", "Environment steps between DQN updates after warmup.", { whatChanges: "DQN update frequency.", higher: "Uses less compute per environment step.", lower: "Updates more often.", start: "Start at every eight steps.", watchFor: "Frequent updates can overfit correlated routes." }, 8, 1, 16, 1, ["dqn"], PARAMETER_EFFECTS.dqnLearnEverySteps),
      advancedNumber("dqnTargetSyncUpdates", "DQN TARGET SYNC", "Online-network updates between target-network copies.", { whatChanges: "How quickly DQN targets follow the online network.", higher: "Keeps targets stable longer.", lower: "Tracks the online network sooner.", start: "Start at 500 updates.", watchFor: "Very frequent copies can make targets less stable." }, 500, 100, 1000, 100, ["dqn"], PARAMETER_EFFECTS.dqnTargetSyncUpdates),
    ]),
  ];
}

export function trainingParameterDefinition(
  parameterId: TrainingParameterId,
  algorithmId: AlgorithmId,
  robotId: RobotId,
) {
  const definition = trainingParameterDefinitions(algorithmId, robotId).find(({ id }) => id === parameterId);
  if (!definition) throw new Error(`Unknown training parameter: ${parameterId}`);
  return definition;
}

export type AlgorithmLearningOverview = {
  heading: string;
  summary: string;
  details: readonly { label: string; value: string }[];
};

/**
 * The guide describes the algorithm; its listed tuning values are exposed in
 * the Advanced Training controls for the currently selected algorithm.
 */
export function algorithmLearningOverview(algorithmId: AlgorithmId): AlgorithmLearningOverview {
  if (algorithmId === "ppo") {
    return {
      heading: "PPO: learn from the newest routes",
      summary: "On-policy PPO collects a fresh rollout, improves actor and critic, then discards that rollout. Its update settings are adjustable below.",
      details: [
        { label: "GAMMA", value: "Discount Factor controls how much future reward still matters." },
        { label: "GAE LAMBDA", value: "Balances noisy one-step estimates against longer return traces." },
        { label: "PPO CLIP", value: "Limits how far a policy update can move from the collected policy." },
        { label: "TARGET KL", value: "Stops only the remaining epochs when one update moves the policy too far." },
        { label: "ENTROPY", value: "Keeps action choices from collapsing too early." },
        { label: "UPDATE", value: "Rollout size, epochs, minibatch size, and critic strength are adjustable." },
        { label: "REWARDS", value: "Optional learner-only magnitude scaling runs before GAE. Visible rewards stay raw." },
      ],
    };
  }
  return {
    heading: "DQN: learn from remembered routes",
    summary: "Off-policy Double DQN keeps a replay buffer and learns Q-values from older and newer routes together. Its replay and update settings are adjustable below.",
    details: [
      { label: "GAMMA", value: "Discount Factor controls future reward in each TD target." },
      { label: "REPLAY", value: "Capacity, warmup, and update cadence are adjustable." },
      { label: "BATCH", value: "Replay batch size is adjustable." },
      { label: "TARGET", value: "Target-network copy cadence is adjustable." },
      { label: "EPSILON", value: "Falls from the chosen start to 0.05 over the configured decay duration." },
      { label: "REWARDS", value: "Replay keeps raw rewards. Optional magnitude scaling applies when DQN builds targets." },
    ],
  };
}

export function classifyTrainingConfigTransition(
  previous: TrainingConfig,
  next: TrainingConfig,
): TrainingConfigTransitionSummary {
  const changes = (Object.keys(PARAMETER_EFFECTS) as TrainingParameterId[])
    .filter((parameterId) => previous[parameterId] !== next[parameterId])
    .map((parameterId) => ({
      parameterId,
      previousValue: previous[parameterId],
      nextValue: next[parameterId],
      effect: parameterEffect(parameterId, previous.algorithmId),
    }));
  const startsFreshPolicy = changes.some(({ effect }) => effect === "fresh-policy");
  return {
    changes,
    keepsPolicy: !startsFreshPolicy,
    resetsOptimizer: !startsFreshPolicy && changes.some(({ effect }) => effect === "reset-optimizer"),
    resetsCollectors: !startsFreshPolicy && changes.some(({ effect }) => effect === "reset-collectors" || effect === "reset-experience"),
    resetsExperience: !startsFreshPolicy && changes.some(({ effect }) => effect === "reset-experience"),
    startsFreshPolicy,
  };
}

export function advancedTrainingSummary(config: TrainingConfig) {
  const schedule = config.learningRateSchedule === "linear-100k"
    ? `LINEAR TO ${Math.round(config.learningRateFloorRatio * 100)}%`
    : "CONSTANT LR";
  return `${config.rolloutEnvironments} WORKERS · ${config.computeBackend.toUpperCase()} · ${config.networkDepth}×${config.networkWidth} · ${config.optimizerId.toUpperCase()} · CLIP ${config.maxGradientNorm.toFixed(1)} · ${schedule}`;
}

export function trainingConfigImpactLabel(transition: TrainingConfigTransitionSummary) {
  if (!transition.changes.length) return "NO CHANGES";
  if (transition.startsFreshPolicy) return "STARTS NEW POLICY";
  if (transition.resetsExperience && transition.resetsOptimizer) return "KEEPS POLICY · CLEARS EXPERIENCE + OPTIMIZER";
  if (transition.resetsExperience) return "KEEPS POLICY · CLEARS EXPERIENCE";
  if (transition.resetsOptimizer && transition.resetsCollectors) return "KEEPS POLICY · OPTIMIZER + ROLLOUTS RESET";
  if (transition.resetsOptimizer) return "KEEPS POLICY · RESETS OPTIMIZER";
  if (transition.resetsCollectors) return "KEEPS POLICY · RESTARTS ROLLOUTS";
  return "KEEPS POLICY";
}

export function restoreAdvancedDefaults(config: TrainingConfig): TrainingConfig {
  const networkShape = networkShapeForConfig(
    config.algorithmId,
    getAlgorithmProfile(config.algorithmId).network.defaultPreset,
  );
  return {
    ...config,
    rolloutEnvironments: DEFAULT_ROLLOUT_ENVIRONMENTS,
    computeBackend: "auto",
    optimizerId: DEFAULT_OPTIMIZER_ID,
    maxGradientNorm: DEFAULT_MAX_GRADIENT_NORM,
    learningRateSchedule: DEFAULT_LEARNING_RATE_SCHEDULE,
    learningRateFloorRatio: DEFAULT_LEARNING_RATE_FLOOR_RATIO,
    normalizeRewardMagnitude: false,
    discountFactor: 0.99,
    ppoGaeLambda: 0.95,
    ppoClipRange: 0.2,
    ppoTargetKl: 0.01,
    ppoEntropyCoefficient: 0.002,
    ppoMinimumExplorationSigma: DEFAULT_PPO_MINIMUM_EXPLORATION_SIGMA,
    ppoValueCoefficient: 7 / 3,
    ppoRolloutSteps: 512,
    ppoEpochs: DEFAULT_PPO_EPOCHS,
    ppoMinibatchSize: 64,
    dqnReplayCapacity: 12_000,
    dqnWarmupTransitions: 1_000,
    dqnBatchSize: 64,
    dqnLearnEverySteps: 8,
    dqnTargetSyncUpdates: 500,
    networkPreset: networkShape.presetId,
    networkDepth: networkShape.depth,
    networkWidth: networkShape.width,
  };
}
