"""Отдельный учебный пример A4. Сценарий и горизонт должны быть общими для всех заявок."""
import json
from copy import deepcopy
from fractions import Fraction
from pathlib import Path

import pytest

from app.model.portfolio import calculate
from tests.test_search import _project, _task


@pytest.fixture
def snapshot():
    return json.loads((Path(__file__).parent / "data/multiyear.json").read_text(encoding="utf-8"))


def _run(snapshot):
    return calculate(snapshot, ["S0", "S1"])


def _variant(result, chosen):
    return next(row for row in result["variants"] if row["projects"] == list(chosen))


def test_second_year_can_change_the_winner_without_modifying_input(snapshot):
    original = deepcopy(snapshot)
    year_one = {k: v for k, v in snapshot.items() if k != "future_years"}
    # A+B помещаются в первый год, в следующем не помещаются.
    assert _run(year_one)["selected"] == ["A", "B"]
    result = _run(snapshot)
    assert snapshot == original
    assert (result["status"], result["certainty"], result["selected"]) == ("ok", "optimal", ["A"])
    assert result["years"][0]["effects"] == {"S0": "2.5", "S1": "2.5"}  # (8+6−1)/1,04 − 10
    assert result["years"][1]["effects"] == {"S0": "10", "S1": "8"}
    assert result["effects"] == {"S0": "12.5", "S1": "10.5"}
    assert result["cost"] == "11"  # аванс относится к бюджету первого года ровно один раз
    assert result["service_by_scenario"]["S1"]["patients"]["forecast"] == "9300"
    assert result["service"] == result["service_by_scenario"]["S1"]
    assert result["goal_scores"] == {"S0": "0.8", "S1": "0.65"}
    assert result["years"][1]["constraints"][0]["by_scenario"]["S1"] == {"available": "5", "left": "2"}
    # В каждом сценарии цена двух строк равна 5, но резерв по (9а) равен max(2,3) + max(3,2).
    rejected = {x["code"]: x for x in _variant(result, "AB")["violations"]}
    assert rejected["project_limit"]["year"] == 2028
    assert rejected["project_limit"]["gap"] == "1"
    assert (rejected["cash_limit"]["date"], rejected["cash_limit"]["gap"]) == ("2028-06-30", "1.5")
    assert (rejected["resource"]["territory"], rejected["resource"]["scenarios"]) == ("NORTH", ["S1"])
    assert json.loads(json.dumps(result)) == result == _run(snapshot)


@pytest.mark.parametrize("change, reason", [
    (lambda y: y["limits"].update(S1="2.99"), "project_limit"),
    (lambda y: y["available_hours"].update(S0="59"), "capacity"),
    (lambda y: y["resources"][0]["available"].update(S0="1"), "resource"),
    (lambda y: y["cash"][0]["share"].update(A="1"), "cash_limit"),
])
def test_each_future_limit_can_block_a_choice(snapshot, change, reason):
    change(snapshot["future_years"][0])
    result = _run(snapshot)
    assert [x["code"] for x in _variant(result, "A")["violations"]] == [reason]
    assert result["selected"] == ([] if reason == "project_limit" else ["B"])


def test_divisible_work_uses_the_same_share_across_the_horizon(snapshot):
    snapshot["projects"]["A"].update(volume={"min": "0", "max": "10", "step": "1"})
    snapshot["goals"]["patients"]["minimum"] = "8000"
    snapshot["projects"]["B"]["admission"] = "denied"
    snapshot["future_years"][0]["available_hours"]["S1"] = "35"
    result = _run(snapshot)
    assert result["volumes"]["A"]["volume"] == "5"
    assert result["worst_effect"] == "5.25"
    assert result["years"][1]["constraints"][1]["required"] == "30"


