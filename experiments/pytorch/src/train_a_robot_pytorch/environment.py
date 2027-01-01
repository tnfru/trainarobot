"""TurtleBot 3 environment matching the browser simulation contract.

The tensor environment is the fast path used by the reference trainer.  The
single-environment adapter at the bottom exposes the standard Gymnasium API.
Collision candidates use the same continuous conservative subdivision as the
TypeScript implementation; this is deliberately not a fixed-substep physics
approximation.
"""

from __future__ import annotations

import json
import math
import random
from functools import lru_cache
from pathlib import Path
from typing import Any

import gymnasium as gym
import numpy as np
import torch
from gymnasium import spaces
from gymnasium.vector import AutoresetMode, VectorEnv
from gymnasium.vector.utils import batch_space

CONTROL_HZ = 12.5
DELTA_TIME = 1 / CONTROL_HZ
ROBOT_DIAMETER = 0.21
ROBOT_RADIUS = ROBOT_DIAMETER / 2
SPAWN_CLEARANCE = 0.025
MAX_LINEAR_SPEED = 0.22
MAX_ANGULAR_SPEED = 2.84
LIDAR_RANGE = 8.0
GOAL_RADIUS = 0.052
GOAL_REWARD = 18.0
COLLISION_PENALTY = 12.0
LIDAR_RAYS = 60
POLICY_LIDAR_FRAME_COUNTS = (1, 2)
CONTACT_EPSILON = 1e-10
SWEEP_CONTACT_TOLERANCE = 1e-8
DIRECTION_EPSILON = 1e-12
FULL_TURN = math.tau


def _project_root() -> Path:
    return Path(__file__).resolve().parents[2]


@lru_cache(maxsize=1)
def load_fixture() -> dict[str, Any]:
    fixture = _project_root() / "fixtures" / "golden-traces.json"
    return json.loads(fixture.read_text(encoding="utf-8"))


def arena_ids() -> tuple[str, ...]:
    return tuple(load_fixture()["arenas"])


def _wrap_angle_scalar(value: float) -> float:
    return math.atan2(math.sin(value), math.cos(value))


def _wrap_angle(value: torch.Tensor) -> torch.Tensor:
    return torch.atan2(torch.sin(value), torch.cos(value))


def _goal_visible_margin(arena_width: float, arena_height: float) -> float:
    wall_inset = min(arena_width, arena_height) * 0.03
    breathing_room = max(0.03, max(arena_width, arena_height) * 0.025)
    return 0.1 + breathing_room + wall_inset


def _point_in_obstacle(x: float, y: float, obstacle: dict[str, Any], padding: float) -> bool:
    return (
        x >= obstacle["x"] - padding
        and x <= obstacle["x"] + obstacle["width"] + padding
        and y >= obstacle["y"] - padding
        and y <= obstacle["y"] + obstacle["height"] + padding
    )


