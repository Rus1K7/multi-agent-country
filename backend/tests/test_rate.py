"""Ставка ЦБ, проценты и пределы долга: A04, A05, M03, M18, M19, (ЦБ2), (ДГ1)–(ДГ3)."""
from fractions import Fraction as F

import pytest

from app.adapters.income_import import apply_income, read_book
from app.adapters.portfolio_adapter import (ChangeError, apply_changes, build_portfolio_snapshot,
                                            plan_inputs, with_budget)
from app.model.debt import debt_checks, interest, price_growth, rate_on
from tests.income_book import build
from tests.test_agents import _events, _rules_fired, _setup
from tests.test_alpha import CODES, _change, _decided, _gap, _limits

JANUARY, JULY = "2027-01-01", "2027-07-01"
RISE = {"next_rate_pct": "10", "announced": "2027-06-20", "effective": JULY}
TWICE = _change("debt:LOAN", "fixings", [JANUARY, JULY])


# ----- формулы -----

def _year(path, fixings):
    return [row["amount"] for row in interest(F(100), F(2, 100), path, fixings)]


@pytest.mark.parametrize("path, fixings, expected", [
    ([("", F(8, 100)), (JULY, F(10, 100))], [JANUARY], [10]),                 # A04
    ([("", F(8, 100)), (JULY, F(10, 100))], [JANUARY, JULY], [5, 6]),         # A05
    ([("", F(8, 100)), (JANUARY, F(10, 100))], [JANUARY], [12]),              # M19
    ([("", F(8, 100)), ("2027-07-02", F(10, 100))], [JANUARY, JULY], [5, 5]),  # на день позже фиксации
    ([("", F(8, 100)), ("2027-06-30", F(10, 100))], [JANUARY, JULY], [5, 6]),
    ([("", F(8, 100)), ("2026-12-15", F(9, 100))], [JANUARY], [11]),          # вступила до начала года
    ([("", F(8, 100)), (JULY, F(4, 100))], [JANUARY, "2027-04-01", JULY, "2027-10-01"],
     [F(5, 2), F(5, 2), F(3, 2), F(3, 2)]),
    ([("", F(-5, 100))], [JANUARY], [0]),                                     # купон не бывает отрицательным
])
def test_interest_follows_fixing_dates(path, fixings, expected):
    assert _year(path, fixings) == expected


def test_rate_path_does_not_depend_on_order():
    path = [(JULY, F(10)), ("", F(8)), ("2027-03-01", F(9))]
    assert [rate_on(path, d) for d in (JANUARY, "2027-03-01", "2027-06-30", JULY)] == [8, 9, 9, 10]


def test_price_growth_needs_the_contract_clause():
    grow = dict(base=F(40), agreed=F(8, 100), current=F(16, 100), passed=F(1), start=JANUARY)
    assert price_growth(**grow) == F(16, 5)
    assert price_growth(**{**grow, "passed": F(1, 2)}) == F(8, 5)
    assert price_growth(**{**grow, "passed": F(0)}) == 0
    assert price_growth(**{**grow, "start": JULY}) == F(8, 5)
    assert price_growth(**{**grow, "current": F(5, 100)}) == 0  # удешевление цену не меняет


def test_debt_limits_from_the_report():
    checks = debt_checks(opening=F(180), borrowing=F(80), repayment=F(80), balance_limit=F(200),
                         borrowing_limit=F(100), service={"S0": F(90), "S3": F(92)},
                         incomes={"S0": F(9850), "S3": F(9831)}, share=F(1, 100))
    assert [(c["code"], c["need"], c["limit"]) for c in checks] == [
        ("borrowing", 80, 100), ("balance", 180, 200), ("service", 92, F(9831, 100))]
    assert checks[-1]["scenario"] == "S3"


# ----- согласование -----

def _rate(**values):
    return _setup(rate=values)


def _coupons(process, code):
    return [row["amount"] for row in process.runs[-1]["snapshot"]["debt"]["coupons"][code]]


def test_a04_loan_waits_for_its_fixing_date():
    process = _decided(_rate(**RISE))
    assert _rules_fired(process, "BANK") == ["V02"]
    assert _coupons(process, "S0") == ["10"] and _limits(process) == ["150", "148", "129", "109"]


def test_a05_second_fixing_date_catches_the_rise():
    process = _decided(_rate(**RISE), [TWICE])
    assert _coupons(process, "S0") == ["5", "6"] and _limits(process)[0] == "149"
    # В стрессе ставка 10 % действует весь год, от июльского решения она не меняется.
    assert _coupons(process, "S1") == ["6", "6"] and _limits(process)[1:] == ["148", "129", "109"]


def test_m19_january_rate_changes_interest_but_not_taxes():
    before, after = _decided(), _decided(_rate(rate_pct="10"))
    assert _coupons(after, "S0") == ["12"] and _limits(after)[0] == "148"
    income = [[p.runs[-1]["snapshot"]["budget"][c]["income"] for c in CODES] for p in (before, after)]
    assert income[0] == income[1] == ["9850", "9850", "9831", "9831"]


