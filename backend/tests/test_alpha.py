"""«Альфа»: фонд, чрезвычайный резерв и лимиты проектов. A06–A10, M12, S0–S3."""
import json
from fractions import Fraction as F

import pytest

from app.adapters.income_import import apply_income, read_book
from app.adapters.portfolio_adapter import (ChangeError, apply_changes, build_portfolio_snapshot,
                                            load_inputs, plan_inputs)
from app.agents.process import load
from app.model.alpha import aid_payment, emergency_reserve, fund_transfer
from app.model.nordgard_model import Invalid
from tests.income_book import build
from tests.test_agents import _answer, _events, _rules_fired, _setup, _started

FUND = dict(assets=F(1000), rate=F(4, 100), liquidity=F(30), paid=F(0), share=F(1, 2),
            ceiling=F(25), approved=F(20))
CODES = ("S0", "S1", "S2", "S3")


# ----- формулы -----

def test_a06_reserve_from_loss_history():
    assert emergency_reserve(F(10), [F(x) for x in (40, 0, 60, 20, 10)], F(8, 10)) == 50


@pytest.mark.parametrize("losses, coverage, expected", [
    ([40, 0, 60, 20, 10], F(81, 100), 60),  # 4,05 -> пятое наблюдение
    ([40, 0, 60, 20, 10], F(1), 60),
    ([40, 0, 60, 20, 10], F(1, 100), 0),    # год без потерь — тоже наблюдение
    ([0, 0, 0], F(8, 10), 0),
    ([7], F(1, 2), 7),
])
def test_quantile_takes_observation_rounded_up(losses, coverage, expected):
    assert emergency_reserve(F(0), [F(x) for x in losses], coverage) == expected


def test_no_history_is_not_zero_risk():
    assert emergency_reserve(F(10), [], F(8, 10)) is None


def test_a07_new_claim_is_limited_by_three_conditions():
    aid = dict(reserve=F(50), accepted=F(30), paid=F(12), need=F(25), cash=F(15), authority=F(22))
    assert aid_payment(**aid) == {"left": 38, "free": 20, "payable": 15, "uncovered": 10}
    assert aid_payment(**{**aid, "cash": F(100)})["payable"] == 20      # свободный остаток
    assert aid_payment(**{**aid, "cash": F(100), "authority": F(5)})["payable"] == 5
    broken = aid_payment(**{**aid, "accepted": F(60)})                  # обещали больше резерва
    assert (broken["free"], broken["payable"], broken["uncovered"]) == (-10, 0, 25)


@pytest.mark.parametrize("change, total", [
    ({}, 20), ({"approved": F(40)}, 20), ({"assets": F(2000), "approved": F(40)}, 25),
    ({"liquidity": F(7)}, 7), ({"rate": F(-3, 100)}, 0), ({"approved": F(5)}, 5),
    ({"assets": F(2000), "approved": F(10), "paid": F(8)}, 10),  # разрешение уже частично выбрано
    ({"paid": F(8)}, 20), ({"paid": F(8), "liquidity": F(7)}, 15),
    ({"stopped": True}, 0), ({"paid": F(8), "stopped": True}, 8),  # A10
    ({"paid": F(22)}, 22),  # уже больше разрешённого: новых переводов нет, возврата тоже
])
def test_fund_transfer(change, total):
    assert fund_transfer(**{**FUND, **change})["total"] == total


def test_fund_share_above_half_is_rejected():
    with pytest.raises(Invalid):
        fund_transfer(**{**FUND, "share": F(51, 100)})


# ----- баланс и согласование -----

def _decided(setup=None, changes=(), **options):
    process = _started(setup=setup, inputs=apply_changes(plan_inputs(), list(changes)), **options)
    _answer(process)
    return process


def _limits(process):
    return [process.runs[-1]["snapshot"]["scenarios"][c]["limit"] for c in CODES]


def _gap(run):
    return run["gap"]["rule"], run["gap"]["amount"], run["gap"]["date"]


def _free(process):
    """Свободно для проектов в общей кассе к каждому сроку."""
    return [row["left"] for row in process.runs[-1]["snapshot"]["calendar"] if row["source"] == "GENERAL"]


def _change(target, field, value):
    return {"object": target, "field": field, "value": value}


