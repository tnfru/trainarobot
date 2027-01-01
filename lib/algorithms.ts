export const ALGORITHM_IDS = ["ppo", "dqn"] as const;

export type AlgorithmId = (typeof ALGORITHM_IDS)[number];
export type NetworkPresetId = "compact" | "balanced" | "large" | "custom";

export const NETWORK_DEPTH_MIN = 1;
export const NETWORK_DEPTH_MAX = 6;
export const NETWORK_WIDTH_MIN = 16;
export const NETWORK_WIDTH_MAX = 512;
export const NETWORK_WIDTH_STEP = 16;

export type NetworkShape = {
  presetId: NetworkPresetId;
  depth: number;
  width: number;
  hiddenLayers: number[];
};

export type NetworkParameterCounts = {
  trainableParameterCount: number;
  auxiliaryParameterCount: number;
  totalModelParameterCount: number;
};

export type AlgorithmNetworkPreset = {
  id: NetworkPresetId;
  label: string;
  hiddenLayers: readonly number[];
};

export type AlgorithmProfile = {
  id: AlgorithmId;
  label: string;
  badge: string;
  family: "on-policy" | "off-policy";
  implementation: string;
  policyLabel: string;
  updateLabel: string;
  network: {
    defaultPreset: NetworkPresetId;
    presets: readonly AlgorithmNetworkPreset[];
    help: string;
  };
  learningRate: {
    defaultValue: number;
    minimum: number;
    maximum: number;
    step: number;
    help: string;
  };
  exploration:
    | {
        kind: "gaussian-noise";
        defaultValue: number;
        minimum: number;
        maximum: number;
        step: number;
        help: string;
      }
    | {
        kind: "epsilon-schedule";
        start: number;
        end: number;
        decaySteps: number;
        minimum: number;
        maximum: number;
        step: number;
        help: string;
      };
};

export const ALGORITHM_PROFILES = {
  ppo: {
    id: "ppo",
    label: "PPO",
    badge: "PPO + GAE",
    family: "on-policy",
    implementation: "Clipped PPO with generalized advantage estimation",
    policyLabel: "separate actor / critic",
    updateLabel: "PPO UPDATES",
    network: {
      defaultPreset: "balanced",
      presets: [
        { id: "compact", label: "COMPACT", hiddenLayers: [16, 16] },
        { id: "balanced", label: "BALANCED", hiddenLayers: [32, 32] },
        { id: "large", label: "LARGE", hiddenLayers: [64, 64] },
      ],
      help: "PPO uses separate actor and critic networks with the selected hidden layers.",
    },
    learningRate: {
      defaultValue: 0.0003,
      minimum: 0.00005,
      maximum: 0.001,
      step: 0.00005,
      help: "How strongly PPO reacts to new on-policy experience.",
    },
    exploration: {
      kind: "gaussian-noise",
      defaultValue: 0.7,
      minimum: 0,
      maximum: 1,
      step: 0.01,
      help: "Initial action-noise sigma from 0 to 1. The advanced minimum-sigma control still applies; changing the initial value starts a new PPO policy.",
    },
  },
  dqn: {
    id: "dqn",
    label: "DQN",
    badge: "DOUBLE DQN",
    family: "off-policy",
    implementation: "DQN with Double DQN targets and experience replay",
    policyLabel: "online Q / target Q",
    updateLabel: "DQN UPDATES",
    network: {
      defaultPreset: "balanced",
      presets: [
        { id: "compact", label: "COMPACT", hiddenLayers: [32, 32] },
        { id: "balanced", label: "BALANCED", hiddenLayers: [64, 64] },
        { id: "large", label: "LARGE", hiddenLayers: [128, 128] },
      ],
      help: "DQN trains one Q-network and keeps an equally sized target copy.",
    },
    learningRate: {
      defaultValue: 0.00025,
      minimum: 0.00005,
      maximum: 0.001,
      step: 0.00005,
      help: "How strongly Double DQN changes its Q-value estimates.",
    },
    exploration: {
      kind: "epsilon-schedule",
      start: 1,
      end: 0.05,
      decaySteps: 60_000,
      minimum: 0,
      maximum: 1,
      step: 0.01,
      help: "Initial random-action chance from 0 to 1. It fades toward 5% across the configured decay duration, or stays lower if you choose less than 5%. Changing it adjusts the remaining schedule without clearing replay.",
    },
  },
} as const satisfies Record<AlgorithmId, AlgorithmProfile>;

export const ALGORITHM_PROFILE_LIST: AlgorithmProfile[] = ALGORITHM_IDS.map((id) => ALGORITHM_PROFILES[id]);
export const DEFAULT_ALGORITHM_ID: AlgorithmId = "ppo";

