"""Command-line entry point for reproducible local reference experiments."""

from __future__ import annotations

import argparse
import json
import os
import platform
import resource
from dataclasses import asdict
from pathlib import Path
from typing import Any

import torch

from .environment import TorchVectorEnvironment, arena_ids
from .ppo import PpoConfig, PpoTrainer, RolloutProfile


def _hardware() -> dict[str, Any]:
    cuda_available = torch.cuda.is_available()
    cuda_properties = torch.cuda.get_device_properties(0) if cuda_available else None
    return {
        "platform": platform.platform(),
        "python": platform.python_version(),
        "torch": torch.__version__,
        "torch_cuda_build": torch.version.cuda,
        "cuda_available": cuda_available,
        "cuda_device": torch.cuda.get_device_name(0) if cuda_available else None,
        "cuda_total_memory_mib": (
            cuda_properties.total_memory / 1_048_576 if cuda_properties else None
        ),
        "cpu_count": os.cpu_count(),
        "torch_threads": torch.get_num_threads(),
    }


def _rss_mib() -> float:
    # Linux reports KiB here. The harness is deliberately local/Linux-only.
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1_024


def _device(name: str) -> torch.device:
    if name == "auto":
        return torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
    if name == "cuda" and not torch.cuda.is_available():
        raise SystemExit(
            "CUDA was requested but torch.cuda.is_available() is false. "
            "Use --device cpu; do not treat this run as a CUDA result."
        )
    return torch.device("cuda:0" if name == "cuda" else name)


def _cuda_memory(device: torch.device) -> dict[str, float] | None:
    if device.type != "cuda":
        return None
    torch.cuda.synchronize(device)
    return {
        "allocated_mib": torch.cuda.memory_allocated(device) / 1_048_576,
        "reserved_mib": torch.cuda.memory_reserved(device) / 1_048_576,
        "maximum_allocated_mib": torch.cuda.max_memory_allocated(device) / 1_048_576,
        "maximum_reserved_mib": torch.cuda.max_memory_reserved(device) / 1_048_576,
    }


def _config(arguments: argparse.Namespace) -> PpoConfig:
    return PpoConfig(
        learning_rate=arguments.learning_rate,
        rollout_samples=arguments.rollout_samples,
        minibatch_size=arguments.minibatch_size,
        epochs=arguments.epochs,
        hidden_size=arguments.hidden_size,
        hidden_depth=arguments.hidden_depth,
        max_gradient_norm=arguments.max_gradient_norm,
        target_kl=arguments.target_kl,
        training_exploration_sigma_floor=arguments.training_exploration_sigma_floor,
    )


def _trainer(arguments: argparse.Namespace) -> PpoTrainer:
    if arguments.samples % arguments.rollout_samples:
        raise SystemExit("--samples must be divisible by --rollout-samples")
    device = _device(arguments.device)
    if device.type == "cuda":
        if not 0 < arguments.cuda_memory_fraction <= 1:
            raise SystemExit("--cuda-memory-fraction must be greater than 0 and at most 1")
        torch.cuda.set_per_process_memory_fraction(arguments.cuda_memory_fraction, device)
        torch.cuda.reset_peak_memory_stats(device)
    environment = TorchVectorEnvironment(
        arguments.environments,
        level=arguments.level,
        arena=arguments.arena,
        device=device,
        dtype=torch.float32,
        seed=arguments.seed,
        lidar_frame_count=arguments.lidar_frame_count,
    )
    return PpoTrainer(environment, config=_config(arguments), seed=arguments.seed)


def _common_result(arguments: argparse.Namespace, trainer: PpoTrainer) -> dict[str, Any]:
    actor_parameters = sum(parameter.numel() for parameter in trainer.model.actor.parameters())
    critic_parameters = sum(
        parameter.numel() for parameter in trainer.model.critic.parameters()
    )
    exploration_parameters = trainer.model.log_standard_deviation.numel()
    return {
        "level": arguments.level,
        "arena": arguments.arena,
        "seed": arguments.seed,
        "device": str(trainer.environment.device),
        "cuda_memory_fraction": (
            arguments.cuda_memory_fraction
            if trainer.environment.device.type == "cuda"
            else None
        ),
        "environments": arguments.environments,
        "samples": arguments.samples,
        "environment_features": {
            "time_remaining_observation": trainer.environment.include_time_remaining,
            "lidar_frame_count": trainer.environment.lidar_frame_count,
            "lidar_frame_order": "newest-first",
        },
        "config": asdict(trainer.config),
        "parameters": {
            "actor": actor_parameters,
            "critic": critic_parameters,
            "exploration": exploration_parameters,
            "total": actor_parameters + critic_parameters + exploration_parameters,
        },
        "hardware": _hardware(),
    }


def _write_result(result: dict[str, Any], output: str | None) -> None:
    encoded = json.dumps(result, indent=2, sort_keys=True)
    if output:
        destination = Path(output)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(f"{encoded}\n", encoding="utf-8")
    print(encoded)