def test_limits_follow_from_the_balance():
    process = _decided()
    assert _limits(process) == ["150", "148", "129", "109"]
    rows = process.runs[-1]["snapshot"]["budget"]
    for code, cap in zip(CODES, ("10000", "10000", "9981", "9961")):
        row = {k: F(v) for k, v in rows[code].items()}
        assert row["cap"] == F(cap) == (row["income"] + row["fund"] + row["opening"]
                                        + row["borrowing"] - row["contribution"])
        assert row["limit"] == (row["cap"] - row["obligations"] - row["reserve"] - row["extra"]
                                - row["subsidies"] + row["manual"])
        assert row["manual"] == 0
    assert [rows[c]["fund"] for c in CODES] == ["20", "20", "20", "0"]
    assert process.runs[-1]["snapshot"]["reserve"]["amount"] == "50"
    assert process.runs[-1]["chosen"] == ["B", "D"]


def test_reports_agree_with_the_planned_balance():
    """Учебные сведения фонда и службы ЧС дают те же числа, что и отчёт."""
    planned = build_portfolio_snapshot(plan_inputs())
    assert [planned["scenarios"][c]["limit"] for c in CODES] == _limits(_decided())
    # План, созданный до появления баланса, считается по-прежнему.
    old = build_portfolio_snapshot(load_inputs())
    assert old["scenarios"] == planned["scenarios"] and old["budget"] is None


def test_a10_deficit_stops_only_future_transfers():
    process = _decided(_setup(fund={"paid": "8", "real_capital": "990"}))
    assert _rules_fired(process, "FUND") == ["I01"]
    report, = _events(process, "fund.report")
    assert (report["payload"]["decision"], report["payload"]["capital_gap"]) == ("denied", "10")
    fund = process.runs[-1]["snapshot"]["fund"]
    assert set(fund["future"].values()) == {"0"} and set(fund["total"].values()) == {"8"}
    assert _limits(process) == ["138", "136", "117", "117"]


def test_deficit_is_known_even_without_liquidity():
    process = _decided(_setup(fund={"real_capital": "990", "liquidity": None}))
    assert _rules_fired(process, "FUND") == ["I01"] and process.status == "review"


@pytest.mark.parametrize("field, rule, total", [
    ("paid", "I03", "0"), ("protected", "I03", "8"), ("liquidity", "I04", "8")])
def test_missing_fund_data_is_not_a_consent(field, rule, total):
    process = _decided(_setup(fund={"paid": "8", field: None}))
    run = process.runs[-1]
    assert _rules_fired(process, "FUND") == [rule]
    assert (process.status, run["preliminary"]) == ("waiting", True)
    assert run["waiting_for"] == [{"kind": "fund", "subject": "FUND"}]
    assert run["next_action"] == "resolve_manually"
    assert set(run["snapshot"]["fund"]["total"].values()) == {total}


def test_fund_that_nobody_controls_keeps_the_plan_waiting():
    setup = _setup()
    setup["edges"] = [e for e in setup["edges"] if e["from"] != "source:FUND"]
    process = _decided(setup)
    assert process.runs[-1]["waiting_for"] == [{"kind": "fund", "subject": "FUND"}]


def test_reserve_growth_reduces_limit_and_june():
    process = _decided(_setup(losses={"old_claims": "0", "losses": ["45", "0", "60", "20", "10"]}))
    snapshot = process.runs[-1]["snapshot"]
    assert snapshot["reserve"]["amount"] == "45"
    assert _limits(process) == ["155", "153", "134", "114"]
    assert _free(process) == ["5", "80", "114"]
    assert snapshot["cash"][0]["limit"] == "80"


def test_a08_missing_hours_stop_the_choice():
    process = _decided(changes=[_change("resource:hours", "total", 845)])
    run = process.runs[-1]
    assert (run["result"], run["chosen"]) == ("resource_gap", [])
    assert _gap(run) == ("alpha_resource", "5", None)
    # Те же часы служба ЧС может занять сама.
    busy = _decided(_setup(losses={"hours_reserved": 185}))
    assert busy.runs[-1]["gap"]["amount"] == "5"


def test_a09_reserve_above_the_balance():
    process = _decided(_setup(losses={"old_claims": "170"}), scenario_codes=["S0"])
    run = process.runs[-1]
    assert run["snapshot"]["reserve"]["amount"] == "210"
    assert (run["result"], run["chosen"], run["approval_allowed"]) == ("budget_gap", [], False)
    assert _gap(run) == ("alpha_budget", "10", None)
    assert run["next_action"] == "change_plan"