class TorchVectorEnvironment:
    """Vectorized Torch environment for levels 2 and 4.

    State and ray casting stay on ``device``.  Only broad-phase collision
    candidates enter the scalar reference sweep.  This keeps the common path
    vectorized while preserving the browser's contact semantics.
    """

    observation_size = LIDAR_RAYS + 6
    action_size = 2

    def __init__(
        self,
        num_envs: int,
        *,
        level: int = 2,
        arena: str = "standard",
        device: str | torch.device = "cpu",
        dtype: torch.dtype = torch.float32,
        seed: int = 1,
        sparse_reward: bool = False,
        lidar_rays: int = LIDAR_RAYS,
        include_time_remaining: bool = True,
        lidar_frame_count: int = 1,
    ) -> None:
        if level not in (2, 4):
            raise ValueError(
                "The PyTorch reference path intentionally supports only levels 2 and 4"
            )
        if num_envs < 1:
            raise ValueError("num_envs must be positive")
        if lidar_frame_count not in POLICY_LIDAR_FRAME_COUNTS:
            raise ValueError(
                f"lidar_frame_count must be one of {POLICY_LIDAR_FRAME_COUNTS}"
            )
        fixture = load_fixture()
        if arena not in fixture["arenas"]:
            choices = tuple(fixture["arenas"])
            raise ValueError(f"Unknown arena preset {arena!r}; choose one of {choices}")
        scenario_key = f"{arena}-level-{level}"
        self.num_envs = num_envs
        self.level = level
        self.arena_id = arena
        self.device = torch.device(device)
        self.dtype = dtype
        self.sparse_reward = sparse_reward
        self.lidar_rays = lidar_rays
        self.include_time_remaining = include_time_remaining
        self.lidar_frame_count = lidar_frame_count
        self.observation_size = (
            lidar_rays * lidar_frame_count + 5 + int(include_time_remaining)
        )
        self._scenario = fixture["scenarios"][scenario_key]
        self.arena_width = float(self._scenario["arena"]["widthMeters"])
        self.arena_height = float(self._scenario["arena"]["heightMeters"])
        base_steps = 420 if self.level == 4 else 360
        current_diagonal = math.hypot(self.arena_width, self.arena_height)
        standard_diagonal = math.hypot(6, 3)
        self._maximum_episode_steps = math.ceil(
            base_steps * max(1, current_diagonal / standard_diagonal)
        )
        self._base_obstacles: list[dict[str, Any]] = [
            dict(obstacle) for obstacle in self._scenario["obstacles"]
        ]
        self._build_obstacle_tensors()
        self._rngs = [random.Random(seed + index * 1_000_003) for index in range(num_envs)]
        self.x = torch.zeros(num_envs, device=self.device, dtype=dtype)
        self.y = torch.zeros_like(self.x)
        self.heading = torch.zeros_like(self.x)
        self.goal_x = torch.zeros_like(self.x)
        self.goal_y = torch.zeros_like(self.x)
        self.elapsed = torch.zeros_like(self.x)
        self.last_linear = torch.zeros_like(self.x)
        self.last_angular = torch.zeros_like(self.x)
        self.steps = torch.zeros(num_envs, device=self.device, dtype=torch.int64)
        self._lidar_history = torch.zeros(
            (num_envs, lidar_frame_count, lidar_rays),
            device=self.device,
            dtype=dtype,
        )
        self.reset()

    def _build_obstacle_tensors(self) -> None:
        def values(name: str, fallback: str | float = 0.0) -> list[float]:
            result: list[float] = []
            for obstacle in self._base_obstacles:
                value = obstacle.get(name)
                if value is None and isinstance(fallback, str):
                    value = obstacle[fallback]
                elif value is None:
                    value = fallback
                result.append(float(value))
            return result

        def tensor(values_: list[float]) -> torch.Tensor:
            return torch.tensor(values_, device=self.device, dtype=self.dtype)

        self._obstacle_x = tensor(values("x"))
        self._obstacle_y = tensor(values("y"))
        self._obstacle_width = tensor(values("width"))
        self._obstacle_height = tensor(values("height"))
        self._obstacle_origin_x = tensor(values("originX", "x"))
        self._obstacle_origin_y = tensor(values("originY", "y"))
        self._obstacle_amplitude = tensor(values("amplitude", 0.18))
        self._obstacle_speed = tensor(values("speed", 1.0))
        self._obstacle_phase = tensor(values("phase", 0.0))
        self._obstacle_moving = torch.tensor(
            [bool(obstacle.get("moving", False)) for obstacle in self._base_obstacles],
            device=self.device,
            dtype=torch.bool,
        )
        self._obstacle_horizontal = torch.tensor(
            [obstacle.get("motion") == "horizontal" for obstacle in self._base_obstacles],
            device=self.device,
            dtype=torch.bool,
        )

    @property
    def maximum_episode_steps(self) -> int:
        return self._maximum_episode_steps

    def reset(
        self,
        indices: torch.Tensor | list[int] | None = None,
        *,
        seed: int | None = None,
    ) -> torch.Tensor:
        if indices is None:
            index_list = list(range(self.num_envs))
        elif isinstance(indices, torch.Tensor):
            index_list = indices.detach().cpu().tolist()
        else:
            index_list = list(indices)
        if seed is not None:
            for index in index_list:
                self._rngs[index] = random.Random(seed + index * 1_000_003)
        for index in index_list:
            spawn = self._sample_spawn(self._rngs[index])
            self.x[index] = spawn[0]
            self.y[index] = spawn[1]
            self.goal_x[index] = spawn[2]
            self.goal_y[index] = spawn[3]
            self.heading[index] = spawn[4]
            self.elapsed[index] = 0
            self.last_linear[index] = 0
            self.last_angular[index] = 0
            self.steps[index] = 0
        if index_list:
            lidar = self._scan_lidar()
            index_tensor = torch.tensor(index_list, device=self.device, dtype=torch.int64)
            self._lidar_history[index_tensor] = lidar[index_tensor, None, :].expand(
                -1, self.lidar_frame_count, -1
            )
        return self.observe()

    def set_explicit_state(self, index: int, state: dict[str, Any]) -> None:
        self.x[index] = float(state["x"])
        self.y[index] = float(state["y"])
        self.heading[index] = float(state["heading"])
        self.goal_x[index] = float(state["goalX"])
        self.goal_y[index] = float(state["goalY"])
        self.steps[index] = int(state["steps"])
        self.elapsed[index] = float(state["elapsed"])
        self.last_linear[index] = float(state["lastLinear"])
        self.last_angular[index] = float(state["lastAngular"])
        lidar = self._scan_lidar()[index]
        self._lidar_history[index] = lidar.unsqueeze(0).expand(
            self.lidar_frame_count, -1
        )

    def state(self, index: int) -> dict[str, float | int]:
        return {
            "x": float(self.x[index]),
            "y": float(self.y[index]),
            "heading": float(self.heading[index]),
            "goalX": float(self.goal_x[index]),
            "goalY": float(self.goal_y[index]),
            "steps": int(self.steps[index]),
            "elapsed": float(self.elapsed[index]),
            "lastLinear": float(self.last_linear[index]),
            "lastAngular": float(self.last_angular[index]),
        }

    def obstacles(self) -> torch.Tensor:
        """Return ``[env, obstacle, x/y/width/height]`` at the current time."""
        return self._obstacles_at(self.elapsed)

    def frame(self, index: int) -> dict[str, Any]:
        lidar = self._scan_lidar()[index].detach().cpu().tolist()
        obstacles = self.obstacles()[index].detach().cpu().tolist()
        return {
            "x": float(self.x[index]),
            "y": float(self.y[index]),
            "heading": float(self.heading[index]),
            "goalX": float(self.goal_x[index]),
            "goalY": float(self.goal_y[index]),
            "lidar": lidar,
            "obstacles": [
                {**base, "x": values[0], "y": values[1], "width": values[2], "height": values[3]}
                for base, values in zip(self._base_obstacles, obstacles, strict=True)
            ],
        }

    def observe(self) -> torch.Tensor:
        delta_x = self.goal_x - self.x
        delta_y = self.goal_y - self.y
        distance = torch.hypot(delta_x, delta_y)
        relative_goal = _wrap_angle(torch.atan2(delta_y, delta_x) - self.heading)
        scalars = torch.stack(
            (
                torch.clamp(distance / max(self.arena_width, self.arena_height), max=1),
                torch.sin(relative_goal),
                torch.cos(relative_goal),
                self.last_linear / MAX_LINEAR_SPEED,
                self.last_angular / MAX_ANGULAR_SPEED,
            ),
            dim=1,
        )
        if self.include_time_remaining:
            time_remaining = (
                1 - self.steps.to(self.dtype) / self.maximum_episode_steps
            ).unsqueeze(1)
            scalars = torch.cat((scalars, time_remaining), dim=1)
        return torch.cat((self._lidar_history.flatten(1), scalars), dim=1)

    def step(
        self, raw_action: torch.Tensor
    ) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor, dict[str, Any]]:
        action = torch.as_tensor(raw_action, device=self.device, dtype=self.dtype)
        if action.shape != (self.num_envs, 2):
            expected = (self.num_envs, 2)
            raise ValueError(f"Expected action shape {expected}, got {tuple(action.shape)}")
        old_distance = torch.hypot(self.goal_x - self.x, self.goal_y - self.y)
        first_x = self.x.clone()
        first_y = self.y.clone()
        first_heading = self.heading.clone()
        first_elapsed = self.elapsed.clone()
        linear = torch.tanh(action[:, 0]) * MAX_LINEAR_SPEED
        angular = torch.tanh(action[:, 1]) * MAX_ANGULAR_SPEED
        target_heading = _wrap_angle(first_heading + angular * DELTA_TIME)
        target_x = first_x + torch.cos(target_heading) * linear * DELTA_TIME
        target_y = first_y + torch.sin(target_heading) * linear * DELTA_TIME
        collision_progress = torch.ones(self.num_envs, device=self.device, dtype=self.dtype)
        collision_kinds: list[str | None] = [None] * self.num_envs

        candidates = self._broad_collision_candidates(
            first_x, first_y, first_heading, target_x, target_y, target_heading, first_elapsed
        )
        for index in candidates:
            collision_time = self._first_swept_collision_time_scalar(
                float(first_x[index]),
                float(first_y[index]),
                float(first_heading[index]),
                float(target_x[index]),
                float(target_y[index]),
                float(target_heading[index]),
                float(first_elapsed[index]),
            )
            if collision_time is not None:
                collision_progress[index] = collision_time
                collision_kinds[index] = self._collision_kind_at(
                    first_x=float(first_x[index]),
                    first_y=float(first_y[index]),
                    target_x=float(target_x[index]),
                    target_y=float(target_y[index]),
                    progress=collision_time,
                    first_elapsed=float(first_elapsed[index]),
                )

        collision = collision_progress < 1
        angle_delta = _wrap_angle(target_heading - first_heading)
        self.x = first_x + (target_x - first_x) * collision_progress
        self.y = first_y + (target_y - first_y) * collision_progress
        self.heading = _wrap_angle(first_heading + angle_delta * collision_progress)
        self.elapsed = first_elapsed + DELTA_TIME * collision_progress
        self.last_linear = linear
        self.last_angular = angular
        self.steps += 1

        new_distance = torch.hypot(self.goal_x - self.x, self.goal_y - self.y)
        success = ~collision & (new_distance <= GOAL_RADIUS)
        timeout = self.steps >= self.maximum_episode_steps
        if self.sparse_reward:
            reward = torch.zeros_like(new_distance)
        else:
            reward = (old_distance - new_distance) * 90 - 0.012 - torch.abs(angular) * 0.0025
        if self.sparse_reward:
            reward = torch.where(collision, torch.full_like(reward, -COLLISION_PENALTY), reward)
            reward = torch.where(success, torch.full_like(reward, GOAL_REWARD), reward)
            reward = torch.where(
                ~collision & ~success & timeout, torch.full_like(reward, -2), reward
            )
        else:
            reward = torch.where(collision, reward - COLLISION_PENALTY, reward)
            reward = torch.where(success, reward + GOAL_REWARD, reward)
            reward = torch.where(~collision & ~success & timeout, reward - 2, reward)
        terminated = collision | success
        truncated = ~terminated & timeout
        reason = [
            "collision" if bool(collision[index]) else "goal" if bool(success[index]) else "timeout"
            if bool(timeout[index])
            else None
            for index in range(self.num_envs)
        ]
        info = {
            "success": success,
            "collision": collision,
            "collision_kind": collision_kinds,
            "timeout": timeout,
            "reason": reason,
            "elapsed": self.elapsed.clone(),
        }
        current_lidar = self._scan_lidar()
        if self.lidar_frame_count == 1:
            self._lidar_history[:, 0] = current_lidar
        else:
            self._lidar_history = torch.cat(
                (current_lidar[:, None, :], self._lidar_history[:, :-1]), dim=1
            )
        return self.observe(), reward, terminated, truncated, info

    def _obstacles_at(self, elapsed: torch.Tensor) -> torch.Tensor:
        wave = (
            torch.sin(elapsed[:, None] * self._obstacle_speed + self._obstacle_phase)
            * self._obstacle_amplitude
        )
        moving_wave = torch.where(self._obstacle_moving, wave, torch.zeros_like(wave))
        x = self._obstacle_x.expand(elapsed.shape[0], -1).clone()
        y = self._obstacle_y.expand(elapsed.shape[0], -1).clone()
        x = torch.where(
            self._obstacle_moving & self._obstacle_horizontal,
            self._obstacle_origin_x + moving_wave,
            x,
        )
        y = torch.where(
            self._obstacle_moving & ~self._obstacle_horizontal,
            self._obstacle_origin_y + moving_wave,
            y,
        )
        return torch.stack(
            (
                x,
                y,
                self._obstacle_width.expand_as(x),
                self._obstacle_height.expand_as(y),
            ),
            dim=2,
        )

    def _scan_lidar(self) -> torch.Tensor:
        ray_index = torch.arange(self.lidar_rays, device=self.device, dtype=self.dtype)
        angles = self.heading[:, None] + ray_index[None, :] / self.lidar_rays * FULL_TURN
        direction_x = torch.cos(angles)
        direction_y = torch.sin(angles)
        infinity = torch.full_like(direction_x, torch.inf)
        boundary = infinity.clone()
        boundary = torch.where(
            direction_x > DIRECTION_EPSILON,
            torch.minimum(boundary, (self.arena_width - self.x[:, None]) / direction_x),
            boundary,
        )
        boundary = torch.where(
            direction_x < -DIRECTION_EPSILON,
            torch.minimum(boundary, -self.x[:, None] / direction_x),
            boundary,
        )
        boundary = torch.where(
            direction_y > DIRECTION_EPSILON,
            torch.minimum(boundary, (self.arena_height - self.y[:, None]) / direction_y),
            boundary,
        )
        boundary = torch.where(
            direction_y < -DIRECTION_EPSILON,
            torch.minimum(boundary, -self.y[:, None] / direction_y),
            boundary,
        )
        obstacles = self._obstacles_at(self.elapsed)
        origin_x = self.x[:, None, None]
        origin_y = self.y[:, None, None]
        direction_x_3d = direction_x[:, :, None]
        direction_y_3d = direction_y[:, :, None]
        minimum_x = obstacles[:, None, :, 0]
        maximum_x = minimum_x + obstacles[:, None, :, 2]
        minimum_y = obstacles[:, None, :, 1]
        maximum_y = minimum_y + obstacles[:, None, :, 3]
        near_x, far_x = self._ray_axis_intersections(
            origin_x, direction_x_3d, minimum_x, maximum_x
        )
        near_y, far_y = self._ray_axis_intersections(
            origin_y, direction_y_3d, minimum_y, maximum_y
        )
        entry = torch.maximum(near_x, near_y)
        exit_ = torch.minimum(far_x, far_y)
        valid = (entry <= exit_) & (exit_ >= 0)
        obstacle_distance = torch.where(valid, torch.clamp(entry, min=0), torch.inf)
        nearest_obstacle = obstacle_distance.amin(dim=2)
        distance = torch.minimum(
            torch.full_like(boundary, LIDAR_RANGE), torch.minimum(boundary, nearest_obstacle)
        )
        return distance / LIDAR_RANGE

    @staticmethod
    def _ray_axis_intersections(
        origin: torch.Tensor,
        direction: torch.Tensor,
        minimum: torch.Tensor,
        maximum: torch.Tensor,
    ) -> tuple[torch.Tensor, torch.Tensor]:
        parallel = torch.abs(direction) < DIRECTION_EPSILON
        safe_direction = torch.where(parallel, torch.ones_like(direction), direction)
        first = (minimum - origin) / safe_direction
        second = (maximum - origin) / safe_direction
        near = torch.minimum(first, second)
        far = torch.maximum(first, second)
        outside = (origin < minimum) | (origin > maximum)
        near = torch.where(parallel & ~outside, -torch.inf, near)
        far = torch.where(parallel & ~outside, torch.inf, far)
        near = torch.where(parallel & outside, torch.inf, near)
        far = torch.where(parallel & outside, -torch.inf, far)
        return near, far

    def _broad_collision_candidates(
        self,
        first_x: torch.Tensor,
        first_y: torch.Tensor,
        first_heading: torch.Tensor,
        target_x: torch.Tensor,
        target_y: torch.Tensor,
        target_heading: torch.Tensor,
        first_elapsed: torch.Tensor,
    ) -> list[int]:
        del first_heading, target_heading
        minimum_x = torch.minimum(first_x, target_x) - ROBOT_RADIUS
        maximum_x = torch.maximum(first_x, target_x) + ROBOT_RADIUS
        minimum_y = torch.minimum(first_y, target_y) - ROBOT_RADIUS
        maximum_y = torch.maximum(first_y, target_y) + ROBOT_RADIUS
        boundary = (
            (minimum_x <= 0)
            | (maximum_x >= self.arena_width)
            | (minimum_y <= 0)
            | (maximum_y >= self.arena_height)
        )
        midpoint = self._obstacles_at(first_elapsed + DELTA_TIME / 2)
        maximum_half_sweep = (
            torch.abs(self._obstacle_amplitude * self._obstacle_speed * DELTA_TIME) / 2
        )
        obstacle_minimum_x = midpoint[:, :, 0] - maximum_half_sweep
        obstacle_maximum_x = midpoint[:, :, 0] + midpoint[:, :, 2] + maximum_half_sweep
        obstacle_minimum_y = midpoint[:, :, 1] - maximum_half_sweep
        obstacle_maximum_y = midpoint[:, :, 1] + midpoint[:, :, 3] + maximum_half_sweep
        overlap = (
            (minimum_x[:, None] <= obstacle_maximum_x)
            & (maximum_x[:, None] >= obstacle_minimum_x)
            & (minimum_y[:, None] <= obstacle_maximum_y)
            & (maximum_y[:, None] >= obstacle_minimum_y)
        )
        return torch.nonzero(boundary | overlap.any(dim=1), as_tuple=False).flatten().cpu().tolist()

    def _obstacles_at_scalar(self, elapsed: float) -> list[dict[str, Any]]:
        obstacles: list[dict[str, Any]] = []
        for obstacle in self._base_obstacles:
            current = dict(obstacle)
            if obstacle.get("moving", False):
                wave = math.sin(elapsed * obstacle.get("speed", 1) + obstacle.get("phase", 0))
                wave *= obstacle.get("amplitude", 0.18)
                if obstacle.get("motion") == "horizontal":
                    current["x"] = obstacle.get("originX", obstacle["x"]) + wave
                else:
                    current["y"] = obstacle.get("originY", obstacle["y"]) + wave
            obstacles.append(current)
        return obstacles

    @staticmethod
    def _circle_intersects_obstacle(x: float, y: float, obstacle: dict[str, Any]) -> bool:
        closest_x = max(obstacle["x"], min(x, obstacle["x"] + obstacle["width"]))
        closest_y = max(obstacle["y"], min(y, obstacle["y"] + obstacle["height"]))
        delta_x = x - closest_x
        delta_y = y - closest_y
        return delta_x * delta_x + delta_y * delta_y <= ROBOT_RADIUS**2 + CONTACT_EPSILON

    def _pose_collides_scalar(
        self, x: float, y: float, obstacles: list[dict[str, Any]]
    ) -> bool:
        if (
            x - ROBOT_RADIUS <= CONTACT_EPSILON
            or x + ROBOT_RADIUS >= self.arena_width - CONTACT_EPSILON
            or y - ROBOT_RADIUS <= CONTACT_EPSILON
            or y + ROBOT_RADIUS >= self.arena_height - CONTACT_EPSILON
        ):
            return True
        return any(self._circle_intersects_obstacle(x, y, obstacle) for obstacle in obstacles)

    @staticmethod
    def _obstacle_separation(x: float, y: float, obstacle: dict[str, Any]) -> float:
        delta_x = max(
            abs(x - (obstacle["x"] + obstacle["width"] / 2)) - obstacle["width"] / 2,
            0,
        )
        delta_y = max(
            abs(y - (obstacle["y"] + obstacle["height"] / 2))
            - obstacle["height"] / 2,
            0,
        )
        return max(math.hypot(delta_x, delta_y) - ROBOT_RADIUS, 0)

    def _arena_separation(self, x: float, y: float) -> float:
        if (
            x - ROBOT_RADIUS <= CONTACT_EPSILON
            or x + ROBOT_RADIUS >= self.arena_width - CONTACT_EPSILON
            or y - ROBOT_RADIUS <= CONTACT_EPSILON
            or y + ROBOT_RADIUS >= self.arena_height - CONTACT_EPSILON
        ):
            return 0
        return max(
            min(
                x - ROBOT_RADIUS,
                self.arena_width - x - ROBOT_RADIUS,
                y - ROBOT_RADIUS,
                self.arena_height - y - ROBOT_RADIUS,
            ),
            0,
        )

    def _first_swept_collision_time_scalar(
        self,
        first_x: float,
        first_y: float,
        first_heading: float,
        target_x: float,
        target_y: float,
        target_heading: float,
        first_elapsed: float,
    ) -> float | None:
        def obstacles_at(progress: float) -> list[dict[str, Any]]:
            bounded = max(0, min(1, progress))
            return self._obstacles_at_scalar(first_elapsed + DELTA_TIME * bounded)

        first_obstacles = obstacles_at(0)
        if self._pose_collides_scalar(first_x, first_y, first_obstacles):
            return 0
        angle_delta = _wrap_angle_scalar(target_heading - first_heading)
        robot_point_speed = math.hypot(target_x - first_x, target_y - first_y) + (
            ROBOT_RADIUS * abs(angle_delta)
        )
        robot_sweep = {
            "minimum_x": min(first_x, target_x) - ROBOT_RADIUS,
            "maximum_x": max(first_x, target_x) + ROBOT_RADIUS,
            "minimum_y": min(first_y, target_y) - ROBOT_RADIUS,
            "maximum_y": max(first_y, target_y) + ROBOT_RADIUS,
        }
        boundary_candidate = (
            robot_sweep["minimum_x"] <= 0
            or robot_sweep["maximum_x"] >= self.arena_width
            or robot_sweep["minimum_y"] <= 0
            or robot_sweep["maximum_y"] >= self.arena_height
        )
        midpoint_obstacles = obstacles_at(0.5)
        maximum_center_speeds = [
            abs(
                obstacle.get("amplitude", 0.18)
                * obstacle.get("speed", 1)
                * DELTA_TIME
            )
            if obstacle.get("moving", False)
            else 0
            for obstacle in self._base_obstacles
        ]
        candidate_indices: list[int] = []
        for index, obstacle in enumerate(midpoint_obstacles):
            maximum_half_sweep = maximum_center_speeds[index] / 2
            overlaps = (
                robot_sweep["minimum_x"]
                <= obstacle["x"] + obstacle["width"] + maximum_half_sweep
                and robot_sweep["maximum_x"] >= obstacle["x"] - maximum_half_sweep
                and robot_sweep["minimum_y"]
                <= obstacle["y"] + obstacle["height"] + maximum_half_sweep
                and robot_sweep["maximum_y"] >= obstacle["y"] - maximum_half_sweep
            )
            if overlaps:
                candidate_indices.append(index)
        if not boundary_candidate and not candidate_indices:
            return None
        maximum_relative_speed = max(
            [robot_point_speed if boundary_candidate else 0]
            + [robot_point_speed + maximum_center_speeds[index] for index in candidate_indices]
        )
        if maximum_relative_speed <= CONTACT_EPSILON:
            return None
        time_tolerance = SWEEP_CONTACT_TOLERANCE / (maximum_relative_speed * 4)

        def pose_at(progress: float) -> tuple[float, float, float]:
            return (
                first_x + (target_x - first_x) * progress,
                first_y + (target_y - first_y) * progress,
                _wrap_angle_scalar(first_heading + angle_delta * progress),
            )

        def search_interval(start: float, end: float) -> float | None:
            midpoint = (start + end) / 2
            x, y, _ = pose_at(midpoint)
            obstacles = obstacles_at(midpoint)
            half_interval = (end - start) / 2
            boundary_may_contact = boundary_candidate and self._arena_separation(
                x, y
            ) <= robot_point_speed * half_interval + SWEEP_CONTACT_TOLERANCE
            obstacle_may_contact = any(
                self._obstacle_separation(x, y, obstacles[index])
                <= (robot_point_speed + maximum_center_speeds[index]) * half_interval
                + SWEEP_CONTACT_TOLERANCE
                for index in candidate_indices
            )
            if not boundary_may_contact and not obstacle_may_contact:
                return None
            if end - start <= time_tolerance:
                return midpoint
            earlier_contact = search_interval(start, midpoint)
            if earlier_contact is not None:
                return earlier_contact
            if (
                self._arena_separation(x, y) == 0
                or any(
                    self._circle_intersects_obstacle(x, y, obstacles[index])
                    for index in candidate_indices
                )
            ):
                return midpoint
            return search_interval(midpoint, end)

        return search_interval(0, 1)

    def _collision_kind_at(
        self,
        *,
        first_x: float,
        first_y: float,
        target_x: float,
        target_y: float,
        progress: float,
        first_elapsed: float,
    ) -> str:
        """Classify an already-detected contact without changing collision semantics."""
        x = first_x + (target_x - first_x) * progress
        y = first_y + (target_y - first_y) * progress
        obstacles = self._obstacles_at_scalar(first_elapsed + DELTA_TIME * progress)
        if any(
            obstacle.get("moving", False)
            and self._obstacle_separation(x, y, obstacle) <= SWEEP_CONTACT_TOLERANCE
            for obstacle in obstacles
        ):
            return "moving"
        return "static"

    def _sample_spawn(self, rng: random.Random) -> tuple[float, float, float, float, float]:
        available_pairs = [("left", "right"), ("top", "bottom")]
        selected_pair_index = int(rng.random() * len(available_pairs))
        ordered_pairs = [available_pairs[selected_pair_index]] + [
            pair for index, pair in enumerate(available_pairs) if index != selected_pair_index
        ]
        initially_reversed = rng.random() < 0.5
        robot_padding = ROBOT_RADIUS + SPAWN_CLEARANCE
        minimum_distance = max(0.2, min(self.arena_width, self.arena_height) * 0.58)
        obstacles = self._obstacles_at_scalar(0)
        for first_zone, second_zone in ordered_pairs:
            for reversed_ in (initially_reversed, not initially_reversed):
                robot_zone = second_zone if reversed_ else first_zone
                goal_zone = first_zone if reversed_ else second_zone
                for _ in range(60):
                    robot = self._sample_zone(robot_zone, robot_padding, rng)
                    goal = self._sample_zone(
                        goal_zone,
                        _goal_visible_margin(self.arena_width, self.arena_height),
                        rng,
                    )
                    heading = math.atan2(goal[1] - robot[1], goal[0] - robot[0])
                    heading += (rng.random() - 0.5) * 1.8
                    far_enough = math.hypot(goal[0] - robot[0], goal[1] - robot[1])
                    if far_enough < minimum_distance:
                        continue
                    if self._pose_collides_with_clearance(robot[0], robot[1], obstacles):
                        continue
                    if self._goal_blocked(goal[0], goal[1], obstacles):
                        continue
                    return robot[0], robot[1], goal[0], goal[1], heading
        fallback = self._fallback_spawn(
            ordered_pairs, initially_reversed, robot_padding, minimum_distance, obstacles
        )
        if fallback is None:
            raise RuntimeError(f"TurtleBot 3 cannot spawn safely in level {self.level}")
        return fallback

    def _sample_zone(
        self, zone: str, padding: float, rng: random.Random
    ) -> tuple[float, float]:
        margin = max(0.08, padding)
        horizontal = zone in ("left", "right")
        depth = self.arena_width if horizontal else self.arena_height
        span = self.arena_height if horizontal else self.arena_width
        edge_maximum = max(margin, min(margin + 0.1, depth * 0.42))
        edge = margin + rng.random() * max(0.02, edge_maximum - margin)
        along_edge = margin + rng.random() * max(0, span - margin * 2)
        if zone == "left":
            return edge, along_edge
        if zone == "right":
            return self.arena_width - edge, along_edge
        if zone == "top":
            return along_edge, edge
        return along_edge, self.arena_height - edge

    def _pose_collides_with_clearance(
        self, x: float, y: float, obstacles: list[dict[str, Any]]
    ) -> bool:
        radius = ROBOT_RADIUS + SPAWN_CLEARANCE
        if (
            x - radius <= CONTACT_EPSILON
            or x + radius >= self.arena_width - CONTACT_EPSILON
            or y - radius <= CONTACT_EPSILON
            or y + radius >= self.arena_height - CONTACT_EPSILON
        ):
            return True
        for obstacle in obstacles:
            closest_x = max(obstacle["x"], min(x, obstacle["x"] + obstacle["width"]))
            closest_y = max(obstacle["y"], min(y, obstacle["y"] + obstacle["height"]))
            if (x - closest_x) ** 2 + (y - closest_y) ** 2 <= radius**2 + CONTACT_EPSILON:
                return True
        return False

    def _goal_blocked(
        self, x: float, y: float, obstacles: list[dict[str, Any]]
    ) -> bool:
        if (
            x < GOAL_RADIUS
            or x > self.arena_width - GOAL_RADIUS
            or y < GOAL_RADIUS
            or y > self.arena_height - GOAL_RADIUS
        ):
            return True
        return any(_point_in_obstacle(x, y, obstacle, GOAL_RADIUS) for obstacle in obstacles)

    def _zone_grid(self, zone: str, padding: float) -> list[tuple[float, float]]:
        edge_minimum = max(0.08, padding)
        horizontal = zone in ("left", "right")
        depth = self.arena_width if horizontal else self.arena_height
        span = self.arena_height if horizontal else self.arena_width
        edge_maximum = max(edge_minimum, min(depth * 0.42, edge_minimum + 0.08))
        along_minimum = max(0.08, padding)
        along_maximum = span - along_minimum
        points = []
        for edge_index in range(5):
            edge = edge_minimum + (edge_maximum - edge_minimum) * edge_index / 4
            for along_index in range(17):
                along = along_minimum + (along_maximum - along_minimum) * along_index / 16
                if zone == "left":
                    points.append((edge, along))
                elif zone == "right":
                    points.append((self.arena_width - edge, along))
                elif zone == "top":
                    points.append((along, edge))
                else:
                    points.append((along, self.arena_height - edge))
        return points

    def _fallback_spawn(
        self,
        ordered_pairs: list[tuple[str, str]],
        initially_reversed: bool,
        robot_padding: float,
        minimum_distance: float,
        obstacles: list[dict[str, Any]],
    ) -> tuple[float, float, float, float, float] | None:
        goal_padding = _goal_visible_margin(self.arena_width, self.arena_height)
        for first_zone, second_zone in ordered_pairs:
            for reversed_ in (initially_reversed, not initially_reversed):
                robot_zone = second_zone if reversed_ else first_zone
                goal_zone = first_zone if reversed_ else second_zone
                for robot in self._zone_grid(robot_zone, robot_padding):
                    for goal in self._zone_grid(goal_zone, goal_padding):
                        if math.hypot(goal[0] - robot[0], goal[1] - robot[1]) < minimum_distance:
                            continue
                        if self._pose_collides_with_clearance(robot[0], robot[1], obstacles):
                            continue
                        if self._goal_blocked(goal[0], goal[1], obstacles):
                            continue
                        heading = math.atan2(goal[1] - robot[1], goal[0] - robot[0])
                        return robot[0], robot[1], goal[0], goal[1], heading
        return None


