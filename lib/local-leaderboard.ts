// The lab's own best runs, kept in this browser. Runs compare only on the same floor, robot
// and network interface, so every entry carries that profile.
import { DEFAULT_CUSTOM_LEVEL } from "./config.ts";
import { environmentLayoutFingerprint } from "./environment-identity.ts";
import {
  LEADERBOARD_EVALUATION_VERSION,
  LEADERBOARD_LEVELS,
  validateLeaderboardProfile,
  validateLeaderboardSettings,
  type LeaderboardEntry,
  type LeaderboardEvaluationResult,
  type LeaderboardMetric,
  type LeaderboardPolicyArtifact,
  type LeaderboardProfile,
} from "./leaderboard.ts";
import { obstacleLayoutModeForLesson } from "./obstacle-layout.ts";
import type { LessonId, ObstacleLayoutMode } from "./types.ts";

export const LOCAL_LEADERBOARD_STORAGE_KEY = "train-a-robot:best-runs";
const STORAGE_VERSION = 1;
/** Kept per profile and metric. */
export const LOCAL_LEADERBOARD_LIMIT = 10;

/** Everything the profile takes from the lab session; the level comes per card. */
export type LeaderboardProfileBase = Omit<LeaderboardProfile, "level" | "evaluationVersion" | "obstacleLayoutMode" | "layoutFingerprint"> & {
  obstacleLayoutMode: ObstacleLayoutMode;
};

export function leaderboardProfile(base: LeaderboardProfileBase, level: LessonId): LeaderboardProfile {
  const obstacleLayoutMode = obstacleLayoutModeForLesson(level, base.obstacleLayoutMode);
  return {
    ...base,
    level,
    evaluationVersion: LEADERBOARD_EVALUATION_VERSION,
    obstacleLayoutMode,
    layoutFingerprint: environmentLayoutFingerprint(level, DEFAULT_CUSTOM_LEVEL, obstacleLayoutMode),
  };
}

export function leaderboardProfileOfArtifact({ environment, policy }: LeaderboardPolicyArtifact): LeaderboardProfile {
  return {
    level: environment.level,
    robotId: environment.robotId,
    sensorRigId: environment.sensorRigId,
    algorithmId: policy.metadata.algorithmId,
    evaluationVersion: LEADERBOARD_EVALUATION_VERSION,
    policySchemaVersion: policy.schemaVersion,
    observationSchemaVersion: policy.metadata.observationSchemaVersion,
    lidarFrameStack: policy.metadata.lidarFrameStack,
    actionSchemaVersion: policy.metadata.actionSchemaVersion,
    observationSize: policy.metadata.observationSize,
    actionSize: policy.metadata.actionSize,
    rewardContractVersion: environment.rewardContractVersion,
    obstacleLayoutMode: environment.obstacleLayoutMode,
    layoutFingerprint: environment.layoutFingerprint,
    arena: environment.arena,
  };
}

/** Two profiles are the same pool exactly when their keys are equal. */
export function leaderboardProfileKey(profile: LeaderboardProfile): string {
  return JSON.stringify([
    profile.level, profile.robotId, profile.sensorRigId, profile.algorithmId, profile.evaluationVersion,
    profile.policySchemaVersion, profile.observationSchemaVersion, profile.lidarFrameStack, profile.actionSchemaVersion,
    profile.observationSize, profile.actionSize, profile.rewardContractVersion, profile.obstacleLayoutMode,
    profile.layoutFingerprint, profile.arena.widthMeters, profile.arena.heightMeters,
  ]);
}

/** Best first; the other metric breaks a tie, then the earlier run. */
export function rankRuns(entries: readonly LeaderboardEntry[], metric: LeaderboardMetric): LeaderboardEntry[] {
  const other: LeaderboardMetric = metric === "meanReward" ? "successRate" : "meanReward";
  return entries.toSorted((left, right) => right[metric] - left[metric] || right[other] - left[other] || left.testedAt.localeCompare(right.testedAt));
}

