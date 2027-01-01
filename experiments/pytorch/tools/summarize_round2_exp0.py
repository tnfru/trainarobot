"""Summarize the deterministic PPO Round-2 baseline budget matrix."""

from __future__ import annotations

import argparse
import json
import math
import statistics
from pathlib import Path
from typing import Any

SEEDS = (17, 29, 47)
BUDGET_DIRS = {
    65_536: "anchor-65536",
    262_144: "budget-262144",
    524_288: "budget-524288",
}


def _run_summary(path: Path, *, budget: int, level: int, seed: int) -> dict[str, Any]:
    result = json.loads(path.read_text(encoding="utf-8"))
    if (
        result["level"] != level
        or result["seed"] != seed
        or result["samples"] != budget
        or result["device"] != "cpu"
    ):
        raise ValueError(f"Unexpected protocol fields in {path}")
    checkpoints = result["evaluation_checkpoints"]
    final = checkpoints[-1]
    peak = max(checkpoints, key=lambda checkpoint: checkpoint["success_rate"])
    wall_seconds = result["profile"]["wall_seconds"]
    return {
        "seed": seed,
        "final_success_rate": final["success_rate"],
        "success_auc": result["success_auc"],
        "peak_success_rate": peak["success_rate"],
        "peak_samples": peak["samples"],
        "peak_to_final_drawdown": peak["success_rate"] - final["success_rate"],
        "training_action_component_saturation_rate": result[
            "training_action_component_saturation_rate"
        ],
        "final_evaluation_action_component_saturation_rate": final[
            "action_component_saturation_rate"
        ],
        "final_log_standard_deviation": final["log_standard_deviation"],
        "final_standard_deviation": final["standard_deviation"],
        "final_evaluation_end_reasons": final["end_reasons"],
        "training_end_reasons": result["training_end_reasons"],
        "wall_seconds": wall_seconds,
        "wall_seconds_per_100k_samples": wall_seconds * 100_000 / budget,
        "samples_per_second": result["profile"]["steps_per_second"],
        "checkpoints": [
            {
                "samples": checkpoint["samples"],
                "success_rate": checkpoint["success_rate"],
                "action_component_saturation_rate": checkpoint[
                    "action_component_saturation_rate"
                ],
                "log_standard_deviation": checkpoint["log_standard_deviation"],
                "standard_deviation": checkpoint["standard_deviation"],
                "end_reasons": checkpoint["end_reasons"],
            }
            for checkpoint in checkpoints
        ],
    }


def _median(values: list[float]) -> float:
    return float(statistics.median(values))


def _aggregate(runs: list[dict[str, Any]]) -> dict[str, Any]:
    worst = min(runs, key=lambda run: run["final_success_rate"])
    checkpoint_samples = [checkpoint["samples"] for checkpoint in runs[0]["checkpoints"]]
    if any(
        [checkpoint["samples"] for checkpoint in run["checkpoints"]]
        != checkpoint_samples
        for run in runs[1:]
    ):
        raise ValueError("Seeds used different evaluation checkpoints")
    curve = []
    for index, samples in enumerate(checkpoint_samples):
        successes = [run["checkpoints"][index]["success_rate"] for run in runs]
        log_std = [
            [run["checkpoints"][index]["log_standard_deviation"][head] for run in runs]
            for head in (0, 1)
        ]
        curve.append(
            {
                "samples": samples,
                "median_success_rate": _median(successes),
                "minimum_success_rate": min(successes),
                "maximum_success_rate": max(successes),
                "median_log_standard_deviation": [_median(values) for values in log_std],
                "median_standard_deviation": [
                    math.exp(_median(values)) for values in log_std
                ],
            }
        )
    return {
        "median_final_success_rate": _median(
            [run["final_success_rate"] for run in runs]
        ),
        "worst_seed": worst["seed"],
        "worst_seed_final_success_rate": worst["final_success_rate"],
        "median_success_auc": _median([run["success_auc"] for run in runs]),
        "median_peak_to_final_drawdown": _median(
            [run["peak_to_final_drawdown"] for run in runs]
        ),
        "maximum_peak_to_final_drawdown": max(
            run["peak_to_final_drawdown"] for run in runs
        ),
        "median_training_action_component_saturation_rate": _median(
            [run["training_action_component_saturation_rate"] for run in runs]
        ),
        "median_final_evaluation_action_component_saturation_rate": _median(
            [run["final_evaluation_action_component_saturation_rate"] for run in runs]
        ),
        "median_wall_seconds": _median([run["wall_seconds"] for run in runs]),
        "median_wall_seconds_per_100k_samples": _median(
            [run["wall_seconds_per_100k_samples"] for run in runs]
        ),
        "median_samples_per_second": _median(
            [run["samples_per_second"] for run in runs]
        ),
        "curve": curve,
    }


def summarize(root: Path) -> dict[str, Any]:
    budgets: dict[str, Any] = {}
    for budget, directory in BUDGET_DIRS.items():
        levels: dict[str, Any] = {}
        for level in (2, 4):
            runs = [
                _run_summary(
                    root / directory / f"l{level}-seed{seed}.json",
                    budget=budget,
                    level=level,
                    seed=seed,
                )
                for seed in SEEDS
            ]
            levels[str(level)] = {"runs": runs, "aggregate": _aggregate(runs)}
        budgets[str(budget)] = {
            "evaluation_interval": 16_384 if budget == 65_536 else 32_768,
            "levels": levels,
        }
    anchor = budgets["65536"]["levels"]
    return {
        "protocol": {
            "device": "cpu",
            "arena": "standard",
            "robot": "TurtleBot 3",
            "seeds": list(SEEDS),
            "evaluation_episodes": 48,
            "evaluation_seed": 60_000,
            "anchor_expected_medians": {"2": 0.8541666666666666, "4": 0.4375},
            "anchor_tolerance_percentage_points": 2,
        },
        "anchor_gate": {
            level: {
                "observed": anchor[level]["aggregate"]["median_final_success_rate"],
                "delta_percentage_points": (
                    anchor[level]["aggregate"]["median_final_success_rate"]
                    - (0.8541666666666666 if level == "2" else 0.4375)
                )
                * 100,
                "passed": abs(
                    anchor[level]["aggregate"]["median_final_success_rate"]
                    - (0.8541666666666666 if level == "2" else 0.4375)
                )
                <= 0.02,
            }
            for level in ("2", "4")
        },
        "budgets": budgets,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    arguments = parser.parse_args()
    summary = summarize(arguments.root)
    arguments.output.parent.mkdir(parents=True, exist_ok=True)
    arguments.output.write_text(
        f"{json.dumps(summary, indent=2, sort_keys=True)}\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
