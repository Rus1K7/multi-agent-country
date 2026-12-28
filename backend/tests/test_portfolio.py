"""Числовая приёмка профилей report_v2 и expanded_v2 (без БД)."""
import json
from decimal import Decimal
from pathlib import Path

import pytest

from app.adapters.portfolio_adapter import build_portfolio_snapshot, load_inputs
from app.model.portfolio import calculate

DOCS = Path(__file__).resolve().parents[2] / "docs"
CODES = ["S0", "S1", "S2", "S3"]
CONFIRMED = {"B": {"decision": "allowed", "guaranteed": 9000}}


def _run(change=None, admissions=CONFIRMED, codes=None):
    inputs = load_inputs()
    if codes:  # report_v2: только А и Б, одна медицинская цель
        inputs["projects"] = {k: inputs["projects"][k] for k in codes}
        inputs["services"] = {"health": inputs["services"]["health"]}
        inputs["incompatible"] = []
    if change:
        change(inputs)
    return calculate(build_portfolio_snapshot(inputs, admissions), CODES)


def _variant(result, projects):
    return next(v for v in result["variants"] if v["projects"] == list(projects))


def _hours(value):
    return lambda i: i["hours"].update(total=850 + value)


def _limit(value):
    return lambda i: i.update(limits=[*i["limits"][:3], value])


def test_inputs_match_reference_file():
    assert load_inputs() == json.loads(
        (DOCS / "data" / "expanded_inputs.json").read_text(encoding="utf-8"))


def test_m15_sixteen_portfolios():
    result = _run()
    assert result["status"] == "ok" and result["certainty"] == "optimal"
    assert len(result["variants"]) == 16
    assert ["".join(v["projects"]) for v in result["variants"] if v["feasible"]] == [
        "A", "B", "BC", "BD"]
    assert result["selected"] == ["B", "D"]
    assert (result["worst_effect"], result["worst_scenario"]) == ("17.5", "S3")
    assert result["cost"] == "102.9" and result["cash"][0]["required"] == "51.45"
    assert (result["required_hours"], result["hours_left"]) == (145, 5)
    assert result["balances"] == {"S0": "47.1", "S1": "45.1", "S2": "26.1", "S3": "6.1"}
    pair = _variant(result, "AC")["violations"]
    assert [(v["code"], v["gap"]) for v in pair] == [("project_limit", "0.2")]


def test_every_rejected_portfolio_has_a_reason():
    for variant in _run()["variants"]:
        assert variant["feasible"] != bool(variant["violations"])


@pytest.mark.parametrize("admissions, status", [
    ({"B": {"decision": "unknown"}}, "insufficient_data"),
    ({"B": {"decision": "denied", "guaranteed": 8999}}, "ok"),
])
def test_m04_m06_without_admission_of_b(admissions, status):
    result = _run(admissions=admissions)
    assert (result["status"], result["selected"], result["worst_effect"]) == (status, ["A"], "10")


def test_guarantee_is_compared_without_rounding():
    # Даже при ошибочном допуске 8 999 не проходит проверку минимума (10).
    result = _run(admissions={"B": {"decision": "allowed", "guaranteed": 8999}})
    violation = _variant(result, "B")["violations"][0]
    assert (violation["code"], violation["gap"]) == ("service_min", "0.01")
    assert result["selected"] == ["A"]


def test_m10_source_forbidden_or_unknown():
    forbidden = _run(lambda i: i["projects"]["D"].update(source_allowed=False))
    assert (forbidden["status"], forbidden["selected"], forbidden["worst_effect"]) == (
        "ok", ["B", "C"], "15")
    unknown = _run(lambda i: i["projects"]["D"].update(source_allowed=None))
    assert (unknown["status"], unknown["pending"]) == ("insufficient_data", ["D"])


def test_m14_one_hour_short():
    result = _run(_hours(144))
    assert (result["selected"], result["worst_effect"], result["hours_left"]) == (
        ["B", "C"], "15", 14)
    assert [(v["code"], v["gap"]) for v in _variant(result, "BD")["violations"]] == [
        ("capacity", "1")]


def test_m17_limit_109_20_admits_a_and_c():
    result = _run(_limit("109.20"))
    assert result["selected"] == ["A", "C"]
    assert round(Decimal(result["worst_effect"]), 2) == Decimal("21.54")


