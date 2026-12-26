"""Дефекты R01–R06 из реестра приёмки и повторные коды (без БД)."""
import copy
import json
from pathlib import Path

import pytest

from app.adapters.plan_adapter import build_snapshot
from app.adapters.result_adapter import model_to_run_result
from app.adapters.validation import (
    validate_for_run,
    validate_plan_for_save,
    validate_plan_structure,
)
from app.model.nordgard_model import calculate

from tests.demo import budget_plan, cash_plan

CASES = json.loads(
    (Path(__file__).resolve().parents[2] / "docs" / "acceptance" / "legacy_cases.json")
    .read_text(encoding="utf-8"))
ALL = ["S1", "S2", "S3", "S4"]


def _calculate(plan, codes):
    result, errors = model_to_run_result(plan, codes, calculate(build_snapshot(plan, codes), codes))
    assert errors is None
    return result


def _outcome(plan):
    """Итог в записи реестра: статус, победитель и эффект либо сумма выплат."""
    codes = plan["selectedScenarios"]
    if validate_plan_for_save(plan) or validate_for_run(plan, codes):
        return "invalid_input"
    result = _calculate(plan, codes)
    if result["status"] != "ok":
        return result["status"]
    if plan["kind"] == "cash":
        return f"ok|{result['cash']['cumulativePayments'][-1]}"
    return f"ok|{'+'.join(result['selected']) or '-'}|{result['worstEffect'] or '-'}"


def _errors(plan, codes):
    return {item["path"]: item["message"] for item in validate_for_run(plan, codes)}


@pytest.mark.parametrize("case", CASES, ids=[case["code"] for case in CASES])
def test_acceptance_case(case):
    assert _outcome(copy.deepcopy(case["plan"])) in case["expected"]


def test_empty_portfolio_reports_service_shortage():
    plan = budget_plan()
    plan["projects"] = []
    result = _calculate(plan, ALL)
    assert result["status"] == "no_feasible_plan"
    assert [v["code"] for v in result["variants"][0]["violations"]] == ["service_min"]


@pytest.mark.parametrize("index", [0, 2])
def test_payment_outside_calendar_is_rejected(index):
    # Фиксированный платёж и проценты теряться не должны одинаково.
    plan = cash_plan()
    plan["obligations"][index]["schedule"][0]["date"] = "2027-06-29"
    errors = _errors(plan, ["S1"])
    assert list(errors) == [f"obligations.{index}.schedule.0.date"]
    assert "2027-06-29" in errors[f"obligations.{index}.schedule.0.date"]


def test_schedule_must_cover_whole_obligation():
    flexible = cash_plan()
    flexible["obligations"][1]["requested"]["2027-12-31"] = "0"
    message = _errors(flexible, ["S1"])["obligations.1.requested"]
    assert "40 млн" in message and "60 млн" in message

    fixed = cash_plan()
    fixed["obligations"][0]["schedule"].pop()
    message = _errors(fixed, ["S1"])["obligations.0.schedule"]
    assert "60 млн" in message and "120 млн" in message


def test_negative_payment_does_not_hide_behind_total():
    plan = cash_plan()
    plan["obligations"][0]["schedule"][0]["amount"] = "-30"
    plan["obligations"][0]["schedule"][1]["amount"] = "90"
    assert list(_errors(plan, ["S1"])) == ["obligations.0.schedule.0.amount"]


def test_negative_share_is_rejected_on_save():
    plan = budget_plan()
    plan["projects"][0]["schedule"] = [
        {"date": "2027-02-01", "sharePct": "110"},
        {"date": "2027-04-01", "sharePct": "-10"},
    ]
    assert [e["path"] for e in validate_plan_for_save(plan)] == ["projects.0.schedule.1.sharePct"]


@pytest.mark.parametrize("source", ["", "   ", None])
def test_missing_funding_source_is_requested(source):
    plan = budget_plan()
    plan["projects"][0]["fundingSource"] = source
    assert validate_plan_for_save(plan) == []  # черновик можно сохранить и дополнить
    assert list(_errors(plan, ALL)) == ["projects.0.funding_source"]
    # Даже в обход проверки пропуск не превращается в разрешение.
    assert [p["source_allowed"] for p in build_snapshot(plan, ALL)["projects"]] == [False, True]


def test_repeated_codes_and_payment_dates_are_rejected():
    plan = budget_plan()
    plan["obligations"].append(copy.deepcopy(plan["obligations"][0]))
    last = len(plan["obligations"]) - 1
    assert [e["path"] for e in validate_plan_structure(plan)] == [f"obligations.{last}.id"]

    plan = budget_plan()
    incomes = plan["scenarios"][0]["incomes"]
    incomes.append(copy.deepcopy(incomes[0]))
    assert [e["path"] for e in validate_plan_structure(plan)] == [
        f"scenarios.0.incomes.{len(incomes) - 1}.id"]

    plan = cash_plan()
    plan["obligations"][0]["schedule"][1]["date"] = "2027-03-31"
    assert [e["path"] for e in validate_plan_structure(plan)] == ["obligations.0.schedule.1.date"]