def test_m12_without_history_only_an_approved_amount_counts():
    setup = _setup(losses={"losses": None})
    waiting = _decided(setup)
    run = waiting.runs[-1]
    assert _rules_fired(waiting, "EMERGENCY") == ["N02"]
    assert (waiting.status, run["preliminary"]) == ("waiting", True)
    assert run["waiting_for"] == [{"kind": "reserve_approval", "subject": "RESERVE"}]
    assert run["snapshot"]["reserve"]["amount"] is None
    assert _limits(waiting)[3] == "109"  # до решения держится плановый резерв, а не ноль

    approved = _decided(setup, [_change("reserve:RESERVE", "approved",
                                        {"amount": "35", "basis": "Постановление 7"})])
    reserve = approved.runs[-1]["snapshot"]["reserve"]
    assert (reserve["basis"], reserve["amount"], reserve["document"]) == (
        "approved", "45", "Постановление 7")
    assert approved.status == "review" and _limits(approved)[3] == "114"


def test_approved_amount_does_not_replace_history():
    process = _decided(changes=[_change("reserve:RESERVE", "approved",
                                        {"amount": "1", "basis": "Постановление 7"})])
    assert process.runs[-1]["snapshot"]["reserve"]["amount"] == "50"


@pytest.mark.parametrize("day, june, result, chosen", [
    ("2027-12-31", "75", "ok", ["A"]), ("2027-06-30", "40", "ok", ["A"]),
    ("2027-03-31", "40", "cash_gap", [])])
def test_extra_aid_is_held_from_its_date(day, june, result, chosen):
    process = _decided(changes=[_change("reserve:RESERVE", "extra", {
        "amount": "35", "basis": "Закон о помощи", "from": day})])
    run = process.runs[-1]
    assert _limits(process)[3] == "74"
    assert run["snapshot"]["cash"][0]["limit"] == june
    assert (run["result"], run["chosen"]) == (result, chosen)
    if result == "cash_gap":
        assert _gap(run) == ("alpha_cash", "35", "2027-03-31") and run["gap"]["source"] == "GENERAL"


def test_gap_from_unconfirmed_sums_is_not_final():
    process = _decided(_setup(fund={"paid": None}), scenario_codes=["S0"],
                       changes=[_change("scenario:S0", "limit", "15")])
    run = process.runs[-1]
    assert (run["result"], run["preliminary"], run["gap"]["amount"]) == ("insufficient_data", True, "5")


def test_manual_limit_is_shown_as_a_separate_line():
    process = _decided(changes=[_change("scenario:S3", "limit", "109.2")])
    row = process.runs[-1]["snapshot"]["budget"]["S3"]
    assert (row["limit"], row["manual"]) == ("109.2", "0.2")
    assert process.runs[-1]["chosen"] == ["A", "C"]


def test_balance_follows_the_income_book():
    data = read_book(build())["data"]
    inputs = apply_income(plan_inputs(), data, 1)
    process = _started(inputs=inputs)
    _answer(process)
    rows = process.runs[-1]["snapshot"]["budget"]
    assert _limits(process) == [data["scenarios"][c]["limit"] for c in CODES]
    assert [rows[c]["income"] for c in CODES] == [data["scenarios"][c]["income"] for c in CODES]


@pytest.mark.parametrize("target, field, value", [
    ("fund:FUND", "share_pct", "51"), ("fund:FUND", "ceiling", "-1"), ("fund:FUND", "approved", None),
    ("fund:FUND", "approved", 20), ("fund:OTHER", "approved", "20"), ("fund:FUND", "coverage_pct", "80"),
    ("reserve:RESERVE", "coverage_pct", "0"), ("reserve:RESERVE", "coverage_pct", "101"),
    ("reserve:RESERVE", "approved", {"amount": "35"}),
    ("reserve:RESERVE", "approved", {"amount": "35", "basis": " "}),
    ("reserve:RESERVE", "extra", {"amount": "35", "basis": "Закон"}),
    ("reserve:RESERVE", "extra", {"amount": "35", "basis": "Закон", "from": "2027-05-01"}),
    ("cash:2027-06-30", "limit", "много"), ("cash:2027-06-30", "limit", None)])
def test_wrong_decisions_are_rejected(target, field, value):
    with pytest.raises(ChangeError):
        apply_changes(plan_inputs(), [_change(target, field, value)])


def test_agencies_send_only_totals():
    process = _decided()
    fund, = _events(process, "fund.report")
    assert "protected" not in fund["payload"] and "real_capital" not in fund["payload"]
    secret = load("expanded_v2")
    owned = {f["owner"] for f in secret["facts"] if f["name"] in ("fund", "losses")}
    assert owned == {"FUND", "EMERGENCY"}
    for other in ("HEALTH", "TREASURY", "EDU"):
        assert "fund.report" not in json.dumps(process.view(other))