def test_m18_dearer_contract_changes_choice():
    def dearer(i):
        cost = i["projects"]["D"]["nominal_cost"]
        cost.update({c: str(Decimal(x) + Decimal("3.2")) for c, x in cost.items()})
    result = _run(dearer)
    assert (result["selected"], result["worst_effect"]) == (["B", "C"], "15")
    assert round(Decimal(_variant(result, "BD")["worst_effect"]), 2) == Decimal("14.57")
    assert result["service"]["jobs"]["forecast"] == "240"
    assert _run()["service"]["jobs"]["forecast"] == "252"


def _b_income(value):
    return lambda i: i["projects"]["B"]["additional_income"].update(S3=value)


@pytest.mark.parametrize("change, selected, effect", [
    pytest.param(None, ["A"], "10", id="T01"),
    pytest.param(_b_income("24.40"), ["B"], "10", id="T02"),
    pytest.param(_b_income("24.399896"), ["A"], "10", id="T03"),
    pytest.param(_hours(70), ["B"], "5", id="T04"),
    pytest.param(lambda i: i.update(june_limit="30"), ["B"], "5", id="T06"),
    pytest.param(_limit("67.20"), ["A"], "10", id="T07"),
    pytest.param(_limit("67.19"), ["B"], "5", id="T08"),
])
def test_report_cases(change, selected, effect):
    result = _run(change, codes="AB")
    assert (result["selected"], result["worst_effect"]) == (selected, effect)


def test_t03_near_tie_is_not_a_tie():
    assert _variant(_run(_b_income("24.399896"), codes="AB"), "B")["worst_effect"] == "9.9999"


def test_t05_no_feasible_plan():
    result = _run(_hours(59), codes="AB")
    assert (result["status"], result["selected"]) == ("no_feasible_plan", [])
    assert _variant(result, "B")["violations"][0]["gap"] == "1"


@pytest.mark.parametrize("weights, selected", [
    (("0.7", "0.3"), ["A"]), (("0.3", "0.7"), ["C"]), ((None, None), []),
])
def test_m16_tie_uses_approved_goal_weights(weights, selected):
    def tie(i):
        # Два плана с равными деньгами: первый закрывает одну цель, второй — другую.
        i["services"] = {g: dict(i["services"][g], minimum=i["services"][g]["base"], weight=w)
                         for g, w in zip(("health", "education"), weights)}
        i["projects"] = {k: dict(i["projects"]["C"], service_increment=inc) for k, inc in
                         (("A", {"health": 20}), ("C", {"education": 100}))}
        i["incompatible"] = [["A", "C"]]
    result = _run(tie, admissions={})
    assert result["selected"] == selected
    if not selected:
        assert (result["status"], result["missing"]) == ("insufficient_data", ["goal_weights"])


def test_gaps_stop_selection_before_search():
    budget = _run(_limit("-10"))
    assert (budget["status"], budget["gap"], budget["selected"]) == ("budget_gap", "10", [])
    hours = _run(_hours(-5))
    assert (hours["status"], hours["gap"], hours["selected"]) == ("resource_gap", 5, [])
    assert _run(lambda i: i["projects"]["A"].update(savings=""))["errors"] == [
        {"path": "projects.A.savings"}]


def test_report_balances_cash_and_hours():
    """Числовые признаки T01–T08 сверх самого выбора победителя."""
    base = _run(codes="AB")
    assert base["balances"]["S3"] == "41.8"
    assert base["progress"]["health"]["closed_pct"] == "60"
    tie = _run(_b_income("24.40"), codes="AB")
    assert tie["progress"]["health"]["closed_pct"] == "80"
    assert _variant(tie, "A")["worst_effect"] == _variant(tie, "B")["worst_effect"] == "10"
    hours = _run(_hours(70), codes="AB")
    assert _variant(hours, "A")["violations"][0]["gap"] == "10"
    late = _run(lambda i: i.update(june_limit="30"), codes="AB")
    assert late["cash"][0]["required"] == "28.35"
    assert _variant(late, "A")["violations"][0]["gap"] == "3.6"
    assert _run(_limit("67.20"), codes="AB")["balances"]["S3"] == "0"
    short = _run(_limit("67.19"), codes="AB")
    assert short["balances"]["S3"] == "10.49"
    assert _variant(short, "A")["violations"][0]["gap"] == "0.01"
