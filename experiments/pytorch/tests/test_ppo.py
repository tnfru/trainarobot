from __future__ import annotations

import math

import numpy as np
import pytest
import torch

from train_a_robot_pytorch.environment import NumpyVectorEnvironment, TorchVectorEnvironment
from train_a_robot_pytorch.ppo import PpoConfig, PpoTrainer


def test_vector_env_exposes_gymnasium_batch_contract() -> None:
    environment = NumpyVectorEnvironment(4, level=2, arena="legacyWide", seed=5)
    observation, info = environment.reset(seed=5)
    assert observation.shape == (4, 66)
    assert info == {}
    result = environment.step(np.zeros((4, 2), dtype=np.float32))
    assert result[0].shape == (4, 66)
    assert result[1].shape == (4,)
    assert result[2].shape == (4,)
    assert result[3].shape == (4,)


def test_time_remaining_observation_uses_the_episode_timeout() -> None:
    baseline = TorchVectorEnvironment(
        2,
        level=4,
        arena="standard",
        seed=5,
        include_time_remaining=False,
    )
    environment = TorchVectorEnvironment(
        2,
        level=4,
        arena="standard",
        seed=5,
        include_time_remaining=True,
    )

    initial = environment.observe()
    environment.steps.fill_(environment.maximum_episode_steps - 1)
    almost_timed_out = environment.observe()

    assert initial.shape[1] == baseline.observation_size + 1
    assert torch.allclose(initial[:, -1], torch.ones(2))
    assert torch.allclose(
        almost_timed_out[:, -1],
        torch.full((2,), 1 / environment.maximum_episode_steps),
    )


def test_two_lidar_frames_reset_rotate_newest_first_and_keep_reads_pure() -> None:
    environment = TorchVectorEnvironment(
        2,
        level=4,
        arena="standard",
        seed=19,
        lidar_frame_count=2,
    )
    reset = environment.reset()
    rays = environment.lidar_rays
    assert reset.shape == (2, rays * 2 + 6)
    assert torch.equal(reset[:, :rays], reset[:, rays : rays * 2])
    assert torch.equal(environment.observe(), reset)
    assert torch.equal(environment.observe(), reset)

    first = environment.step(torch.tensor([[0.9, 0.2], [-0.6, -0.1]]))[0]
    assert torch.equal(first[:, rays : rays * 2], reset[:, :rays])
    assert not torch.equal(first[:, :rays], reset[:, :rays])

    before_reads = first.clone()
    environment.frame(0)
    environment.frame(0)
    assert torch.equal(environment.observe(), before_reads)

    first_environment_before_reset = before_reads[0].clone()
    reset_second = environment.reset(torch.tensor([1]))
    assert torch.equal(reset_second[0], first_environment_before_reset)
    assert torch.equal(reset_second[1, :rays], reset_second[1, rays : rays * 2])


@pytest.mark.parametrize("frame_count", [0, 3])
def test_lidar_frame_count_rejects_unsupported_values(frame_count: int) -> None:
    with pytest.raises(ValueError, match="lidar_frame_count"):
        TorchVectorEnvironment(
            1,
            level=4,
            arena="standard",
            seed=19,
            lidar_frame_count=frame_count,
        )


def test_ppo_update_is_finite_and_changes_parameters() -> None:
    environment = TorchVectorEnvironment(8, level=2, arena="legacyWide", seed=11)
    trainer = PpoTrainer(
        environment,
        seed=11,
        config=PpoConfig(rollout_samples=256, epochs=2, minibatch_size=64),
    )
    before = [parameter.detach().clone() for parameter in trainer.model.parameters()]
    profile = trainer.train_samples(256)
    after = list(trainer.model.parameters())
    assert profile.samples == 256
    assert profile.wall_seconds > 0
    assert profile.to_dict()["steps_per_second"] > 0
    assert trainer.updates == 1
    assert any(not torch.equal(first, second) for first, second in zip(before, after, strict=True))
    assert all(torch.isfinite(parameter).all() for parameter in after)
    assert torch.all(trainer.model.log_standard_deviation <= 0)
    assert torch.all(trainer.model.log_standard_deviation >= -12)
    assert 0 <= trainer.training_action_component_saturation_rate <= 1
    exploration = trainer.exploration_metrics()
    assert len(exploration["log_standard_deviation"]) == 2
    assert len(exploration["standard_deviation"]) == 2
    assert all(math.isfinite(value) for value in exploration["log_standard_deviation"])
    assert exploration["standard_deviation"] == pytest.approx(
        [math.exp(value) for value in exploration["log_standard_deviation"]]
    )