class TorchRobotEnvironment(gym.Env[np.ndarray, np.ndarray]):
    """Single-environment Gymnasium adapter around the Torch batch engine."""

    metadata = {"render_modes": []}

    def __init__(
        self,
        *,
        level: int = 2,
        arena: str = "standard",
        seed: int = 1,
        dtype: torch.dtype = torch.float64,
    ) -> None:
        self.vector = TorchVectorEnvironment(
            1, level=level, arena=arena, seed=seed, dtype=dtype, device="cpu"
        )
        self.action_space = spaces.Box(-np.inf, np.inf, shape=(2,), dtype=np.float32)
        low = np.full(self.vector.observation_size, -1, dtype=np.float32)
        low[: self.vector.lidar_rays * self.vector.lidar_frame_count + 1] = 0
        if self.vector.include_time_remaining:
            low[-1] = 0
        high = np.ones(self.vector.observation_size, dtype=np.float32)
        self.observation_space = spaces.Box(low, high, dtype=np.float32)

    def reset(
        self,
        *,
        seed: int | None = None,
        options: dict[str, Any] | None = None,
    ) -> tuple[np.ndarray, dict[str, Any]]:
        super().reset(seed=seed)
        del options
        observation = self.vector.reset(seed=seed)
        return observation[0].detach().cpu().numpy().astype(np.float32), {}

    def step(
        self, action: np.ndarray
    ) -> tuple[np.ndarray, float, bool, bool, dict[str, Any]]:
        tensor_action = torch.as_tensor(action, dtype=self.vector.dtype).reshape(1, 2)
        observation, reward, terminated, truncated, info = self.vector.step(tensor_action)
        single_info = {
            "success": bool(info["success"][0]),
            "collision": bool(info["collision"][0]),
            "timeout": bool(info["timeout"][0]),
            "reason": info["reason"][0],
            "elapsed": float(info["elapsed"][0]),
        }
        return (
            observation[0].detach().cpu().numpy().astype(np.float32),
            float(reward[0]),
            bool(terminated[0]),
            bool(truncated[0]),
            single_info,
        )


