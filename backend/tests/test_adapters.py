"""Проверки адаптеров Plan <-> расчётный модуль (без БД)."""
import copy
import json
from pathlib import Path

from app.adapters.plan_adapter import build_snapshot
from app.adapters.result_adapter import model_to_run_result
from app.adapters.validation import validate_for_run
from app.model.nordgard_model import calculate

from tests.demo import budget_plan, cash_plan


def _run(plan, codes):
    errors = validate_for_run(plan, codes)
    assert errors == [], errors
    model_result = calculate(build_snapshot(plan, codes), codes)
    result, model_errors = model_to_run_result(plan, codes, model_result)
    assert model_errors is None
    return result


def test_rate_8_and_10():
    plan = budget_plan()
    plan["selectedScenarios"] = ["S1"]
    result = _run(plan, ["S1"])
    assert result["limits"] == {"S1": "150"}
    assert result["alpha"]["S1"]["interest"] == "10"
    assert result["alpha"]["S1"]["obligations"] == "9800"
    assert result["commonLimit"] == "150"

    changed = copy.deepcopy(plan)
    changed["scenarios"][0]["ratePct"] = "10"
    result = _run(changed, ["S1"])
    assert result["limits"] == {"S1": "148"}
    assert result["alpha"]["S1"]["interest"] == "12"
    assert result["alpha"]["S1"]["obligations"] == "9802"
    assert result["commonLimit"] == "148"


def test_budget_four_scenarios():
    plan = budget_plan()
    plan["selectedScenarios"] = ["S1", "S2", "S3", "S4"]
    result = _run(plan, ["S1", "S2", "S3", "S4"])
    assert result["status"] == "ok"
    assert result["limits"] == {"S1": "150", "S2": "148", "S3": "129", "S4": "109"}
    assert result["commonLimit"] == "109"
    assert result["selected"] == ["A"]
    assert result["worstEffect"] == "8"
    assert result["worstScenario"] == "S4"
    assert result["balances"]["S1"] == "80"
    assert result["balances"]["S4"] == "39"
    assert result["effectByScenario"] == {"S1": "14", "S2": "12", "S3": "10", "S4": "8"}


def test_switch_b():
    plan = budget_plan()
    plan["projects"][1]["forecasts"]["S4"]["grossBenefit"] = "70"
    result = _run(plan, ["S1", "S2", "S3", "S4"])
    assert result["selected"] == ["B"]
    assert result["worstEffect"] == "10"
    assert result["worstScenario"] == "S4"


def test_minimum_103_and_hours_5():
    plan = budget_plan()
    plan["service"]["minimum"] = "103"
    result = _run(plan, ["S1", "S2", "S3", "S4"])
    assert result["status"] == "no_feasible_plan"
    assert result["selected"] == []
    assert all(not variant["feasible"] for variant in result["variants"])

    plan = budget_plan()
    plan["resource"]["total"] = "5"
    result = _run(plan, ["S1", "S2", "S3", "S4"])
    assert result["selected"] == ["B"]
    assert result["worstEffect"] == "5"


def test_missing_value_error_path():
    plan = budget_plan()
    plan["projects"][0]["forecasts"]["S4"]["grossBenefit"] = ""
    errors = validate_for_run(plan, ["S1", "S2", "S3", "S4"])
    assert any(item["path"] == "projects.0.gross_benefit.S4" for item in errors)


def test_cash_ok_and_gap():
    plan = cash_plan()
    result = _run(plan, ["S1"])
    assert result["status"] == "ok"
    assert result["cash"]["flexibleApproved"] == ["0", "30", "30"]
    assert result["cash"]["cumulativePayments"] == ["30", "90", "190"]

    plan = cash_plan()
    plan["cash"]["cumulativeAvailable"][1] = "55"
    result = _run(plan, ["S1"])
    assert result["status"] == "cash_gap"
    assert result["gap"]["date"] == "2027-06-30"
    assert result["gap"]["required"] == "60"
    assert result["gap"]["available"] == "55"
    assert result["gap"]["gap"] == "5"


def _compare(actual, expected, path="result"):
    assert type(actual) is type(expected), f"{path}: неверный тип"
    if isinstance(expected, dict):
        for key, value in expected.items():
            _compare(actual[key], value, f"{path}.{key}")
    elif isinstance(expected, list):
        assert len(actual) == len(expected), f"{path}: другая длина списка"
        for index, value in enumerate(expected):
            _compare(actual[index], value, f"{path}[{index}]")
    else:
        assert actual == expected, f"{path}: {actual!r} != {expected!r}"


def test_model_demo_cases():
    path = Path(__file__).with_name("demo_cases.json")
    cases = json.loads(path.read_text(encoding="utf-8"))["cases"]
    for case in cases:
        result = calculate(copy.deepcopy(case["snapshot"]), case["scenario_codes"])
        _compare(result, case["expected"], case["id"])
