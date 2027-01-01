"""Vectorized PyTorch PPO reference matching the browser's essential defaults."""

from __future__ import annotations

import math
import time
from dataclasses import asdict, dataclass
from typing import Any

import torch
from torch import nn
from torch.distributions import Normal

from .environment import TorchVectorEnvironment


@dataclass(frozen=True)
class PpoConfig:
    learning_rate: float = 3e-4
    exploration_sigma: float = 0.7
    gamma: float = 0.99
    gae_lambda: float = 0.95
    clip_range: float = 0.2
    entropy_coefficient: float = 0.002
    critic_learning_rate_multiplier: float = 7 / 3
    rollout_samples: int = 512
    epochs: int = 4
    minibatch_size: int = 64
    max_gradient_norm: float = 0.5
    target_kl: float = 0.0
    hidden_size: int = 32
    hidden_depth: int = 2
    training_exploration_sigma_floor: float = 0.0


def _dense_network(
    input_size: int, hidden_size: int, hidden_depth: int, output_size: int
) -> nn.Sequential:
    layers: list[nn.Module] = []
    previous_size = input_size
    for _ in range(hidden_depth):
        layer = nn.Linear(previous_size, hidden_size)
        nn.init.xavier_uniform_(layer.weight)
        nn.init.zeros_(layer.bias)
        layers.extend((layer, nn.Tanh()))
        previous_size = hidden_size
    output = nn.Linear(previous_size, output_size)
    nn.init.xavier_uniform_(output.weight)
    nn.init.zeros_(output.bias)
    layers.append(output)
    return nn.Sequential(*layers)


class ActorCritic(nn.Module):
    def __init__(self, observation_size: int, config: PpoConfig) -> None:
        super().__init__()
        self.actor = _dense_network(
            observation_size, config.hidden_size, config.hidden_depth, 2
        )
        self.critic = _dense_network(
            observation_size, config.hidden_size, config.hidden_depth, 1
        )
        initial_log_std = math.log(max(config.exploration_sigma, math.exp(-12)))
        self.log_standard_deviation = nn.Parameter(torch.full((2,), initial_log_std))

    def distribution(self, observation: torch.Tensor) -> Normal:
        mean = self.actor(observation)
        standard_deviation = self.log_standard_deviation.exp().expand_as(mean)
        return Normal(mean, standard_deviation)

    def value(self, observation: torch.Tensor) -> torch.Tensor:
        return self.critic(observation).squeeze(-1)


@dataclass
class RolloutProfile:
    samples: int = 0
    policy_seconds: float = 0
    environment_seconds: float = 0
    update_seconds: float = 0
    elapsed_seconds: float = 0

    @property
    def wall_seconds(self) -> float:
        if self.elapsed_seconds > 0:
            return self.elapsed_seconds
        return self.policy_seconds + self.environment_seconds + self.update_seconds

    def to_dict(self) -> dict[str, float | int]:
        payload = asdict(self)
        rollout_seconds = max(self.wall_seconds - self.update_seconds, 0)
        payload["wall_seconds"] = self.wall_seconds
        payload["rollout_seconds"] = rollout_seconds
        payload["steps_per_second"] = self.samples / max(self.wall_seconds, 1e-12)
        payload["rollout_steps_per_second"] = self.samples / max(rollout_seconds, 1e-12)
        return payload


