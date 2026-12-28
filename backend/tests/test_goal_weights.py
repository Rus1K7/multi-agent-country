"""Пять признаков β2 и выбор при точной финансовой ничьей."""
from fractions import Fraction

import pytest

from app.adapters.portfolio_adapter import load_inputs
from app.model.goal_weights import approved_weights, calculate_weights
from app.model.nordgard_model import Invalid
from app.model.portfolio import calculate
from tests.test_search import _project, _task


def _row(**overrides):
    return {"importance": 4, "consequence": 2, "horizon_days": 100, "days_left": 25,
            "scale_width": "40", "demand": 80, "unmet": 20, **overrides}


def test_five_factors_and_reproducible_version():
    services = load_inputs()["services"]
    criteria = {g: _row() for g in services}
    criteria["jobs"].update(days_left=101, demand=0, unmet=0)
    version = calculate_weights(services, criteria, 3)
    assert version["features"]["health"] == {
        "importance": "1", "consequence": "0.5", "urgency": "0.75", "gap": "0.5", "demand": "0.25",
    }
    assert version["scores"]["health"] == "0.6"
    assert version["features"]["jobs"] == {
        "importance": "1", "consequence": "0.5", "urgency": "0", "gap": "1", "demand": "0",
    }
    weights = approved_weights(services, version)
    assert sum(weights.values()) == 1
    assert weights["health"] / weights["jobs"] == Fraction(6, 5)
    criteria["health"]["importance"] = 0
    assert calculate_weights(services, criteria, 4)["weights"] != version["weights"]
    assert version["criteria"]["health"]["importance"] == 4
    with pytest.raises(Invalid, match="goal_weights"):
        approved_weights(services, dict(version, weights={"jobs": "1"}))


@pytest.mark.parametrize("key, value", [
    ("importance", 5), ("consequence", -1), ("days_left", True), ("horizon_days", 0),
    ("scale_width", "0"), ("demand", -1), ("unmet", 81), ("unmet", 0.1),
])
def test_invalid_input_points_to_the_owner_and_field(key, value):
    goals = {"a": {"base": 5, "target": 15}}
    with pytest.raises(Invalid) as exc:
        calculate_weights(goals, {"a": _row(**{key: value})}, 1)
    assert str(exc.value) == f"criteria.a.{key}"


def test_m16_approved_version_changes_the_tie_but_not_the_first_calculation():
    goals = {g: {"base": "0", "minimum": "0", "target": "10", "ceiling": "10"} for g in "gh"}
    projects = {p: _project("5", "5", volume=None, service={g: "10"}) for p, g in zip("AB", "gh")}
    task = _task("5", projects, goals)
    assert calculate(task, ["S"])["missing"] == ["goal_weights"]
    first = calculate_weights(goals, {"g": _row(), "h": _row(importance=1)}, 1)
    second = calculate_weights(goals, {"g": _row(importance=1), "h": _row()}, 2)
    for version, choice in [(first, "A"), (second, "B"), (first, "A")]:
        result = calculate(dict(task, goal_weights=version), ["S"])
        assert result["selected"] == [choice]


def test_zero_scores_skip_the_second_comparison():
    goal = {"g": {"base": "10", "minimum": "0", "target": "10", "ceiling": "10"}}
    version = calculate_weights(goal, {"g": _row(importance=0, consequence=0, days_left=100, unmet=0)}, 1)
    assert version["weights"] == {"g": "0"}
    # Даже когда разрыв один, утверждённый нулевой вес не превращается в единицу.
    goal["g"].update(base="0", weight="0")
    task = _task("5", {"A": _project("5", "0", None, service={"g": "10"})}, goal)
    assert calculate(task, ["S"])["selected"] == []