def test_immediate_payment_cannot_be_deferred_to_end_of_year(snapshot):
    snapshot["cash"][0].update(share="0", limit="9")
    result = _run(snapshot)
    assert result["selected"] == ["B"]
    assert _variant(result, "A")["violations"][0]["gap"] == "1"
    snapshot["cash"][0].update(share="0.5", limit="10.5")
    result = _run(snapshot)
    assert result["selected"] == ["A"] and result["cash"][0]["required"] == "10.5"


@pytest.mark.parametrize("change, field", [
    (lambda y: y.update(year=2029), "year"),
    (lambda y: y["projects"].pop("B"), "projects"),
    (lambda y: y["projects"]["A"]["cost"].pop("S1"), "projects.A.cost.S1"),
    (lambda y: y["cash"][0].update(date="2027-06-30"), "cash[0].date"),
    (lambda y: y["cash"][0]["share"].update(B="1.1"), "cash[0].share"),
    (lambda y: y["resources"][0]["needs"].pop("B"), "resources[0].needs"),
    (lambda y: y.update(price_index="0"), "price_index"),
])
def test_missing_or_inconsistent_future_data_is_not_treated_as_zero(snapshot, change, field):
    change(snapshot["future_years"][0])
    assert _run(snapshot) == {"status": "invalid_input", "selected": [],
                              "errors": [{"path": f"future_years[0].{field}"}]}


def test_m16_tie_uses_worst_forecast_instead_of_best_or_average(snapshot):
    snapshot.pop("future_years")
    snapshot["incompatible"] = [["A", "B"]]
    snapshot["projects"]["B"]["income"] = {"S0": "6.6", "S1": "6.6"}
    snapshot["projects"]["A"]["expected"]["patients"] = {"S0": "2000", "S1": "1000"}
    result = _run(snapshot)
    assert result["selected"] == ["B"]
    assert result["worst_goal_score"] == "0.6"
    assert _variant(result, "A")["worst_goal_score"] == "0.5"
    snapshot["projects"]["B"]["guaranteed"]["patients"] = {"S0": "1200", "S1": "999"}
    result = _run(snapshot)
    assert result["selected"] == ["A"]
    assert _variant(result, "B")["violations"][0]["scenario"] == "S1"


def test_lower_is_better_for_incidents():
    goal = {"incidents": {"base": "10", "target": "4", "minimum": "8", "ceiling": "0", "direction": "less"}}
    task = _task("5", {k: _project("5", "5", None, service={"incidents": change})
                       for k, change in zip("AB", ["-4", "-2"])}, goal)
    result = calculate(task, ["S"])
    assert result["selected"] == ["A"]
    assert result["progress"]["incidents"] == {"target_pct": "66.6666666667", "closed_pct": "66.6666666667"}
    assert _variant(result, "")["violations"][0]["gap"] == "2"


def test_dependencies_require_a_valid_predecessor_and_deadline():
    first = _project("1", "-1", None, start="2027-03-01", end="2027-05-01")
    second = _project("2", "5", None, start="2027-04-01", end="2027-06-01", requires=["A"])
    task = _task("3", {"A": first, "B": second})
    result = calculate(task, ["S"])
    assert result["selected"] == []
    assert _variant(result, "AB")["violations"][0]["code"] == "dependency_date"
    assert _variant(result, "B")["violations"][0]["code"] == "dependency"
    second["start"] = first["end"]
    assert calculate(task, ["S"])["selected"] == ["A", "B"]
    first["requires"] = ["B"]
    failure = calculate(task, ["S"])
    assert failure["status"] == "invalid_input"
    assert "A → B → A" in failure["errors"][0]["path"]


def test_m40_two_valid_schedules_compete_inside_portfolio():
    june = "2027-06-30"
    task = _task("50", {"P": _project("30", "5", None)},
                 cash=[{"date": june, "share": "1", "limit": "20"}],
                 schedules=[{"left": {june: "20"}}, {"left": {june: "40"}}])
    result = calculate(task, ["S"])
    assert result["selected"] == ["P"] and Fraction(result["worst_effect"]) == 5
    assert result["cash"] == [dict(date=june, required="30", available="40")]