class NumpyVectorEnvironment(VectorEnv[np.ndarray, np.ndarray, np.ndarray]):
    """Gymnasium VectorEnv adapter for interoperability and contract checks.

    The PPO trainer uses :class:`TorchVectorEnvironment` directly so it never
    pays NumPy conversion costs.
    """

    metadata = {"autoreset_mode": AutoresetMode.DISABLED}

    def __init__(
        self,
        num_envs: int,
        *,
        level: int = 2,
        arena: str = "standard",
        seed: int = 1,
    ) -> None:
        self.torch_environment = TorchVectorEnvironment(
            num_envs, level=level, arena=arena, seed=seed, dtype=torch.float64
        )
        self.num_envs = num_envs
        self.single_action_space = spaces.Box(-np.inf, np.inf, shape=(2,), dtype=np.float32)
        low = np.full(self.torch_environment.observation_size, -1, dtype=np.float32)
        low[
            : self.torch_environment.lidar_rays
            * self.torch_environment.lidar_frame_count
            + 1
        ] = 0
        if self.torch_environment.include_time_remaining:
            low[-1] = 0
        high = np.ones(self.torch_environment.observation_size, dtype=np.float32)
        self.single_observation_space = spaces.Box(low, high, dtype=np.float32)
        self.action_space = batch_space(self.single_action_space, num_envs)
        self.observation_space = batch_space(self.single_observation_space, num_envs)

    def reset(
        self,
        *,
        seed: int | None = None,
        options: dict[str, Any] | None = None,
    ) -> tuple[np.ndarray, dict[str, Any]]:
        super().reset(seed=seed, options=options)
        observation = self.torch_environment.reset(seed=seed)
        return observation.detach().cpu().numpy().astype(np.float32), {}

    def step(
        self, actions: np.ndarray
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, dict[str, Any]]:
        observation, reward, terminated, truncated, info = self.torch_environment.step(
            torch.as_tensor(actions, dtype=self.torch_environment.dtype)
        )
        return (
            observation.detach().cpu().numpy().astype(np.float32),
            reward.detach().cpu().numpy(),
            terminated.detach().cpu().numpy(),
            truncated.detach().cpu().numpy(),
            {
                "success": info["success"].detach().cpu().numpy(),
                "collision": info["collision"].detach().cpu().numpy(),
                "timeout": info["timeout"].detach().cpu().numpy(),
                "reason": np.asarray(info["reason"], dtype=object),
                "elapsed": info["elapsed"].detach().cpu().numpy(),
            },
        )