def _benchmark(arguments: argparse.Namespace) -> dict[str, Any]:
    trainer = _trainer(arguments)
    memory_before = _rss_mib()
    profile = trainer.train_samples(arguments.samples)
    result = _common_result(arguments, trainer)
    result.update(
        {
            "kind": "throughput",
            "profile": profile.to_dict(),
            "memory": {
                "maximum_rss_before_mib": memory_before,
                "maximum_rss_after_mib": _rss_mib(),
                "cuda_allocator": _cuda_memory(trainer.environment.device),
            },
            "last_update": trainer.update_metrics[-1] if trainer.update_metrics else None,
        }
    )
    return result


def _success_auc(checkpoints: list[dict[str, Any]]) -> float:
    if len(checkpoints) < 2:
        return checkpoints[0]["success_rate"] if checkpoints else 0
    area = 0.0
    for first, second in zip(checkpoints[:-1], checkpoints[1:], strict=True):
        width = second["samples"] - first["samples"]
        area += width * (first["success_rate"] + second["success_rate"]) / 2
    return area / max(checkpoints[-1]["samples"] - checkpoints[0]["samples"], 1)


def _evaluation_checkpoint(
    trainer: PpoTrainer,
    *,
    samples: int,
    episodes: int,
    seed: int,
) -> dict[str, Any]:
    return {
        "samples": samples,
        **trainer.exploration_metrics(),
        **trainer.deterministic_evaluation(episodes=episodes, seed=seed),
    }


def _train(arguments: argparse.Namespace) -> dict[str, Any]:
    trainer = _trainer(arguments)
    if arguments.eval_interval % arguments.rollout_samples:
        raise SystemExit("--eval-interval must be divisible by --rollout-samples")
    evaluation_seed = (
        arguments.eval_seed if arguments.eval_seed is not None else arguments.seed + 50_000
    )
    checkpoints = [
        _evaluation_checkpoint(
            trainer,
            samples=0,
            episodes=arguments.eval_episodes,
            seed=evaluation_seed,
        )
    ]
    aggregate_profile = RolloutProfile()
    trained = 0
    while trained < arguments.samples:
        interval = min(arguments.eval_interval, arguments.samples - trained)
        profile = trainer.train_samples(interval)
        aggregate_profile.samples += profile.samples
        aggregate_profile.policy_seconds += profile.policy_seconds
        aggregate_profile.environment_seconds += profile.environment_seconds
        aggregate_profile.update_seconds += profile.update_seconds
        aggregate_profile.elapsed_seconds += profile.elapsed_seconds
        trained += profile.samples
        checkpoints.append(
            _evaluation_checkpoint(
                trainer,
                samples=trained,
                episodes=arguments.eval_episodes,
                seed=evaluation_seed,
            )
        )
    reason_counts = {
        reason: trainer.completed_reasons.count(reason)
        for reason in ("goal", "collision", "timeout")
    }
    result = _common_result(arguments, trainer)
    result.update(
        {
            "kind": "learning",
            "profile": aggregate_profile.to_dict(),
            "evaluation_checkpoints": checkpoints,
            "success_auc": _success_auc(checkpoints),
            "training_episodes": len(trainer.completed_returns),
            "training_success_rate": sum(trainer.completed_successes)
            / max(len(trainer.completed_successes), 1),
            "training_action_component_saturation_rate": (
                trainer.training_action_component_saturation_rate
            ),
            "training_mean_return": sum(trainer.completed_returns)
            / max(len(trainer.completed_returns), 1),
            "training_end_reasons": reason_counts,
            "last_update": trainer.update_metrics[-1] if trainer.update_metrics else None,
            "memory": {
                "maximum_rss_mib": _rss_mib(),
                "cuda_allocator": _cuda_memory(trainer.environment.device),
            },
            "evaluation_seed": evaluation_seed,
        }
    )
    return result


