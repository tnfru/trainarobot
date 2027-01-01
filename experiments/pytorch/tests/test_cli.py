from __future__ import annotations

from typing import Any

from train_a_robot_pytorch.cli import _config, _evaluation_checkpoint, build_parser
from train_a_robot_pytorch.ppo import PpoConfig


class _TrainerStub:
    def exploration_metrics(self) -> dict[str, list[float]]:
        return {
            "log_standard_deviation": [-0.5, -0.25],
            "standard_deviation": [0.6065, 0.7788],
        }

    def deterministic_evaluation(self, *, episodes: int, seed: int) -> dict[str, Any]:
        return {"episodes": episodes, "evaluation_seed_seen": seed}


def test_evaluation_checkpoint_records_both_exploration_heads() -> None:
    checkpoint = _evaluation_checkpoint(
        _TrainerStub(),
        samples=32_768,
        episodes=48,
        seed=60_000,
    )

    assert checkpoint == {
        "samples": 32_768,
        "log_standard_deviation": [-0.5, -0.25],
        "standard_deviation": [0.6065, 0.7788],
        "episodes": 48,
        "evaluation_seed_seen": 60_000,
    }


def test_cli_exposes_gradient_clipping_and_target_kl_in_result_config() -> None:
    parser = build_parser()
    defaults = _config(parser.parse_args(["benchmark"]))
    configured = _config(
        parser.parse_args(
            ["benchmark", "--max-gradient-norm", "0.75", "--target-kl", "0.02"]
        )
    )

    assert defaults.max_gradient_norm == 0.5
    assert defaults.target_kl == 0.0
    assert PpoConfig().target_kl == 0.0
    assert configured.max_gradient_norm == 0.75
    assert configured.target_kl == 0.02
