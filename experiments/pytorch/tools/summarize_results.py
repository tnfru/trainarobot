"""Combine committed raw measurements into a compact machine-readable summary."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "results"


def load(name: str) -> dict:
    return json.loads((RESULTS / name).read_text(encoding="utf-8"))


levels = {}
for level in (2, 4):
    js = load(f"js-profile-l{level}.json")
    matched = load(f"pytorch-cpu-matched-l{level}.json")
    batched = load(f"pytorch-cpu-batched-l{level}.json")
    throughput = load(f"pytorch-cpu-throughput-l{level}.json")
    learning = load(f"pytorch-learning-l{level}-seed29.json")
    js_rate = js["stepsPerSecond"]
    matched_rate = matched["profile"]["steps_per_second"]
    batched_rate = batched["profile"]["steps_per_second"]
    throughput_rate = throughput["profile"]["steps_per_second"]
    levels[str(level)] = {
        "javascript": {
            "steps_per_second": js_rate,
            "environment_share": js["share"]["environment"],
            "update_share": js["share"]["update"],
        },
        "pytorch_matched": {
            "steps_per_second": matched_rate,
            "speedup_over_javascript": matched_rate / js_rate,
            "environments": matched["environments"],
            "rollout_samples": matched["config"]["rollout_samples"],
            "minibatch_size": matched["config"]["minibatch_size"],
        },
        "pytorch_vector_batched": {
            "steps_per_second": batched_rate,
            "rollout_steps_per_second": batched["profile"]["rollout_steps_per_second"],
            "speedup_over_javascript": batched_rate / js_rate,
            "environments": batched["environments"],
            "rollout_samples": batched["config"]["rollout_samples"],
            "minibatch_size": batched["config"]["minibatch_size"],
        },
        "pytorch_throughput_configuration": {
            "warning": "The larger minibatch changes PPO optimization and is not apples-to-apples.",
            "steps_per_second": throughput_rate,
            "rollout_steps_per_second": throughput["profile"]["rollout_steps_per_second"],
            "speedup_over_javascript": throughput_rate / js_rate,
            "environments": throughput["environments"],
            "rollout_samples": throughput["config"]["rollout_samples"],
            "minibatch_size": throughput["config"]["minibatch_size"],
        },
        "learning_sanity_seed_29": {
            "samples": learning["samples"],
            "success_auc": learning["success_auc"],
            "final_evaluation": learning["evaluation_checkpoints"][-1],
            "last_update": learning["last_update"],
        },
    }


def throughput_comparison(level: int, geometry: str) -> dict:
    cpu = load(f"controlled-cpu-{geometry}-l{level}.json")
    cuda = load(f"controlled-cuda-{geometry}-l{level}.json")

    def measurement(result: dict) -> dict:
        allocator = result["memory"].get("cuda_allocator")
        return {
            "wall_seconds": result["profile"]["elapsed_seconds"],
            "steps_per_second": result["profile"]["steps_per_second"],
            "update_seconds": result["profile"]["update_seconds"],
            "maximum_cuda_allocated_mib": (
                allocator["maximum_allocated_mib"] if allocator else None
            ),
            "maximum_cuda_reserved_mib": (
                allocator["maximum_reserved_mib"] if allocator else None
            ),
        }

    return {
        "environments": cpu["environments"],
        "rollout_samples": cpu["config"]["rollout_samples"],
        "minibatch_size": cpu["config"]["minibatch_size"],
        "cpu": measurement(cpu),
        "cuda": measurement(cuda),
        "cuda_speed_ratio": (
            cuda["profile"]["steps_per_second"] / cpu["profile"]["steps_per_second"]
        ),
    }


def learning_comparison(level: int, geometry: str) -> dict:
    cpu = load(f"controlled-learning-cpu-{geometry}-l{level}.json")
    cuda = load(f"controlled-learning-cuda-{geometry}-l{level}.json")

    def measurement(result: dict) -> dict:
        final = result["evaluation_checkpoints"][-1]
        return {
            "steps_per_second": result["profile"]["steps_per_second"],
            "success_auc": result["success_auc"],
            "final_success_rate": final["success_rate"],
            "final_mean_return": final["mean_return"],
            "final_end_reasons": final["end_reasons"],
        }

    return {
        "samples": cpu["samples"],
        "evaluation_episodes": cpu["evaluation_checkpoints"][-1]["episodes"],
        "cpu": measurement(cpu),
        "cuda": measurement(cuda),
        "final_success_rate_delta_cuda_minus_cpu": (
            cuda["evaluation_checkpoints"][-1]["success_rate"]
            - cpu["evaluation_checkpoints"][-1]["success_rate"]
        ),
    }


cuda_comparison = {}
parity = {}
for level in (2, 4):
    cuda_comparison[str(level)] = {
        "throughput": {
            "matched_8_env_512_rollout": throughput_comparison(level, "matched"),
            "batched_128_env_4096_rollout": throughput_comparison(level, "batched"),
        },
        "learning_sanity_seed_29": {
            "matched_8_env_512_rollout": learning_comparison(level, "matched"),
            "batched_128_env_4096_rollout": learning_comparison(level, "batched"),
        },
    }
    parity[str(level)] = load(f"cpu-cuda-parity-l{level}.json")


def crossover_throughput(size: int, depth: int, geometry: str) -> dict:
    cpu = load(f"crossover-cpu-l2-h{size}d{depth}-{geometry}.json")
    cuda = load(f"crossover-cuda-l2-h{size}d{depth}-{geometry}.json")

    def measurement(result: dict) -> dict:
        return {
            "wall_seconds": result["profile"]["wall_seconds"],
            "rollout_seconds": result["profile"]["rollout_seconds"],
            "update_seconds": result["profile"]["update_seconds"],
            "steps_per_second": result["profile"]["steps_per_second"],
        }

    allocator = cuda["memory"]["cuda_allocator"]
    return {
        "parameters": cpu["parameters"],
        "environments": cpu["environments"],
        "rollout_samples": cpu["config"]["rollout_samples"],
        "minibatch_size": cpu["config"]["minibatch_size"],
        "cpu": measurement(cpu),
        "cuda": {
            **measurement(cuda),
            "sm_percent_mean": cuda["gpu_monitor"]["sm_percent_mean"],
            "sm_percent_maximum": cuda["gpu_monitor"]["sm_percent_maximum"],
            "process_framebuffer_mib_maximum": cuda["gpu_monitor"][
                "framebuffer_mib_maximum"
            ],
            "allocator_mib_maximum": allocator["maximum_allocated_mib"],
        },
        "cuda_speed_ratio": (
            cuda["profile"]["steps_per_second"] / cpu["profile"]["steps_per_second"]
        ),
    }


def crossover_learning(level: int, size: int, depth: int, geometry: str) -> dict:
    cpu = load(f"crossover-learning-cpu-l{level}-h{size}d{depth}-{geometry}.json")
    cuda = load(f"crossover-learning-cuda-l{level}-h{size}d{depth}-{geometry}.json")

    def measurement(result: dict) -> dict:
        final = result["evaluation_checkpoints"][-1]
        return {
            "steps_per_second": result["profile"]["steps_per_second"],
            "success_auc": result["success_auc"],
            "final_success_rate": final["success_rate"],
            "final_mean_return": final["mean_return"],
            "evaluation_success_rates": [
                checkpoint["success_rate"]
                for checkpoint in result["evaluation_checkpoints"]
            ],
        }

    return {
        "parameters": cpu["parameters"]["total"],
        "samples": cpu["samples"],
        "evaluation_episodes": cpu["evaluation_checkpoints"][-1]["episodes"],
        "cpu": measurement(cpu),
        "cuda": {
            **measurement(cuda),
            "sm_percent_mean": cuda["gpu_monitor"]["sm_percent_mean"],
            "process_framebuffer_mib_maximum": cuda["gpu_monitor"][
                "framebuffer_mib_maximum"
            ],
        },
    }


network_crossover = {
    "protocol": {
        "level": 2,
        "samples": 8192,
        "epochs": 4,
        "minibatch_size": 64,
        "seed": 991,
        "cuda_allocator_fraction_limit": 0.2,
    },
    "throughput": {},
    "learning_sanity_seed_29": {},
}
for size, depth, label in (
    (64, 2, "64x64"),
    (256, 3, "256x256x256"),
    (512, 3, "512x512x512"),
    (1024, 3, "1024x1024x1024"),
):
    network_crossover["throughput"][label] = {
        "matched_8_env_512_rollout": crossover_throughput(size, depth, "matched"),
        "batched_128_env_4096_rollout": crossover_throughput(size, depth, "batched"),
    }
for level in (2, 4):
    network_crossover["learning_sanity_seed_29"][str(level)] = {}
    for size, depth, label in ((64, 2, "64x64"), (512, 3, "512x512x512")):
        network_crossover["learning_sanity_seed_29"][str(level)][label] = {
            "matched_8_env_512_rollout": crossover_learning(
                level, size, depth, "matched"
            ),
            "batched_128_env_4096_rollout": crossover_learning(
                level, size, depth, "batched"
            ),
        }

summary = {
    "schema_version": 1,
    "measurement_note": "Single local runs; rerun before using small differences as evidence.",
    "cuda": {
        "measured": True,
        "official_index": "https://download.pytorch.org/whl/cu130",
        "torch": "2.13.0+cu130",
        "driver": "610.57.04",
        "device": "NVIDIA GeForce RTX 3070",
        "device_memory_mib": 7816.9375,
        "allocator_fraction_limit": 0.2,
        "live_nvidia_smi_observation": {
            "benchmark_process_mib": 222,
            "other_process_mib": 2234,
            "device_free_mib": 4007,
        },
    },
    "cuda_comparison": cuda_comparison,
    "cpu_cuda_environment_parity": parity,
    "network_size_crossover": network_crossover,
    "network_capacity": load("capacity-summary.json"),
    "levels": levels,
}
(RESULTS / "summary.json").write_text(
    f"{json.dumps(summary, indent=2, sort_keys=True)}\n", encoding="utf-8"
)
print(json.dumps(summary, indent=2, sort_keys=True))
