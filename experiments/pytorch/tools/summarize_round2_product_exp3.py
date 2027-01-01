"""Validate and summarize serial PPO Round-2 product-regime update-cost runs."""

from __future__ import annotations

import argparse
import json
import math
import statistics
from pathlib import Path
from typing import Any

SAMPLES = 524_288
SEEDS = (17, 29, 47)
EVALUATION_INTERVAL = 32_768
EVALUATION_EPISODES = 48
CONFIGURATIONS = {
    "baseline": {"rollout_samples": 512, "epochs": 4, "changed_fields": 0},
    "candidate-a-rollout1024": {
        "rollout_samples": 1_024,
        "epochs": 4,
        "changed_fields": 1,
    },
    "candidate-b-epochs2": {
        "rollout_samples": 512,
        "epochs": 2,
        "changed_fields": 1,
    },
    "candidate-c-rollout1024-epochs2": {
        "rollout_samples": 1_024,
        "epochs": 2,
        "changed_fields": 2,
    },
}


def _median(values: list[float]) -> float:
    return float(statistics.median(values))


def _success_count(success_rate: float) -> int:
    count = round(success_rate * EVALUATION_EPISODES)
    if not math.isclose(
        success_rate,
        count / EVALUATION_EPISODES,
        abs_tol=1e-12,
    ):
        raise ValueError(f"Success rate does not represent a 48-episode result: {success_rate}")
    return count


def _within_one_evaluation_result(best: float, candidate: float) -> bool:
    return _success_count(best) - _success_count(candidate) <= 1


def _run_summary(
    path: Path,
    *,
    seed: int,
    rollout_samples: int,
    epochs: int,
) -> dict[str, Any]:
    result = json.loads(path.read_text(encoding="utf-8"))
    config = result["config"]
    features = result["environment_features"]
    profile = result["profile"]
    checkpoints = result["evaluation_checkpoints"]
    expected_checkpoints = list(range(0, SAMPLES + 1, EVALUATION_INTERVAL))
    valid = (
        result["level"] == 4
        and result["arena"] == "standard"
        and result["seed"] == seed
        and result["samples"] == SAMPLES
        and result["environments"] == 4
        and result["device"] == "cpu"
        and result["evaluation_seed"] == 60_000
        and all(
            checkpoint["episodes"] == EVALUATION_EPISODES
            for checkpoint in checkpoints
        )
        and [checkpoint["samples"] for checkpoint in checkpoints]
        == expected_checkpoints
        and all(
            sum(checkpoint["collision_reasons"].values())
            == checkpoint["end_reasons"]["collision"]
            for checkpoint in checkpoints
        )
        and config["rollout_samples"] == rollout_samples
        and config["epochs"] == epochs
        and config["minibatch_size"] == 64
        and config["hidden_size"] == 64
        and config["hidden_depth"] == 2
        and config["learning_rate"] == 0.0003
        and config["max_gradient_norm"] == 0.7
        and config["target_kl"] == 0.01
        and config["training_exploration_sigma_floor"] == 0
        and features["lidar_frame_count"] == 1
        and features["time_remaining_observation"] is True
        and result["hardware"]["torch_threads"] == 2
        and profile["samples"] == SAMPLES
    )
    if not valid:
        raise ValueError(f"Unexpected protocol fields in {path}")

    final = checkpoints[-1]
    peak = max(checkpoints, key=lambda checkpoint: checkpoint["success_rate"])
    wall_seconds = float(profile["wall_seconds"])
    samples_per_second = float(profile["steps_per_second"])
    if not math.isclose(
        samples_per_second,
        SAMPLES / wall_seconds,
        rel_tol=1e-9,
    ):
        raise ValueError(f"Inconsistent throughput fields in {path}")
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
        "final_action_component_saturation_rate": final[
            "action_component_saturation_rate"
        ],
        "final_log_standard_deviation": final["log_standard_deviation"],
        "final_end_reasons": final["end_reasons"],
        "final_collision_reasons": final["collision_reasons"],
        "training_end_reasons": result["training_end_reasons"],
        "wall_seconds": wall_seconds,
        "wall_seconds_per_100k_samples": wall_seconds * 100_000 / SAMPLES,
        "samples_per_second": samples_per_second,
        "rollout_seconds": profile["rollout_seconds"],
        "update_seconds": profile["update_seconds"],
        "update_wall_share": profile["update_seconds"] / wall_seconds,
        "last_update": result["last_update"],
        "checkpoints": [
            {
                "samples": checkpoint["samples"],
                "success_rate": checkpoint["success_rate"],
                "log_standard_deviation": checkpoint["log_standard_deviation"],
                "action_component_saturation_rate": checkpoint[
                    "action_component_saturation_rate"
                ],
                "end_reasons": checkpoint["end_reasons"],
                "collision_reasons": checkpoint["collision_reasons"],
            }
            for checkpoint in checkpoints
        ],
    }


