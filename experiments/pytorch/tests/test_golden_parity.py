from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest
import torch
from gymnasium.utils.env_checker import check_env

from train_a_robot_pytorch.environment import (
    TorchRobotEnvironment,
    TorchVectorEnvironment,
    load_fixture,
)

ROOT = Path(__file__).resolve().parents[1]


def _arena_id(arena: dict[str, float]) -> str:
    for arena_id, candidate in load_fixture()["arenas"].items():
        if candidate == arena:
            return arena_id
    raise AssertionError(f"Golden trace uses an unknown arena: {arena}")


def _assert_numbers(actual: list[float], expected: list[float], *, tolerance: float) -> None:
    assert len(actual) == len(expected)
    assert actual == pytest.approx(expected, abs=tolerance, rel=tolerance)


def _assert_state(actual: dict[str, float | int], expected: dict[str, float | int]) -> None:
    assert actual["steps"] == expected["steps"]
    for key in (
        "x",
        "y",
        "heading",
        "goalX",
        "goalY",
        "elapsed",
        "lastLinear",
        "lastAngular",
    ):
        assert actual[key] == pytest.approx(expected[key], abs=3e-8, rel=3e-8), key


def _assert_frame(actual: dict, expected: dict) -> None:
    for key in ("x", "y", "heading", "goalX", "goalY"):
        assert actual[key] == pytest.approx(expected[key], abs=3e-8, rel=3e-8), key
    _assert_numbers(actual["lidar"], expected["lidar"], tolerance=3e-8)
    assert len(actual["obstacles"]) == len(expected["obstacles"])
    for actual_obstacle, expected_obstacle in zip(
        actual["obstacles"], expected["obstacles"], strict=True
    ):
        for key in ("x", "y", "width", "height"):
            assert actual_obstacle[key] == pytest.approx(
                expected_obstacle[key], abs=3e-8, rel=3e-8
            ), key


def test_exported_scenarios_are_current(tmp_path: Path) -> None:
    regenerated = tmp_path / "golden.json"
    subprocess.run(
        [
            "node",
            "--experimental-strip-types",
            "tools/generate_golden.ts",
            str(regenerated),
        ],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    fresh = json.loads(regenerated.read_text(encoding="utf-8"))
    committed = load_fixture()
    assert fresh["contract"] == committed["contract"]
    assert fresh["arenas"] == committed["arenas"]
    assert fresh["scenarios"] == committed["scenarios"]
    assert fresh["cases"] == committed["cases"]


@pytest.mark.parametrize("case", load_fixture()["cases"], ids=lambda case: case["name"])
def test_python_environment_matches_typescript_golden_trace(case: dict) -> None:
    environment = TorchVectorEnvironment(
        1,
        level=case["lesson"],
        arena=_arena_id(case["arena"]),
        dtype=torch.float64,
        seed=99,
    )
    environment.set_explicit_state(0, case["initial"])
    expected_initial = case["trace"][0]
    _assert_state(environment.state(0), expected_initial["state"])
    _assert_numbers(
        environment.observe()[0].tolist(), expected_initial["observation"], tolerance=3e-8
    )
    _assert_frame(environment.frame(0), expected_initial["frame"])

    for action, expected in zip(case["actions"], case["trace"][1:], strict=False):
        observation, reward, terminated, truncated, info = environment.step(
            torch.tensor([action], dtype=torch.float64)
        )
        _assert_state(environment.state(0), expected["state"])
        _assert_numbers(observation[0].tolist(), expected["observation"], tolerance=3e-8)
        _assert_frame(environment.frame(0), expected["frame"])
        assert float(reward[0]) == pytest.approx(expected["reward"], abs=3e-8, rel=3e-8)
        assert bool(terminated[0] | truncated[0]) is expected["done"]
        assert bool(info["success"][0]) is expected["success"]
        assert info["reason"][0] == expected["reason"]
        if expected["done"]:
            break


@pytest.mark.parametrize("arena", ["legacy", "legacyWide", "compact", "standard"])
@pytest.mark.parametrize("level", [2, 4])
def test_arena_presets_spawn_valid_finite_batches(arena: str, level: int) -> None:
    environment = TorchVectorEnvironment(16, level=level, arena=arena, seed=77)
    observation = environment.observe()
    assert observation.shape == (16, 66)
    assert torch.isfinite(observation).all()
    assert (observation[:, :60] >= 0).all()
    assert (observation[:, :60] <= 1).all()


def test_single_environment_obeys_gymnasium_contract() -> None:
    check_env(TorchRobotEnvironment(level=2, arena="legacyWide", seed=7), skip_render_check=True)
