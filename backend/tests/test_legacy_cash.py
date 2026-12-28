"""Старый профиль cash. Разные договоры не могут обмениваться разрешёнными датами."""
from copy import deepcopy

import pytest

from app.adapters.plan_adapter import build_snapshot
from app.adapters.result_adapter import model_to_run_result
from app.adapters.validation import validate_for_run
from app.model.nordgard_model import calculate
from tests.demo import cash_plan

SCENARIOS = ["S1"]


def _two_contracts():
    plan = cash_plan()
    march, june, december = plan["cash"]["dates"]
    first = plan["obligations"][1]
    first.update(id="late", fixed="40", allowedDates=[march, december], requested={march: "40"})
    second = deepcopy(first)
    second.update(id="early", fixed="20", allowedDates=[june], requested={june: "20"})
    plan["obligations"].append(second)
    return plan


def test_different_windows_do_not_allow_earlier_or_later_payments():
    plan = _two_contracts()
    assert not validate_for_run(plan, SCENARIOS)
    snapshot = build_snapshot(plan, SCENARIOS)
    result = calculate(snapshot, SCENARIOS)
    assert result["status"] == "ok"
    # В июне свободно ещё 10 млн, но для первого договора эта дата запрещена.
    assert result["by_contract"] == {"late": ["0", "0", "40"], "early": ["0", "20", "0"]}
    assert result["deviation"] == "80"
    adapted, errors = model_to_run_result(plan, SCENARIOS, result)
    assert not errors
    assert adapted["cash"]["flexibleApproved"] == ["0", "20", "40"]
    assert adapted["cash"]["cumulativePayments"] == ["30", "80", "190"]
    plan["obligations"].reverse()
    assert calculate(build_snapshot(plan, SCENARIOS), SCENARIOS) == result


def test_first_gap_includes_flexible_contract_at_its_own_deadline():
    plan = _two_contracts()
    plan["cash"]["cumulativeAvailable"][1] = "79.75"
    result = calculate(build_snapshot(plan, SCENARIOS), SCENARIOS)
    assert (result["status"], result["date"]) == ("cash_gap", "2027-06-30")
    assert (result["required"], result["available"], result["gap"]) == ("80", "79.75", "0.25")
    assert result["codes"] == ["early"]


@pytest.mark.parametrize("dates,field", [
    ([], "allowedDates"), (["2027-04-01"], "allowedDates"),
    (["2027-06-30", "2027-06-30"], "allowedDates"), (["2027-12-31"], "requested.2027-06-30")])
def test_validation_identifies_the_contract(dates, field):
    plan = _two_contracts()
    plan["obligations"][-1]["allowedDates"] = dates
    errors = validate_for_run(plan, SCENARIOS)
    assert [row["path"] for row in errors] == ["obligations.3." + field]


def test_snapshot_cannot_override_the_contract_or_the_common_total():
    snapshot = build_snapshot(_two_contracts(), SCENARIOS)
    snapshot["flexible_contracts"][0]["requested"] = ["0", "40", "0"]
    assert calculate(snapshot, SCENARIOS)["status"] == "invalid_input"
    snapshot = build_snapshot(_two_contracts(), SCENARIOS)
    snapshot["flexible_requested"][1] = "21"
    assert calculate(snapshot, SCENARIOS)["status"] == "invalid_input"


def test_legacy_snapshot_without_contracts_keeps_the_same_totals():
    snapshot = build_snapshot(cash_plan(), SCENARIOS)
    original = deepcopy(snapshot)
    del original["flexible_contracts"]
    current = calculate(snapshot, SCENARIOS)
    del current["by_contract"]
    assert current == calculate(original, SCENARIOS)