def _aggregate(runs: list[dict[str, Any]]) -> dict[str, Any]:
    checkpoint_samples = [checkpoint["samples"] for checkpoint in runs[0]["checkpoints"]]
    if any(
        [checkpoint["samples"] for checkpoint in run["checkpoints"]]
        != checkpoint_samples
        for run in runs[1:]
    ):
        raise ValueError("Seeds used different evaluation checkpoints")
    worst = min(
        runs,
        key=lambda run: (run["final_success_rate"], run["success_auc"], -run["seed"]),
    )
    curve = []
    for index, samples in enumerate(checkpoint_samples):
        curve.append(
            {
                "samples": samples,
                "median_success_rate": _median(
                    [run["checkpoints"][index]["success_rate"] for run in runs]
                ),
                "median_log_standard_deviation": [
                    _median(
                        [
                            run["checkpoints"][index]["log_standard_deviation"][head]
                            for run in runs
                        ]
                    )
                    for head in (0, 1)
                ],
                "median_action_component_saturation_rate": _median(
                    [
                        run["checkpoints"][index][
                            "action_component_saturation_rate"
                        ]
                        for run in runs
                    ]
                ),
            }
        )
    return {
        "seed_final_success_rates": {
            str(run["seed"]): run["final_success_rate"] for run in runs
        },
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
        "median_final_action_component_saturation_rate": _median(
            [run["final_action_component_saturation_rate"] for run in runs]
        ),
        "median_final_log_standard_deviation": [
            _median([run["final_log_standard_deviation"][head] for run in runs])
            for head in (0, 1)
        ],
        "total_final_end_reasons": {
            reason: sum(run["final_end_reasons"][reason] for run in runs)
            for reason in ("goal", "collision", "timeout")
        },
        "total_final_collision_reasons": {
            reason: sum(run["final_collision_reasons"][reason] for run in runs)
            for reason in ("static", "moving")
        },
        "median_wall_seconds": _median([run["wall_seconds"] for run in runs]),
        "median_wall_seconds_per_100k_samples": _median(
            [run["wall_seconds_per_100k_samples"] for run in runs]
        ),
        "median_samples_per_second": _median(
            [run["samples_per_second"] for run in runs]
        ),
        "median_rollout_seconds": _median([run["rollout_seconds"] for run in runs]),
        "median_update_seconds": _median([run["update_seconds"] for run in runs]),
        "median_update_wall_share": _median(
            [run["update_wall_share"] for run in runs]
        ),
        "curve": curve,
    }


def _comparison(
    baseline: dict[str, Any],
    candidate: dict[str, Any],
    baseline_runs: list[dict[str, Any]],
    candidate_runs: list[dict[str, Any]],
) -> dict[str, Any]:
    success_delta = (
        candidate["median_final_success_rate"]
        - baseline["median_final_success_rate"]
    )
    throughput_delta = (
        candidate["median_samples_per_second"]
        / baseline["median_samples_per_second"]
        - 1
    )
    wall_delta = (
        candidate["median_wall_seconds_per_100k_samples"]
        / baseline["median_wall_seconds_per_100k_samples"]
        - 1
    )
    paired = []
    for baseline_run, candidate_run in zip(baseline_runs, candidate_runs, strict=True):
        if baseline_run["seed"] != candidate_run["seed"]:
            raise ValueError("Candidate and baseline seed order differs")
        paired.append(
            {
                "seed": baseline_run["seed"],
                "samples_per_second_delta_percent": (
                    candidate_run["samples_per_second"]
                    / baseline_run["samples_per_second"]
                    - 1
                )
                * 100,
            }
        )
    paired_wins = sum(
        pair["samples_per_second_delta_percent"] > 0 for pair in paired
    )
    equal_quality = abs(success_delta * 100) <= 2
    higher_quality = success_delta > 0
    throughput_better = throughput_delta > 0 and wall_delta < 0 and paired_wins >= 2
    throughput_not_worse = throughput_delta >= 0 and wall_delta <= 0
    return {
        "success_delta_percentage_points": success_delta * 100,
        "throughput_delta_percent": throughput_delta * 100,
        "wall_seconds_per_100k_delta_percent": wall_delta * 100,
        "paired_samples_per_second": paired,
        "paired_throughput_wins": paired_wins,
        "equal_quality_within_2_percentage_points": equal_quality,
        "higher_quality": higher_quality,
        "throughput_better": throughput_better,
        "throughput_not_worse": throughput_not_worse,
        "passed": (equal_quality and throughput_better)
        or (higher_quality and throughput_not_worse),
    }


