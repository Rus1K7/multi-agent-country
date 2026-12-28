"""Параметры первой версии, которые раньше считались общими для всех сценариев."""
from copy import deepcopy

import pytest

from app.adapters.plan_adapter import build_snapshot
from app.adapters.result_adapter import model_to_run_result
from app.adapters.validation import validate_for_run
from app.model.nordgard_model import calculate
from tests.demo import budget_plan


def run(plan, codes):
    assert validate_for_run(plan, codes) == []
    model = calculate(build_snapshot(plan, codes), codes)
    result, errors = model_to_run_result(plan, codes, model)
    assert not errors
    return result


def test_each_scenario_uses_its_own_income_and_interest_even_in_reverse_order():
    plan = budget_plan()
    s2 = plan["scenarios"][1]
    s2.update(debt="200", marginPp="3", previousRatePct="6", reviewDate="2027-07-01")
    s2["incomes"][0]["amount"] = "6815"
    s2["incomes"][1]["ratePct"] = "10"
    for codes in (["S1", "S2"], ["S2", "S1"]):
        result = run(plan, codes)
        assert result["alpha"]["S1"]["income"] == "9850"
        assert result["alpha"]["S2"]["income"] == "9760"
        assert result["alpha"]["S2"]["interest"] == "22"
        assert result["limits"] == {"S1": "150", "S2": "48"}


def test_discounted_effect_also_shown_for_an_infeasible_pair():
    plan = budget_plan()
    plan["discountRate"] = "0.04"
    result = run(plan, plan["selectedScenarios"])
    assert result["effectByScenario"]["S4"] == result["worstEffect"] == "5"
    pair = next(v for v in result["variants"] if v["key"] == "A+B")
    assert not pair["feasible"]
    assert pair["effects"]["S4"] == pair["worstEffect"] == "7.5"


def test_hours_used_and_reserved_are_both_counted():
    plan = budget_plan()
    plan["resource"].update(emergencyUsed="5", emergencyReserved="4")
    result = run(plan, ["S1"])
    assert result["status"] == "resource_gap"
    assert result["gap"]["gap"] == "1"


def test_old_plan_keeps_first_edition_result():
    plan = budget_plan()
    del plan["discountRate"], plan["resource"]["emergencyUsed"]
    assert run(plan, plan["selectedScenarios"])["worstEffect"] == "8"


@pytest.mark.parametrize("path,value", [("discountRate", ""), ("discountRate", "-1"),
                                         ("resource.emergencyUsed", "0.01"),
                                         ("resource.emergencyUsed", "-1")])
def test_invalid_terms_are_not_replaced_with_zero(path, value):
    plan = budget_plan()
    if path == "discountRate":
        plan[path] = value
    else:
        plan["resource"]["emergencyUsed"] = value
    assert [err["path"] for err in validate_for_run(plan, ["S1"])] == [path]


def test_profit_tax_cannot_be_charged_twice():
    plan = budget_plan()
    rows = plan["scenarios"][0]["incomes"]
    duplicate = deepcopy(rows[1])
    duplicate["id"] = "another"
    rows.append(duplicate)
    assert [err["path"] for err in validate_for_run(plan, ["S1"])] == ["scenarios.0.incomes"]
