"""Run one CUDA benchmark and attach per-process NVIDIA utilization samples."""

from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _percentile(values: list[int], percentile: float) -> int | None:
    if not values:
        return None
    ordered = sorted(values)
    index = max(0, math.ceil(percentile * len(ordered)) - 1)
    return ordered[index]


def _parse_samples(output: str, pid: int) -> list[dict[str, int]]:
    samples: list[dict[str, int]] = []
    for line in output.splitlines():
        if not line or line.startswith("#"):
            continue
        fields = line.split()
        if len(fields) < 11 or fields[1] != str(pid):
            continue
        try:
            samples.append(
                {
                    "sm_percent": int(fields[3]),
                    "memory_percent": int(fields[4]),
                    "framebuffer_mib": int(fields[9]),
                }
            )
        except ValueError:
            continue
    return samples


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--result", type=Path, required=True)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    arguments = parser.parse_args()
    command = arguments.command
    if command and command[0] == "--":
        command = command[1:]
    if not command:
        raise SystemExit("A benchmark command is required after --")

    environment = os.environ.copy()
    current_pythonpath = environment.get("PYTHONPATH")
    environment["PYTHONPATH"] = (
        f"{ROOT / 'src'}{os.pathsep}{current_pythonpath}"
        if current_pythonpath
        else str(ROOT / "src")
    )
    child = subprocess.Popen(
        command,
        cwd=ROOT,
        env=environment,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    monitor = subprocess.Popen(
        ["nvidia-smi", "pmon", "-s", "um", "-d", "1"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    stdout, stderr = child.communicate()
    monitor.terminate()
    monitor_stdout, monitor_stderr = monitor.communicate(timeout=5)
    sys.stdout.write(stdout)
    sys.stderr.write(stderr)
    if child.returncode:
        raise SystemExit(child.returncode)
    if monitor.returncode not in (0, -15):
        raise RuntimeError(f"nvidia-smi pmon failed: {monitor_stderr.strip()}")

    samples = _parse_samples(monitor_stdout, child.pid)
    if not samples:
        raise RuntimeError("nvidia-smi pmon returned no samples for the benchmark process")
    sm = [sample["sm_percent"] for sample in samples]
    memory = [sample["memory_percent"] for sample in samples]
    framebuffer = [sample["framebuffer_mib"] for sample in samples]
    result = json.loads(arguments.result.read_text(encoding="utf-8"))
    result["gpu_monitor"] = {
        "source": "nvidia-smi pmon -s um -d 1",
        "samples": len(samples),
        "sm_percent_mean": sum(sm) / len(sm),
        "sm_percent_p95": _percentile(sm, 0.95),
        "sm_percent_maximum": max(sm),
        "memory_percent_mean": sum(memory) / len(memory),
        "memory_percent_maximum": max(memory),
        "framebuffer_mib_maximum": max(framebuffer),
    }
    arguments.result.write_text(
        f"{json.dumps(result, indent=2, sort_keys=True)}\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