def _selection(configurations: dict[str, Any], comparisons: dict[str, Any]) -> dict[str, Any]:
    candidates = [label for label, result in comparisons.items() if result["passed"]]
    trace: list[dict[str, Any]] = [{"step": "passed_gate", "candidates": candidates}]
    if not candidates:
        return {"selected": None, "trace": trace}

    best_median = max(
        configurations[label]["aggregate"]["median_final_success_rate"]
        for label in candidates
    )
    candidates = [
        label
        for label in candidates
        if _within_one_evaluation_result(
            best_median,
            configurations[label]["aggregate"]["median_final_success_rate"],
        )
    ]
    trace.append({"step": "median_success_tie", "candidates": candidates})
    if len(candidates) == 1:
        return {"selected": candidates[0], "trace": trace}

    best_worst = max(
        configurations[label]["aggregate"]["worst_seed_final_success_rate"]
        for label in candidates
    )
    candidates = [
        label
        for label in candidates
        if _within_one_evaluation_result(
            best_worst,
            configurations[label]["aggregate"]["worst_seed_final_success_rate"],
        )
    ]
    trace.append({"step": "worst_seed_tie", "candidates": candidates})
    if len(candidates) == 1:
        return {"selected": candidates[0], "trace": trace}

    fastest = max(
        candidates,
        key=lambda label: configurations[label]["aggregate"]["median_samples_per_second"],
    )
    second_speed = max(
        configurations[label]["aggregate"]["median_samples_per_second"]
        for label in candidates
        if label != fastest
    )
    speed_advantage = (
        configurations[fastest]["aggregate"]["median_samples_per_second"]
        / second_speed
        - 1
    )
    trace.append(
        {
            "step": "five_percent_throughput",
            "fastest": fastest,
            "advantage_percent": speed_advantage * 100,
        }
    )
    if speed_advantage >= 0.05:
        return {"selected": fastest, "trace": trace}

    fewest_changes = min(
        CONFIGURATIONS[label]["changed_fields"] for label in candidates
    )
    candidates = [
        label
        for label in candidates
        if CONFIGURATIONS[label]["changed_fields"] == fewest_changes
    ]
    selected = max(
        candidates,
        key=lambda label: configurations[label]["aggregate"]["median_samples_per_second"],
    )
    trace.append(
        {"step": "fewest_fields_then_throughput", "candidates": candidates}
    )
    return {"selected": selected, "trace": trace}


def summarize(root: Path) -> dict[str, Any]:
    configurations: dict[str, Any] = {}
    for label, expected in CONFIGURATIONS.items():
        runs = [
            _run_summary(
                root / f"{label}-seed-{seed}.json",
                seed=seed,
                rollout_samples=expected["rollout_samples"],
                epochs=expected["epochs"],
            )
            for seed in SEEDS
        ]
        configurations[label] = {
            "protocol": expected,
            "runs": runs,
            "aggregate": _aggregate(runs),
        }
    baseline = configurations["baseline"]
    comparisons = {
        label: _comparison(
            baseline["aggregate"],
            configuration["aggregate"],
            baseline["runs"],
            configuration["runs"],
        )
        for label, configuration in configurations.items()
        if label != "baseline"
    }
    return {
        "protocol": {
            "level": 4,
            "samples": SAMPLES,
            "seeds": list(SEEDS),
            "environments": 4,
            "max_gradient_norm": 0.7,
            "target_kl": 0.01,
            "lidar_frame_count": 1,
            "serial_execution": True,
            "training_wall_excludes_evaluation": True,
        },
        "configurations": configurations,
        "comparisons": comparisons,
        "selection": _selection(configurations, comparisons),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    arguments = parser.parse_args()
    result = summarize(arguments.root)
    arguments.output.write_text(
        f"{json.dumps(result, indent=2, sort_keys=True)}\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