def _parity(arguments: argparse.Namespace) -> dict[str, Any]:
    if not torch.cuda.is_available():
        raise SystemExit("CUDA parity was requested but torch.cuda.is_available() is false")
    if not 0 < arguments.cuda_memory_fraction <= 1:
        raise SystemExit("--cuda-memory-fraction must be greater than 0 and at most 1")
    cuda = torch.device("cuda:0")
    torch.cuda.set_per_process_memory_fraction(arguments.cuda_memory_fraction, cuda)
    torch.cuda.reset_peak_memory_stats(cuda)
    cpu_environment = TorchVectorEnvironment(
        arguments.environments,
        level=arguments.level,
        arena=arguments.arena,
        device="cpu",
        dtype=torch.float32,
        seed=arguments.seed,
    )
    cuda_environment = TorchVectorEnvironment(
        arguments.environments,
        level=arguments.level,
        arena=arguments.arena,
        device=cuda,
        dtype=torch.float32,
        seed=arguments.seed,
    )
    generator = torch.Generator(device="cpu").manual_seed(arguments.seed + 91_337)
    maximum_observation_error = 0.0
    maximum_reward_error = 0.0
    discrete_mismatches = 0
    completed_episodes = 0
    for _ in range(arguments.steps):
        action = torch.randn(
            (arguments.environments, 2), generator=generator, dtype=torch.float32
        )
        cpu_result = cpu_environment.step(action)
        cuda_result = cuda_environment.step(action.to(cuda))
        cuda_observation = cuda_result[0].cpu()
        cuda_reward = cuda_result[1].cpu()
        maximum_observation_error = max(
            maximum_observation_error,
            float(torch.max(torch.abs(cpu_result[0] - cuda_observation))),
        )
        maximum_reward_error = max(
            maximum_reward_error,
            float(torch.max(torch.abs(cpu_result[1] - cuda_reward))),
        )
        for cpu_value, cuda_value in zip(cpu_result[2:4], cuda_result[2:4], strict=True):
            discrete_mismatches += int(torch.count_nonzero(cpu_value != cuda_value.cpu()))
        discrete_mismatches += sum(
            cpu_reason != cuda_reason
            for cpu_reason, cuda_reason in zip(
                cpu_result[4]["reason"], cuda_result[4]["reason"], strict=True
            )
        )
        done = cpu_result[2] | cpu_result[3]
        completed_episodes += int(torch.count_nonzero(done))
        if done.any():
            indices = torch.nonzero(done, as_tuple=False).flatten()
            cpu_environment.reset(indices)
            cuda_environment.reset(indices.to(cuda))
    observation_tolerance = 5e-5
    reward_tolerance = 1e-4
    return {
        "kind": "cpu_cuda_environment_parity",
        "level": arguments.level,
        "arena": arguments.arena,
        "seed": arguments.seed,
        "environments": arguments.environments,
        "steps_per_environment": arguments.steps,
        "transitions": arguments.environments * arguments.steps,
        "completed_episodes": completed_episodes,
        "observation_tolerance": observation_tolerance,
        "reward_tolerance": reward_tolerance,
        "maximum_observation_error": maximum_observation_error,
        "maximum_reward_error": maximum_reward_error,
        "discrete_mismatches": discrete_mismatches,
        "passed": (
            maximum_observation_error <= observation_tolerance
            and maximum_reward_error <= reward_tolerance
            and discrete_mismatches == 0
        ),
        "hardware": _hardware(),
        "memory": {"cuda_allocator": _cuda_memory(cuda)},
    }


def _add_training_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--level", type=int, choices=(2, 4), default=2)
    parser.add_argument("--arena", choices=arena_ids(), default="standard")
    parser.add_argument("--device", choices=("auto", "cpu", "cuda"), default="auto")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--samples", type=int, default=8_192)
    parser.add_argument("--environments", type=int, default=8)
    parser.add_argument("--rollout-samples", type=int, default=512)
    parser.add_argument("--minibatch-size", type=int, default=64)
    parser.add_argument("--epochs", type=int, default=4)
    parser.add_argument("--hidden-size", type=int, default=32)
    parser.add_argument("--hidden-depth", type=int, default=2)
    parser.add_argument("--learning-rate", type=float, default=3e-4)
    parser.add_argument("--max-gradient-norm", type=float, default=0.5)
    parser.add_argument("--target-kl", type=float, default=0.0)
    parser.add_argument("--training-exploration-sigma-floor", type=float, default=0.0)
    parser.add_argument("--lidar-frame-count", type=int, choices=(1, 2), default=1)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument(
        "--cuda-memory-fraction",
        type=float,
        default=0.2,
        help="Maximum share of visible device memory available to the PyTorch allocator",
    )
    parser.add_argument("--output")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    subparsers.add_parser("info", help="Report PyTorch CPU/CUDA availability")
    benchmark = subparsers.add_parser("benchmark", help="Profile PPO throughput")
    _add_training_arguments(benchmark)
    train = subparsers.add_parser("train", help="Run a deterministic learning sanity experiment")
    _add_training_arguments(train)
    train.add_argument("--eval-interval", type=int, default=8_192)
    train.add_argument("--eval-episodes", type=int, default=32)
    train.add_argument("--eval-seed", type=int)
    parity = subparsers.add_parser(
        "parity", help="Compare deterministic CPU and CUDA environment traces"
    )
    parity.add_argument("--level", type=int, choices=(2, 4), default=2)
    parity.add_argument("--arena", choices=arena_ids(), default="standard")
    parity.add_argument("--seed", type=int, default=1)
    parity.add_argument("--environments", type=int, default=8)
    parity.add_argument("--steps", type=int, default=32)
    parity.add_argument("--cuda-memory-fraction", type=float, default=0.2)
    parity.add_argument("--output")
    return parser


def main() -> None:
    arguments = build_parser().parse_args()
    if arguments.command == "info":
        _write_result({"kind": "hardware", "hardware": _hardware()}, None)
        return
    if arguments.command == "parity":
        _write_result(_parity(arguments), arguments.output)
        return
    torch.set_num_threads(arguments.threads)
    result = _benchmark(arguments) if arguments.command == "benchmark" else _train(arguments)
    _write_result(result, arguments.output)


if __name__ == "__main__":
    main()
