"""Summarize the controlled CPU-only network-capacity experiment."""

from __future__ import annotations

import json
import math
import statistics
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "results"
SEEDS = (17, 29, 47)
NETWORKS = (
    (64, 2, "64x64"),
    (256, 3, "256x256x256"),
    (512, 3, "512x512x512"),
)


def _load(level: int, size: int, depth: int, seed: int) -> dict:
    path = RESULTS / f"capacity-cpu-l{level}-h{size}d{depth}-seed{seed}.json"
    return json.loads(path.read_text(encoding="utf-8"))


def _wilson(successes: int, episodes: int) -> list[float]:
    z = 1.959963984540054
    proportion = successes / episodes
    denominator = 1 + z**2 / episodes
    center = (proportion + z**2 / (2 * episodes)) / denominator
    radius = z * math.sqrt(
        proportion * (1 - proportion) / episodes + z**2 / (4 * episodes**2)
    ) / denominator
    return [max(0, center - radius), min(1, center + radius)]


def _seed_result(result: dict) -> dict:
    checkpoints = result["evaluation_checkpoints"]
    final = checkpoints[-1]
    peak = max(checkpoint["success_rate"] for checkpoint in checkpoints)
    goals = final["end_reasons"]["goal"]
    episodes = final["episodes"]
    return {
        "seed": result["seed"],
        "final_success_rate": final["success_rate"],
        "success_auc": result["success_auc"],
        "peak_success_rate": peak,
        "peak_to_final_drawdown": peak - final["success_rate"],
        "final_mean_return": final["mean_return"],
        "final_end_reasons": final["end_reasons"],
        "final_success_wilson_95": _wilson(goals, episodes),
        "last_value_loss": result["last_update"]["value_loss"],
        "training_action_component_saturation_rate": result[
            "training_action_component_saturation_rate"
        ],
        "evaluation_action_component_saturation_rate": final[
            "action_component_saturation_rate"
        ],
        "evaluation_success_rates": [
            checkpoint["success_rate"] for checkpoint in checkpoints
        ],
    }


def _aggregate(seed_results: list[dict]) -> dict:
    worst = min(
        seed_results,
        key=lambda result: (result["final_success_rate"], result["success_auc"]),
    )

    def median(key: str) -> float:
        return statistics.median(result[key] for result in seed_results)

    return {
        "median_final_success_rate": median("final_success_rate"),
        "worst_final_success_rate": worst["final_success_rate"],
        "worst_seed": worst["seed"],
        "median_success_auc": median("success_auc"),
        "median_peak_to_final_drawdown": median("peak_to_final_drawdown"),
        "maximum_peak_to_final_drawdown": max(
            result["peak_to_final_drawdown"] for result in seed_results
        ),
        "median_last_value_loss": median("last_value_loss"),
        "median_training_action_component_saturation_rate": median(
            "training_action_component_saturation_rate"
        ),
        "median_evaluation_action_component_saturation_rate": median(
            "evaluation_action_component_saturation_rate"
        ),
        "mean_final_end_reasons": {
            reason: statistics.mean(
                result["final_end_reasons"][reason] for result in seed_results
            )
            for reason in ("goal", "collision", "timeout")
        },
    }


levels = {}
for level in (2, 4):
    levels[str(level)] = {}
    for size, depth, label in NETWORKS:
        raw = [_load(level, size, depth, seed) for seed in SEEDS]
        seeds = [_seed_result(result) for result in raw]
        levels[str(level)][label] = {
            "parameters": raw[0]["parameters"],
            "seeds": seeds,
            "aggregate": _aggregate(seeds),
        }

summary = {
    "schema_version": 1,
    "question": "Is policy-network capacity the primary learning bottleneck?",
    "protocol": {
        "backend": "PyTorch CPU",
        "arena": "standard",
        "samples": 65_536,
        "environments": 8,
        "rollout_samples": 512,
        "minibatch_size": 64,
        "epochs": 4,
        "training_seeds": list(SEEDS),
        "evaluation_seed": 60_000,
        "evaluation_episodes": 48,
        "success_rate_resolution": 1 / 48,
        "note": (
            "Every seed uses the same deterministic evaluation suite. Wilson intervals "
            "describe only the finite 48-episode suite, not training-seed uncertainty."
        ),
    },
    "levels": levels,
}
(RESULTS / "capacity-summary.json").write_text(
    f"{json.dumps(summary, indent=2, sort_keys=True)}\n", encoding="utf-8"
)
print(json.dumps(summary, indent=2, sort_keys=True))