class PpoTrainer:
    def __init__(
        self,
        environment: TorchVectorEnvironment,
        *,
        config: PpoConfig | None = None,
        seed: int = 1,
    ) -> None:
        self.environment = environment
        self.config = config or PpoConfig()
        if not 0 <= self.config.training_exploration_sigma_floor <= 1:
            raise ValueError("training_exploration_sigma_floor must be between 0 and 1")
        if not math.isfinite(self.config.target_kl) or self.config.target_kl < 0:
            raise ValueError("target_kl must be finite and at least 0")
        if self.config.rollout_samples < environment.num_envs:
            raise ValueError("rollout_samples must be at least num_envs")
        if self.config.rollout_samples % environment.num_envs:
            raise ValueError("rollout_samples must be divisible by num_envs")
        torch.manual_seed(seed)
        if environment.device.type == "cuda":
            torch.cuda.manual_seed_all(seed)
        self.model = ActorCritic(environment.observation_size, self.config).to(
            device=environment.device, dtype=torch.float32
        )
        self.actor_optimizer = torch.optim.Adam(
            [*self.model.actor.parameters(), self.model.log_standard_deviation],
            lr=self.config.learning_rate,
        )
        self.critic_optimizer = torch.optim.Adam(
            self.model.critic.parameters(),
            lr=self.config.learning_rate * self.config.critic_learning_rate_multiplier,
        )
        self.observation = environment.observe().to(torch.float32)
        self.updates = 0
        self.total_samples = 0
        self.completed_returns: list[float] = []
        self.completed_successes: list[bool] = []
        self.completed_reasons: list[str] = []
        self.update_metrics: list[dict[str, float | bool]] = []
        self.sampled_action_components = 0
        self._saturated_action_components = torch.zeros(
            (), device=environment.device, dtype=torch.int64
        )
        self._episode_returns = torch.zeros(
            environment.num_envs, device=environment.device, dtype=torch.float32
        )

    def train_samples(self, sample_budget: int) -> RolloutProfile:
        samples_per_rollout = self.config.rollout_samples
        rollout_count = math.ceil(sample_budget / samples_per_rollout)
        profile = RolloutProfile()
        self._synchronize()
        training_started = time.perf_counter()
        for _ in range(rollout_count):
            rollout, rollout_profile = self._collect_rollout()
            self._synchronize()
            update_started = time.perf_counter()
            self.update_metrics.append(self._update(rollout))
            self._synchronize()
            profile.update_seconds += time.perf_counter() - update_started
            profile.policy_seconds += rollout_profile.policy_seconds
            profile.environment_seconds += rollout_profile.environment_seconds
            profile.samples += rollout_profile.samples
            self.total_samples += rollout_profile.samples
            self.updates += 1
        self._synchronize()
        profile.elapsed_seconds = time.perf_counter() - training_started
        return profile

    def _synchronize(self) -> None:
        if self.environment.device.type == "cuda":
            torch.cuda.synchronize(self.environment.device)

    def _collect_rollout(self) -> tuple[dict[str, torch.Tensor], RolloutProfile]:
        time_steps = self.config.rollout_samples // self.environment.num_envs
        observations = []
        actions = []
        log_probabilities = []
        values = []
        rewards = []
        terminated_flags = []
        truncated_flags = []
        next_values = []
        profile = RolloutProfile(samples=self.config.rollout_samples)

        for _ in range(time_steps):
            policy_started = time.perf_counter()
            with torch.no_grad():
                distribution = self.model.distribution(self.observation)
                action = distribution.sample()
                log_probability = distribution.log_prob(action).sum(dim=1)
                value = self.model.value(self.observation)
                self.sampled_action_components += action.numel()
                self._saturated_action_components += torch.count_nonzero(
                    torch.abs(torch.tanh(action)) >= 0.95
                )
            profile.policy_seconds += time.perf_counter() - policy_started

            environment_started = time.perf_counter()
            next_observation, reward, terminated, truncated, info = self.environment.step(
                action.to(self.environment.dtype)
            )
            done = terminated | truncated
            profile.environment_seconds += time.perf_counter() - environment_started

            policy_started = time.perf_counter()
            next_observation_float = next_observation.to(torch.float32)
            with torch.no_grad():
                next_value = torch.where(
                    terminated,
                    torch.zeros_like(value),
                    self.model.value(next_observation_float),
                )
            profile.policy_seconds += time.perf_counter() - policy_started

            observations.append(self.observation)
            actions.append(action)
            log_probabilities.append(log_probability)
            values.append(value)
            rewards.append(reward.to(torch.float32))
            terminated_flags.append(terminated)
            truncated_flags.append(truncated)
            next_values.append(next_value)
            self._record_completed_episodes(reward, done, info)

            if done.any():
                done_indices = torch.nonzero(done, as_tuple=False).flatten()
                next_observation_float = self.environment.reset(done_indices).to(torch.float32)
            self.observation = next_observation_float

        return (
            {
                "observations": torch.stack(observations),
                "actions": torch.stack(actions),
                "log_probabilities": torch.stack(log_probabilities),
                "values": torch.stack(values),
                "rewards": torch.stack(rewards),
                "terminated": torch.stack(terminated_flags),
                "truncated": torch.stack(truncated_flags),
                "next_values": torch.stack(next_values),
            },
            profile,
        )

    def _record_completed_episodes(
        self, reward: torch.Tensor, done: torch.Tensor, info: dict[str, Any]
    ) -> None:
        self._episode_returns += reward.to(torch.float32)
        for index in torch.nonzero(done, as_tuple=False).flatten().cpu().tolist():
            self.completed_returns.append(float(self._episode_returns[index]))
            self.completed_successes.append(bool(info["success"][index]))
            self.completed_reasons.append(str(info["reason"][index]))
            self._episode_returns[index] = 0

    @property
    def training_action_component_saturation_rate(self) -> float:
        return float(self._saturated_action_components) / max(
            self.sampled_action_components, 1
        )

    def exploration_metrics(self) -> dict[str, list[float]]:
        """Return the policy's current exploration scale without changing state."""
        log_standard_deviation = (
            self.model.log_standard_deviation.detach().to(device="cpu").tolist()
        )
        return {
            "log_standard_deviation": log_standard_deviation,
            "standard_deviation": [math.exp(value) for value in log_standard_deviation],
        }

    def _advantages_and_returns(
        self, rollout: dict[str, torch.Tensor]
    ) -> tuple[torch.Tensor, torch.Tensor]:
        rewards = rollout["rewards"]
        values = rollout["values"]
        terminated = rollout["terminated"]
        truncated = rollout["truncated"]
        next_values = rollout["next_values"]
        advantages = torch.zeros_like(rewards)
        next_advantage = torch.zeros(
            rewards.shape[1], device=rewards.device, dtype=rewards.dtype
        )
        for time_index in range(rewards.shape[0] - 1, -1, -1):
            bootstrap = (~terminated[time_index]).to(rewards.dtype)
            continue_trace = (~(terminated[time_index] | truncated[time_index])).to(
                rewards.dtype
            )
            delta = (
                rewards[time_index]
                + self.config.gamma * next_values[time_index] * bootstrap
                - values[time_index]
            )
            next_advantage = (
                delta
                + self.config.gamma
                * self.config.gae_lambda
                * continue_trace
                * next_advantage
            )
            advantages[time_index] = next_advantage
        returns = advantages + values
        normalized = (advantages - advantages.mean()) / (
            advantages.std(unbiased=False) + 1e-8
        )
        return normalized, returns

    def _update(self, rollout: dict[str, torch.Tensor]) -> dict[str, float | bool]:
        advantages, returns = self._advantages_and_returns(rollout)
        observations = rollout["observations"].flatten(0, 1)
        actions = rollout["actions"].flatten(0, 1)
        old_log_probabilities = rollout["log_probabilities"].flatten().detach()
        flat_advantages = advantages.flatten().detach()
        flat_returns = returns.flatten().detach()
        sample_count = observations.shape[0]
        metric_totals = {
            "actor_loss": 0.0,
            "value_loss": 0.0,
            "entropy": 0.0,
            "approximate_kl": 0.0,
            "clip_fraction": 0.0,
        }
        metric_batches = 0
        executed_epochs = 0
        early_stopped = False
        final_approximate_kl = 0.0

        for _ in range(self.config.epochs):
            indices = torch.randperm(sample_count, device=observations.device)
            for start in range(0, sample_count, self.config.minibatch_size):
                minibatch = indices[start : start + self.config.minibatch_size]
                distribution = self.model.distribution(observations[minibatch])
                new_log_probability = distribution.log_prob(actions[minibatch]).sum(dim=1)
                ratio = torch.exp(
                    torch.clamp(
                        new_log_probability - old_log_probabilities[minibatch], -12, 12
                    )
                )
                advantage = flat_advantages[minibatch]
                clipped_ratio = torch.clamp(
                    ratio, 1 - self.config.clip_range, 1 + self.config.clip_range
                )
                policy_objective = torch.minimum(
                    ratio * advantage, clipped_ratio * advantage
                ).mean()
                entropy = distribution.entropy().sum(dim=1).mean()
                actor_loss = -policy_objective - self.config.entropy_coefficient * entropy
                log_ratio = new_log_probability - old_log_probabilities[minibatch]

                self.actor_optimizer.zero_grad(set_to_none=True)
                actor_loss.backward()
                nn.utils.clip_grad_norm_(
                    [*self.model.actor.parameters(), self.model.log_standard_deviation],
                    self.config.max_gradient_norm,
                )
                self.actor_optimizer.step()

                predicted_value = self.model.value(observations[minibatch])
                critic_loss = 0.5 * torch.square(
                    predicted_value - flat_returns[minibatch]
                ).mean()
                self.critic_optimizer.zero_grad(set_to_none=True)
                critic_loss.backward()
                nn.utils.clip_grad_norm_(
                    self.model.critic.parameters(), self.config.max_gradient_norm
                )
                self.critic_optimizer.step()
                with torch.no_grad():
                    self._clamp_exploration_scale()
                    metric_totals["actor_loss"] += float(actor_loss)
                    metric_totals["value_loss"] += float(critic_loss)
                    metric_totals["entropy"] += float(entropy)
                    approximate_kl = float(((torch.exp(log_ratio) - 1) - log_ratio).mean())
                    metric_totals["approximate_kl"] += approximate_kl
                    metric_totals["clip_fraction"] += float(
                        (torch.abs(ratio - 1) > self.config.clip_range)
                        .to(torch.float32)
                        .mean()
                    )
                    metric_batches += 1
            executed_epochs += 1
            with torch.no_grad():
                updated_log_probabilities = self.model.distribution(observations).log_prob(
                    actions
                ).sum(dim=1)
                epoch_log_ratio = torch.clamp(
                    updated_log_probabilities - old_log_probabilities, -12, 12
                )
                final_approximate_kl = float(
                    ((torch.exp(epoch_log_ratio) - 1) - epoch_log_ratio).mean()
                )
            if (
                self.config.target_kl > 0
                and executed_epochs < self.config.epochs
                and final_approximate_kl > 1.5 * self.config.target_kl
            ):
                early_stopped = True
                break

        return {
            **{key: value / max(metric_batches, 1) for key, value in metric_totals.items()},
            "approximate_kl": final_approximate_kl,
            "configured_epochs": self.config.epochs,
            "executed_epochs": executed_epochs,
            "target_kl": self.config.target_kl,
            "early_stopped": early_stopped,
        }

    def _clamp_exploration_scale(self) -> None:
        minimum_log_std = math.log(
            max(self.config.training_exploration_sigma_floor, math.exp(-12))
        )
        self.model.log_standard_deviation.clamp_(minimum_log_std, 0)

    def deterministic_evaluation(
        self,
        *,
        episodes: int = 64,
        seed: int = 10_000,
    ) -> dict[str, Any]:
        # One sequential environment makes the seeded episode suite independent of
        # policy episode length. A vector evaluator's first N completions select a
        # different set of spawn cases for faster and slower policies.
        evaluation_environments = 1
        evaluation = TorchVectorEnvironment(
            evaluation_environments,
            level=self.environment.level,
            arena=self.environment.arena_id,
            device=self.environment.device,
            dtype=self.environment.dtype,
            seed=seed,
            sparse_reward=self.environment.sparse_reward,
            lidar_rays=self.environment.lidar_rays,
            include_time_remaining=self.environment.include_time_remaining,
            lidar_frame_count=self.environment.lidar_frame_count,
        )
        observation = evaluation.observe().to(torch.float32)
        episode_returns = torch.zeros(
            evaluation_environments, device=self.environment.device
        )
        saturated_action_components = torch.zeros(
            (), device=self.environment.device, dtype=torch.int64
        )
        action_components = 0
        results: list[tuple[float, bool, str, str | None, int]] = []
        while len(results) < episodes:
            with torch.no_grad():
                action = self.model.actor(observation)
                saturated_action_components += torch.count_nonzero(
                    torch.abs(torch.tanh(action)) >= 0.95
                )
                action_components += action.numel()
            next_observation, reward, terminated, truncated, info = evaluation.step(
                action.to(evaluation.dtype)
            )
            done = terminated | truncated
            episode_returns += reward.to(torch.float32)
            for index in torch.nonzero(done, as_tuple=False).flatten().cpu().tolist():
                results.append(
                    (
                        float(episode_returns[index]),
                        bool(info["success"][index]),
                        str(info["reason"][index]),
                        info["collision_kind"][index],
                        int(evaluation.steps[index]),
                    )
                )
                episode_returns[index] = 0
            if done.any():
                next_observation = evaluation.reset(
                    torch.nonzero(done, as_tuple=False).flatten()
                )
            observation = next_observation.to(torch.float32)
        selected = results[:episodes]
        reasons = {reason: sum(item[2] == reason for item in selected) for reason in (
            "goal",
            "collision",
            "timeout",
        )}
        collision_reasons = {
            kind: sum(item[2] == "collision" and item[3] == kind for item in selected)
            for kind in ("static", "moving")
        }
        return {
            "episodes": episodes,
            "success_rate": sum(item[1] for item in selected) / episodes,
            "mean_return": sum(item[0] for item in selected) / episodes,
            "mean_steps": sum(item[4] for item in selected) / episodes,
            "action_component_saturation_rate": float(
                saturated_action_components
            )
            / max(action_components, 1),
            "end_reasons": reasons,
            "collision_reasons": collision_reasons,
        }
