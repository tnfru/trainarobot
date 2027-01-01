import importlib.util
from pathlib import Path

MODULE_PATH = Path(__file__).parents[1] / "tools" / "summarize_round2_product_exp3.py"
SPEC = importlib.util.spec_from_file_location("summarize_round2_product_exp3", MODULE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"Unable to load {MODULE_PATH}")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
_selection = MODULE._selection


def test_selection_treats_adjacent_success_counts_as_ties() -> None:
    labels = ("candidate-a-rollout1024", "candidate-b-epochs2")
    configurations = {
        labels[0]: {
            "aggregate": {
                "median_final_success_rate": 23 / 48,
                "worst_seed_final_success_rate": 14 / 48,
                "median_samples_per_second": 101.0,
            }
        },
        labels[1]: {
            "aggregate": {
                "median_final_success_rate": 22 / 48,
                "worst_seed_final_success_rate": 13 / 48,
                "median_samples_per_second": 100.0,
            }
        },
    }
    comparisons = {label: {"passed": True} for label in labels}

    result = _selection(configurations, comparisons)

    assert result["trace"][1] == {
        "step": "median_success_tie",
        "candidates": list(labels),
    }
    assert result["trace"][2] == {
        "step": "worst_seed_tie",
        "candidates": list(labels),
    }