export function normalizeAlgorithmId(value: unknown): AlgorithmId {
  return typeof value === "string" && ALGORITHM_IDS.includes(value as AlgorithmId)
    ? value as AlgorithmId
    : DEFAULT_ALGORITHM_ID;
}

export function getAlgorithmProfile(value: unknown): AlgorithmProfile {
  return ALGORITHM_PROFILES[normalizeAlgorithmId(value)];
}

export function normalizeNetworkPreset(algorithmId: AlgorithmId, value: unknown): NetworkPresetId {
  const network = ALGORITHM_PROFILES[algorithmId].network;
  return value === "custom" || (typeof value === "string" && network.presets.some(({ id }) => id === value))
    ? value as NetworkPresetId
    : network.defaultPreset;
}

function clampRounded(value: unknown, minimum: number, maximum: number, step: number, fallback: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const rounded = Math.round(value / step) * step;
  return Math.max(minimum, Math.min(maximum, rounded));
}

export function normalizeNetworkDepth(value: unknown, fallback: number) {
  return clampRounded(value, NETWORK_DEPTH_MIN, NETWORK_DEPTH_MAX, 1, fallback);
}

export function normalizeNetworkWidth(value: unknown, fallback: number) {
  return clampRounded(value, NETWORK_WIDTH_MIN, NETWORK_WIDTH_MAX, NETWORK_WIDTH_STEP, fallback);
}

export function networkShapeForConfig(
  algorithmId: AlgorithmId,
  value: unknown,
  depth?: unknown,
  width?: unknown,
): NetworkShape {
  const network = ALGORITHM_PROFILES[algorithmId].network;
  const presetId = normalizeNetworkPreset(algorithmId, value);
  const defaultPreset = network.presets.find(({ id }) => id === network.defaultPreset) ?? network.presets[0];
  const selectedPreset = network.presets.find(({ id }) => id === presetId) ?? defaultPreset;
  const fallbackDepth = selectedPreset.hiddenLayers.length;
  const fallbackWidth = selectedPreset.hiddenLayers[0];
  const normalizedDepth = normalizeNetworkDepth(depth, fallbackDepth);
  const normalizedWidth = normalizeNetworkWidth(width, fallbackWidth);
  const matchingPreset = network.presets.find(({ hiddenLayers }) => (
    hiddenLayers.length === normalizedDepth
    && hiddenLayers.every((layerWidth) => layerWidth === normalizedWidth)
  ));
  return {
    presetId: matchingPreset?.id ?? "custom",
    depth: normalizedDepth,
    width: normalizedWidth,
    hiddenLayers: Array.from({ length: normalizedDepth }, () => normalizedWidth),
  };
}

export function getNetworkPreset(
  algorithmId: AlgorithmId,
  value: unknown,
  depth?: unknown,
  width?: unknown,
): AlgorithmNetworkPreset {
  const shape = networkShapeForConfig(algorithmId, value, depth, width);
  const preset = ALGORITHM_PROFILES[algorithmId].network.presets.find(({ id }) => id === shape.presetId);
  return {
    id: shape.presetId,
    label: preset?.label ?? "CUSTOM",
    hiddenLayers: shape.hiddenLayers,
  };
}

function denseParameterCount(sizes: readonly number[]) {
  let count = 0;
  for (let layer = 1; layer < sizes.length; layer += 1) {
    count += (sizes[layer - 1] + 1) * sizes[layer];
  }
  return count;
}

export function networkParameterCounts(
  algorithmId: AlgorithmId,
  observationSize: number,
  actionSize: number,
  hiddenLayers: readonly number[],
): NetworkParameterCounts {
  if (
    !Number.isInteger(observationSize)
    || observationSize <= 0
    || !Number.isInteger(actionSize)
    || actionSize <= 0
    || hiddenLayers.length < NETWORK_DEPTH_MIN
    || hiddenLayers.length > NETWORK_DEPTH_MAX
    || hiddenLayers.some((width) => (
      !Number.isInteger(width)
      || width < NETWORK_WIDTH_MIN
      || width > NETWORK_WIDTH_MAX
      || width % NETWORK_WIDTH_STEP !== 0
    ))
  ) {
    throw new Error("Network parameter estimates require a normalized dense-network shape");
  }

  const policySizes = [observationSize, ...hiddenLayers, actionSize];
  const policyParameterCount = denseParameterCount(policySizes);
  const trainableParameterCount = algorithmId === "ppo"
    ? policyParameterCount
      + denseParameterCount([observationSize, ...hiddenLayers, 1])
      + actionSize
    : policyParameterCount;
  const auxiliaryParameterCount = algorithmId === "dqn" ? policyParameterCount : 0;
  return {
    trainableParameterCount,
    auxiliaryParameterCount,
    totalModelParameterCount: trainableParameterCount + auxiliaryParameterCount,
  };
}