def test_stress_is_never_softer_than_the_published_rate():
    process = _decided(_rate(**{**RISE, "next_rate_pct": "14"}), [TWICE])
    assert _coupons(process, "S0") == ["5", "8"] and _coupons(process, "S3") == ["6", "8"]


@pytest.mark.parametrize("values, rule", [
    ({"rate_pct": None}, "V03"), ({"next_rate_pct": "10"}, "V04"),
    ({"next_rate_pct": "10", "effective": JULY}, "V04"), ({"effective": JULY}, "V05"),
    ({**RISE, "announced": "2027-07-05"}, "V06")])
def test_incomplete_decision_is_not_used(values, rule):
    process = _decided(_rate(**values))
    run = process.runs[-1]
    assert _rules_fired(process, "BANK") == [rule]
    assert (process.status, run["waiting_for"]) == ("waiting", [{"kind": "rate", "subject": "RATE"}])
    assert _limits(process) == ["150", "148", "129", "109"]  # пока держится плановая ставка


@pytest.mark.parametrize("setup, changes, amount, source", [
    ({"rate_pct": "17"}, [], "0.69", "service"),
    ({}, [_change("debt:LOAN", "borrowing_limit", "70")], "10", "borrowing"),
    ({}, [_change("debt:LOAN", "balance_limit", "170")], "10", "balance"),
    ({}, [_change("debt:LOAN", "service_pct", "0.9")], "3.521", "service")])
def test_exceeded_debt_limit_stops_the_choice(setup, changes, amount, source):
    run = _decided(_rate(**setup), changes).runs[-1]
    assert (run["result"], run["chosen"]) == ("budget_gap", [])
    assert _gap(run) == ("alpha_debt", amount, None) and run["gap"]["source"] == source


def test_m18_contractor_credit_changes_the_winner():
    process = _decided(changes=[_change("credit:D", "index_pct", "16")])
    run = process.runs[-1]
    project = run["snapshot"]["projects"]["D"]
    assert project["growth"] == "3.2" and set(project["cost"].values()) == {"49.4"}
    pair = next(v for v in run["details"]["variants"] if v["projects"] == ["B", "D"])
    assert round(F(pair["worst_effect"]), 2) == F("14.57")
    assert (run["chosen"], run["effect"]) == (["B", "C"], "15.00")
    assert run["details"]["service"]["jobs"]["forecast"] == "240"
    assert round(F(run["details"]["progress"]["jobs"]["target_pct"]), 2) == F("92.31")
    # Остальное прежнее: ставка ЦБ сама цену проекта не меняет.
    assert _limits(process) == ["150", "148", "129", "109"]
    rate_only = _decided(_rate(rate_pct="10")).runs[-1]
    assert rate_only["snapshot"]["projects"]["D"]["growth"] == "0"
    assert round(F(rate_only["details"]["progress"]["jobs"]["target_pct"]), 2) == F("96.92")


def test_m03_progress_to_the_goal():
    progress = _decided().runs[-1]["details"]["progress"]
    assert progress["health"] == {"target_pct": "96", "closed_pct": "80"}
    assert progress["education"]["closed_pct"] == "0"


def test_book_and_older_plans_have_loan_terms():
    data = read_book(build())["data"]
    snapshot = build_portfolio_snapshot(apply_income(plan_inputs(), data, 1))
    assert [sum(F(r["amount"]) for r in snapshot["debt"]["coupons"][c]) for c in CODES] == [
        F(data["scenarios"][c]["interest"]) for c in CODES]
    old = plan_inputs()
    del old["budget"]["debt"], old["budget"]["credit"], old["budget"]["parameters"]["debt"]
    for row in old["budget"]["scenarios"].values():
        del row["rate"]
    assert with_budget(old) == plan_inputs()


@pytest.mark.parametrize("target, field, value", [
    ("debt:LOAN", "fixings", []), ("debt:LOAN", "fixings", [JULY]), ("debt:LOAN", "fixings", JANUARY),
    ("debt:LOAN", "fixings", [JANUARY, JANUARY]), ("debt:LOAN", "fixings", [JANUARY, "2027-07-15"]),
    ("debt:LOAN", "fixings", [JANUARY, 7]), ("debt:LOAN", "service_pct", "101"),
    ("debt:LOAN", "balance_limit", "-1"), ("debt:OTHER", "balance_limit", "1"),
    ("credit:D", "index_pct", "101"), ("credit:D", "from", "2028-01-01"), ("credit:D", "base", None),
    ("credit:A", "index_pct", "16")])
def test_wrong_terms_are_rejected(target, field, value):
    with pytest.raises(ChangeError):
        apply_changes(plan_inputs(), [_change(target, field, value)])


def test_decision_dates_reach_finance():
    report, = [e["payload"] for e in _events(_decided(_rate(**RISE)), "rate.report")]
    assert (report["announced"], report["effective"], report["next_rate_pct"]) == ("2027-06-20", JULY, "10")
