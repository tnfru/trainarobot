"""Writes optimizer steps computed by PyTorch, the reference for scripts/gradient-check-smoke.ts.

Run from experiments/pytorch: uv run python tools/generate_optimizer_reference.py
"""

import json
from pathlib import Path

import torch

LEARNING_RATE = 0.01
MAX_GRADIENT_NORM = 0.7
START = [[0.5, -1.25, 2.0], [0.1, -0.3]]
# Per step, one gradient per parameter group. Steps 1 and 3 are above the norm limit.
GRADIENTS = [
    [[0.9, -0.4, 0.2], [1.5, -0.7]],
    [[0.05, 0.02, -0.3], [0.0, 0.11]],
    [[-3.0, 1.0, 0.5], [2.0, 4.0]],
    [[0.2, -0.1, 0.05], [-0.4, 0.3]],
]


def run(factory) -> list[list[list[float]]]:
    parameters = [torch.nn.Parameter(torch.tensor(group, dtype=torch.float64)) for group in START]
    optimizer = factory(parameters)
    after_step = []
    for gradients in GRADIENTS:
        for parameter, gradient in zip(parameters, gradients, strict=True):
            parameter.grad = torch.tensor(gradient, dtype=torch.float64)
        torch.nn.utils.clip_grad_norm_(parameters, MAX_GRADIENT_NORM)
        optimizer.step()
        after_step.append([parameter.tolist() for parameter in parameters])
    return after_step


reference = {
    "learningRate": LEARNING_RATE,
    "maxGradientNorm": MAX_GRADIENT_NORM,
    "start": START,
    "gradients": GRADIENTS,
    "adam": run(lambda p: torch.optim.Adam(p, lr=LEARNING_RATE, betas=(0.9, 0.999), eps=1e-8)),
    "rmsprop": run(lambda p: torch.optim.RMSprop(p, lr=LEARNING_RATE, alpha=0.99, eps=1e-8)),
}
output = Path(__file__).parent.parent / "fixtures" / "optimizer-reference.json"
output.write_text(json.dumps(reference, indent=2) + "\n", encoding="utf-8")