def test_training_exploration_floor_is_separate_from_the_numerical_guard() -> None:
    environment = TorchVectorEnvironment(1, level=2, arena="legacy", seed=11)
    guarded = PpoTrainer(
        environment,
        seed=11,
        config=PpoConfig(rollout_samples=1, epochs=1, minibatch_size=1),
    )
    floored = PpoTrainer(
        TorchVectorEnvironment(1, level=2, arena="legacy", seed=11),
        seed=11,
        config=PpoConfig(
            rollout_samples=1,
            epochs=1,
            minibatch_size=1,
            training_exploration_sigma_floor=0.1,
        ),
    )

    with torch.no_grad():
        guarded.model.log_standard_deviation.fill_(-20)
        floored.model.log_standard_deviation.fill_(-20)
        guarded._clamp_exploration_scale()
        floored._clamp_exploration_scale()

    assert guarded.model.log_standard_deviation.tolist() == pytest.approx([-12, -12])
    assert floored.model.log_standard_deviation.tolist() == pytest.approx(
        [math.log(0.1), math.log(0.1)]
    )


@pytest.mark.parametrize("floor", [-0.1, 1.1])
def test_training_exploration_floor_rejects_invalid_values(floor: float) -> None:
    with pytest.raises(ValueError, match="between 0 and 1"):
        PpoTrainer(
            TorchVectorEnvironment(1, level=2, arena="legacy", seed=11),
            seed=11,
            config=PpoConfig(
                rollout_samples=1,
                epochs=1,
                minibatch_size=1,
                training_exploration_sigma_floor=floor,
            ),
        )


def test_truncation_bootstraps_value_but_cuts_the_gae_trace() -> None:
    environment = TorchVectorEnvironment(1, level=2, arena="legacyWide", seed=11)
    trainer = PpoTrainer(
        environment,
        seed=11,
        config=PpoConfig(rollout_samples=1, epochs=1, minibatch_size=1),
    )
    base = {
        "rewards": torch.tensor([[1.0]]),
        "values": torch.tensor([[2.0]]),
        "next_values": torch.tensor([[5.0]]),
        "truncated": torch.tensor([[True]]),
    }
    _, truncated_returns = trainer._advantages_and_returns(
        {**base, "terminated": torch.tensor([[False]])}
    )
    _, terminated_returns = trainer._advantages_and_returns(
        {
            **base,
            "terminated": torch.tensor([[True]]),
            "truncated": torch.tensor([[False]]),
        }
    )

    assert float(truncated_returns[0, 0]) == pytest.approx(1 + 0.99 * 5)
    assert float(terminated_returns[0, 0]) == pytest.approx(1)


def test_deterministic_evaluation_uses_the_same_seeded_suite_for_every_vector_width() -> None:
    config = PpoConfig(rollout_samples=8, epochs=1, minibatch_size=8)
    narrow = PpoTrainer(
        TorchVectorEnvironment(1, level=2, arena="legacy", seed=17),
        seed=29,
        config=config,
    )
    wide = PpoTrainer(
        TorchVectorEnvironment(8, level=2, arena="legacy", seed=17),
        seed=29,
        config=config,
    )

    assert narrow.deterministic_evaluation(episodes=4, seed=60_000) == (
        wide.deterministic_evaluation(episodes=4, seed=60_000)
    )