/** The best tested success rate per level under the lab's current conditions. */
export function bestSuccessByLevel(entries: readonly LeaderboardEntry[], base: LeaderboardProfileBase): Partial<Record<LessonId, number>> {
  return Object.fromEntries(LEADERBOARD_LEVELS.flatMap((level) => {
    const key = leaderboardProfileKey(leaderboardProfile(base, level));
    const [best] = rankRuns(entries.filter(({ profile }) => leaderboardProfileKey(profile) === key), "successRate");
    return best ? [[level, best.successRate]] : [];
  }));
}

function validateEntry(value: unknown): LeaderboardEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const { profile: storedProfile, settings: storedSettings, meanReward, successRate, testedAt } = value as Record<string, unknown>;
  const profile = validateLeaderboardProfile(storedProfile);
  const settings = profile && validateLeaderboardSettings(storedSettings, profile.robotId, profile.algorithmId);
  if (!settings || typeof meanReward !== "number" || !Number.isFinite(meanReward)
    || typeof successRate !== "number" || !(successRate >= 0 && successRate <= 1)
    || typeof testedAt !== "string" || Number.isNaN(Date.parse(testedAt))) return null;
  return { profile, settings, meanReward, successRate, testedAt };
}

/**
 * The runs this version can compare, and those it cannot (an older simulation or settings
 * format): those stay out of the lists but in the storage, this browser has the only copy.
 * Content of another storage version throws, so nothing writes over it.
 */
function parseRuns(stored: string | null): { readable: LeaderboardEntry[]; unreadable: unknown[] } {
  let record: { version?: unknown; runs?: unknown } | null = null;
  try {
    record = JSON.parse(stored ?? "null");
  } catch {
    // No JSON: there is no run to keep.
  }
  if (record?.version !== undefined && record.version !== STORAGE_VERSION) throw new Error("best runs of another storage version");
  const runs: unknown[] = Array.isArray(record?.runs) ? record.runs : [];
  return {
    readable: runs.map(validateEntry).filter((entry) => entry !== null),
    unreadable: runs.filter((run) => validateEntry(run) === null),
  };
}

function withEntry(entries: LeaderboardEntry[], entry: LeaderboardEntry): LeaderboardEntry[] {
  const key = leaderboardProfileKey(entry.profile);
  const pool = entries.filter((candidate) => leaderboardProfileKey(candidate.profile) === key);
  const settings = JSON.stringify(entry.settings);
  // The test is deterministic: the same network again is the same run, not a second one.
  if (pool.some((known) => known.meanReward === entry.meanReward && known.successRate === entry.successRate && JSON.stringify(known.settings) === settings)) return [...entries];
  const candidates = [...pool, entry];
  const kept = new Set((["meanReward", "successRate"] as const).flatMap((metric) => rankRuns(candidates, metric).slice(0, LOCAL_LEADERBOARD_LIMIT)));
  return [...entries.filter((candidate) => !pool.includes(candidate)), ...candidates.filter((candidate) => kept.has(candidate))];
}

/**
 * Every read and write starts from storage, so another tab's runs are not overwritten. Storage
 * can throw (blocked, full): then the new runs live in memory for the page, and `add` says so.
 */
export function createLocalLeaderboard(getStorage: () => Pick<Storage, "getItem" | "setItem">) {
  /** Runs of this page that no write has stored yet. */
  let unsaved: LeaderboardEntry[] = [];
  const load = () => parseRuns(getStorage().getItem(LOCAL_LEADERBOARD_STORAGE_KEY));

  return {
    read(): LeaderboardEntry[] {
      let stored: LeaderboardEntry[] = [];
      try {
        stored = load().readable;
      } catch {
        // Only this page's own runs are left to show.
      }
      return unsaved.reduce(withEntry, stored);
    },
    add(artifact: LeaderboardPolicyArtifact, { meanReward, successRate }: LeaderboardEvaluationResult, testedAt = new Date()): { saved: boolean } {
      unsaved.push({ profile: leaderboardProfileOfArtifact(artifact), settings: artifact.settings, meanReward, successRate, testedAt: testedAt.toISOString() });
      try {
        const { readable, unreadable } = load();
        getStorage().setItem(LOCAL_LEADERBOARD_STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, runs: [...unreadable, ...unsaved.reduce(withEntry, readable)] }));
        unsaved = [];
        return { saved: true };
      } catch {
        return { saved: false };
      }
    },
  };
}
