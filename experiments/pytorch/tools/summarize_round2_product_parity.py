"""Validate and summarize the PPO Round-2 product-parity revalidation."""

from __future__ import annotations

import argparse
import json
import statistics
from pathlib import Path
from typing import Any

SEEDS = (17, 29, 47)
LEVELS = (2, 4)
EXPECTED_ANCHOR_MEDIANS = {2: 0.8541666666666666, 4: 0.4375}


def _read(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _validate(
    result: dict[str, Any],
    *,
    level: int,
    seed: int,
    samples: int,
    environments: int,
    frames: int,
    gradient_norm: float,
    target_kl: float,
    eval_interval: int,
) -> None:
    config = result["config"]
    checkpoints = result["evaluation_checkpoints"]
    expected_samples = list(range(0, samples + 1, eval_interval))
    valid = (
        result["level"] == level
        and result["seed"] == seed
        and result["samples"] == samples
        and result["environments"] == environments
        and result["device"] == "cpu"
        and result["arena"] == "standard"
        and result["evaluation_seed"] == 60_000
        and [checkpoint["samples"] for checkpoint in checkpoints] == expected_samples
        and all(checkpoint["episodes"] == 48 for checkpoint in checkpoints)
        and all(
            sum(checkpoint["collision_reasons"].values())
            == checkpoint["end_reasons"]["collision"]
            for checkpoint in checkpoints
        )
        and result["environment_features"]["lidar_frame_count"] == frames
        and config["rollout_samples"] == 512
        and config["epochs"] == 4
        and config["minibatch_size"] == 64
        and config["hidden_size"] == 64
        and config["hidden_depth"] == 2
        and config["learning_rate"] == 0.0003
        and config["max_gradient_norm"] == gradient_norm
        and config["target_kl"] == target_kl
        and result["hardware"]["torch_threads"] == 2
        and result["profile"]["samples"] == samples
    )
    if not valid:
        raise ValueError(f"Unexpected protocol fields in {level=} {seed=}")


def _run(path: Path, **protocol: Any) -> dict[str, Any]:
    result = _read(path)
    _validate(result, **protocol)
    checkpoints = result["evaluation_checkpoints"]
    final = checkpoints[-1]
    peak = max(checkpoint["success_rate"] for checkpoint in checkpoints)
    return {
        "seed": result["seed"],
        "final_success_rate": final["success_rate"],
        "success_auc": result["success_auc"],
        "peak_to_final_drawdown": peak - final["success_rate"],
        "final_end_reasons": final["end_reasons"],
        "final_collision_reasons": final["collision_reasons"],
        "final_log_standard_deviation": final["log_standard_deviation"],
        "final_action_component_saturation_rate": final[
            "action_component_saturation_rate"
        ],
        "wall_seconds": result["profile"]["wall_seconds"],
        "samples_per_second": result["profile"]["steps_per_second"],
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
    reasons = ("goal", "collision", "timeout")
    collision_reasons = ("static", "moving")
    checkpoint_samples = [checkpoint["samples"] for checkpoint in runs[0]["checkpoints"]]
    if any(
        [checkpoint["samples"] for checkpoint in run["checkpoints"]]
        != checkpoint_samples
        for run in runs[1:]
    ):
        raise ValueError("Seeds used different evaluation checkpoints")
    curve = []
    for index, samples in enumerate(checkpoint_samples):
        curve.append(
            {
                "samples": samples,
                "median_success_rate": statistics.median(
                    run["checkpoints"][index]["success_rate"] for run in runs
                ),
                "median_log_standard_deviation": [
                    statistics.median(
                        run["checkpoints"][index]["log_standard_deviation"][head]
                        for run in runs
                    )
                    for head in (0, 1)
                ],
                "median_action_component_saturation_rate": statistics.median(
                    run["checkpoints"][index]["action_component_saturation_rate"]
                    for run in runs
                ),
            }
        )
    return {
        "seed_final_success_rates": {
            str(run["seed"]): run["final_success_rate"] for run in runs
        },
        "median_final_success_rate": statistics.median(
            run["final_success_rate"] for run in runs
        ),
        "worst_seed_final_success_rate": min(
            run["final_success_rate"] for run in runs
        ),
        "median_success_auc": statistics.median(run["success_auc"] for run in runs),
        "median_peak_to_final_drawdown": statistics.median(
            run["peak_to_final_drawdown"] for run in runs
        ),
        "total_final_end_reasons": {
            reason: sum(run["final_end_reasons"][reason] for run in runs)
            for reason in reasons
        },
        "total_final_collision_reasons": {
            reason: sum(run["final_collision_reasons"][reason] for run in runs)
            for reason in collision_reasons
        },
        "median_final_log_standard_deviation": [
            statistics.median(
                run["final_log_standard_deviation"][head] for run in runs
            )
            for head in (0, 1)
        ],
        "median_final_action_component_saturation_rate": statistics.median(
            run["final_action_component_saturation_rate"] for run in runs
        ),
        "median_wall_seconds": statistics.median(run["wall_seconds"] for run in runs),
        "median_samples_per_second": statistics.median(
            run["samples_per_second"] for run in runs
        ),
        "curve": curve,
        "runs": runs,
    }


def _anchor(
    root: Path,
    name: str,
    *,
    environments: int,
    gradient_norm: float,
    target_kl: float,
) -> dict[str, Any]:
    levels: dict[str, Any] = {}
    for level in LEVELS:
        runs = [
            _run(
                root / name / f"level-{level}-seed-{seed}.json",
                level=level,
                seed=seed,
                samples=65_536,
                environments=environments,
                frames=1,
                gradient_norm=gradient_norm,
                target_kl=target_kl,
                eval_interval=16_384,
            )
            for seed in SEEDS
        ]
        levels[str(level)] = _aggregate(runs)
    return levels


def _k1_k2(root: Path) -> dict[str, Any]:
    configurations: dict[str, Any] = {}
    for frames in (1, 2):
        levels: dict[str, Any] = {}
        for level in LEVELS:
            runs = [
                _run(
                    root / "k1-k2" / f"k{frames}-level-{level}-seed-{seed}.json",
                    level=level,
                    seed=seed,
                    samples=524_288,
                    environments=4,
                    frames=frames,
                    gradient_norm=0.7,
                    target_kl=0.01,
                    eval_interval=32_768,
                )
                for seed in SEEDS
            ]
            levels[str(level)] = _aggregate(runs)
        configurations[f"k{frames}"] = levels

    baseline = configurations["k1"]
    candidate = configurations["k2"]
    level4_success_delta = (
        candidate["4"]["median_final_success_rate"]
        - baseline["4"]["median_final_success_rate"]
    )
    level2_success_delta = (
        candidate["2"]["median_final_success_rate"]
        - baseline["2"]["median_final_success_rate"]
    )
    moving_reduction = (
        baseline["4"]["total_final_collision_reasons"]["moving"]
        - candidate["4"]["total_final_collision_reasons"]["moving"]
    )
    static_reduction = (
        baseline["4"]["total_final_collision_reasons"]["static"]
        - candidate["4"]["total_final_collision_reasons"]["static"]
    )
    timeout_substitution = (
        candidate["4"]["total_final_end_reasons"]["timeout"]
        > baseline["4"]["total_final_end_reasons"]["timeout"]
    )
    gate = {
        "level4_success_delta": level4_success_delta,
        "level2_success_delta": level2_success_delta,
        "moving_collision_reduction": moving_reduction,
        "static_collision_reduction": static_reduction,
        "timeout_substitution": timeout_substitution,
        "level4_success_passed": level4_success_delta > 0,
        "level2_regression_passed": level2_success_delta >= -0.02,
        "mover_mechanism_passed": moving_reduction >= 1
        and moving_reduction >= static_reduction,
        "timeout_passed": not timeout_substitution,
    }
    gate["passed"] = all(
        gate[key]
        for key in (
            "level4_success_passed",
            "level2_regression_passed",
            "mover_mechanism_passed",
            "timeout_passed",
        )
    )
    return {"configurations": configurations, "gate": gate}


def summarize(root: Path) -> dict[str, Any]:
    exact = _anchor(
        root,
        "anchor-exact",
        environments=8,
        gradient_norm=0.5,
        target_kl=0.0,
    )
    anchor_gate = {
        str(level): {
            "expected_median": EXPECTED_ANCHOR_MEDIANS[level],
            "observed_median": exact[str(level)]["median_final_success_rate"],
            "delta": exact[str(level)]["median_final_success_rate"]
            - EXPECTED_ANCHOR_MEDIANS[level],
        }
        for level in LEVELS
    }
    for result in anchor_gate.values():
        result["passed"] = abs(result["delta"]) <= 0.02
    return {
        "protocol": "round2-product-parity-v1",
        "exact_anchor": exact,
        "exact_anchor_gate": anchor_gate,
        "exact_anchor_passed": all(result["passed"] for result in anchor_gate.values()),
        "product_anchor": _anchor(
            root,
            "anchor-product",
            environments=4,
            gradient_norm=0.7,
            target_kl=0.01,
        ),
        "k1_k2": _k1_k2(root),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    arguments = parser.parse_args()
    result = summarize(arguments.root)
    arguments.output.write_text(
        f"{json.dumps(result, indent=2, sort_keys=True)}\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