def test_deterministic_evaluation_reports_complete_end_reason_counts() -> None:
    environment = TorchVectorEnvironment(4, level=2, arena="legacy", seed=17)
    trainer = PpoTrainer(
        environment,
        seed=17,
        config=PpoConfig(rollout_samples=128, epochs=1, minibatch_size=64),
    )
    trainer.train_samples(128)
    evaluation = trainer.deterministic_evaluation(episodes=4, seed=88)
    assert evaluation["episodes"] == 4
    assert 0 <= evaluation["success_rate"] <= 1
    assert math.isfinite(evaluation["mean_return"])
    assert 0 <= evaluation["action_component_saturation_rate"] <= 1
    assert sum(evaluation["end_reasons"].values()) == 4
    assert sum(evaluation["collision_reasons"].values()) == evaluation["end_reasons"]["collision"]


def test_collision_kind_distinguishes_static_and_moving_contacts_without_changing_reason() -> None:
    static = TorchVectorEnvironment(1, level=4, arena="standard", seed=17)
    static.set_explicit_state(
        0,
        {
            "x": 0.105,
            "y": 1.5,
            "heading": 0,
            "goalX": 5,
            "goalY": 1.5,
            "steps": 0,
            "elapsed": 0,
            "lastLinear": 0,
            "lastAngular": 0,
        },
    )
    _, reward, terminated, _, static_info = static.step(torch.zeros((1, 2)))
    assert bool(terminated[0])
    assert static_info["reason"] == ["collision"]
    assert static_info["collision_kind"] == ["static"]
    assert float(reward[0]) == pytest.approx(-12.012)

    moving = TorchVectorEnvironment(1, level=4, arena="standard", seed=17)
    obstacle = next(item for item in moving._base_obstacles if item.get("moving", False))
    moving.set_explicit_state(
        0,
        {
            "x": obstacle["x"] + obstacle["width"] / 2,
            "y": obstacle["y"] + obstacle["height"] / 2,
            "heading": 0,
            "goalX": 5,
            "goalY": 1.5,
            "steps": 0,
            "elapsed": 0,
            "lastLinear": 0,
            "lastAngular": 0,
        },
    )
    _, _, terminated, _, moving_info = moving.step(torch.zeros((1, 2)))
    assert bool(terminated[0])
    assert moving_info["reason"] == ["collision"]
    assert moving_info["collision_kind"] == ["moving"]


@pytest.mark.parametrize(
    ("target_kl", "expected_epochs", "early_stopped"),
    [(0.0, 3, False), (1_000.0, 3, False), (1e-12, 1, True)],
)
def test_target_kl_stops_only_after_a_complete_epoch(
    target_kl: float, expected_epochs: int, early_stopped: bool
) -> None:
    trainer = PpoTrainer(
        TorchVectorEnvironment(4, level=2, arena="legacy", seed=31),
        seed=31,
        config=PpoConfig(
            rollout_samples=64,
            minibatch_size=16,
            epochs=3,
            target_kl=target_kl,
        ),
    )
    rollout, _ = trainer._collect_rollout()
    metrics = trainer._update(rollout)

    assert metrics["configured_epochs"] == 3
    assert metrics["executed_epochs"] == expected_epochs
    assert metrics["early_stopped"] is early_stopped


def test_target_kl_does_not_report_a_stop_after_the_final_epoch() -> None:
    trainer = PpoTrainer(
        TorchVectorEnvironment(4, level=2, arena="legacy", seed=37),
        seed=37,
        config=PpoConfig(
            rollout_samples=64,
            minibatch_size=16,
            epochs=1,
            target_kl=1e-12,
        ),
    )
    rollout, _ = trainer._collect_rollout()

    metrics = trainer._update(rollout)

    assert metrics["configured_epochs"] == 1
    assert metrics["executed_epochs"] == 1
    assert metrics["target_kl"] == 1e-12
    assert metrics["early_stopped"] is False
