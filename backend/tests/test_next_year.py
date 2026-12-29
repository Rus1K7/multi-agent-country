"""Формулы (18)–(20) и пересчёт свободной части: M29, M30."""
from fractions import Fraction as F

import pytest

from app.agents.process import load
from app.model.execution import carried, closing_balance, forecast_errors, next_income
from app.services.approval_service import control_checks
from app.services.execution_service import INDICATORS, passport
from tests.test_agents import _setup
from tests.test_alpha import _change, _decided

JUNE, DECEMBER = "2027-06-30", "2027-12-31"


def test_m29_only_the_new_part_of_the_increment_is_added():
    assert next_income(F(9850), [(F(8), F(5))]) == (9853, [3])
    assert next_income(F(9850), [(F(8), F(8))])[0] == 9850
    # Учтённую часть выделить нельзя: остаётся базовый прогноз.
    assert next_income(F(9850), [(F(8), None), (F(2), F(0))]) == (9852, [0, 2])


def test_m29_contract_is_carried_once():
    assert carried({"B": (F("56.7"), F("28.35")), "OB-1": (F(120), F(120)), "D": (F("46.2"), F(0))}) == [
        ("B", F("28.35")), ("D", F("46.2"))]


def test_closing_balance_of_the_planned_year():
    # План S0: 47,10 остатка, 50 резерва и 20 удержания остаются на счетах.
    assert closing_balance(F(100), F(9850), F(20), F(80), F(30), F("9902.9")) == F("117.1")


def test_m30_mean_and_absolute_error():
    errors = forecast_errors([(F(102), F(99)), (F(50), F(51))])
    assert (errors["mean"], errors["absolute"], errors["count"]) == (-1, 2, 2)
    assert (errors["low"], errors["high"]) == (-3, 1) and forecast_errors([]) is None


def test_indicator_owner_is_the_one_from_the_graph():
    owners = {e["from"].split(":")[1]: e["to"].split(":")[1] for e in load("expanded_v2")["edges"]
              if e["relation"] == "owned_by"}
    for info in INDICATORS.values():
        assert owners.get(info["code"], info["owner"]) == info["owner"]


def test_unit_is_converted_once():
    row = passport(_decided().runs[-1], "health")
    assert (row["forecast"], row["guaranteed"], row["minimum"], row["target"]) == ("9600", "9000", "9000", "10000")
    assert passport(_decided().runs[-1], "jobs")["forecast"] == "252"


def _executed(paid, changes=(), **facts):
    setup = _setup(**facts)
    setup["executed"] = paid
    return _decided(setup, changes)


def test_started_project_stays_in_the_new_version():
    # Без платежей удорожание Г меняет выбор на Б + В, а начатый Г остаётся.
    dearer = [_change("credit:D", "index_pct", "16")]
    assert _decided(changes=dearer).runs[-1]["chosen"] == ["B", "C"]
    run = _executed({"D": {JUNE: "10"}}, dearer).runs[-1]
    assert run["chosen"] == ["B", "D"]
    missing = next(v for v in run["details"]["variants"] if v["projects"] == ["B", "C"])
    assert [x for x in missing["violations"] if x["code"] == "committed"][0]["project"] == "D"


def test_paid_part_of_a_contract_cannot_be_moved():
    changes = [_change("obligation:RP-3", "new", {
        "title": "Ремонт", "agency": "HEALTH", "basis": "Договор № 3", "source": "GENERAL", "quantity": "0",
        "tariff": "0", "fixed": "20", "schedule": {"kind": "flexible", "values": {JUNE: "20", DECEMBER: "0"}}}),
        _change(f"cash:{JUNE}", "limit", "40"), _change("scenario:S3", "limit", "150")]

    def june(paid):
        run = _executed(paid, changes).runs[-1]
        return run["chosen"], next(x["amounts"][JUNE] for x in run["details"]["payments"]["lines"]
                                   if x["code"] == "RP-3")
    # Проекту А нужно 33,6 из 40. Без платежей ремонт уступает ему, оплаченные 10 вернуть нельзя.
    assert june({}) == (["A"], "6.4") and june({"RP-3": {JUNE: "5"}}) == (["A"], "6.4")
    assert june({"RP-3": {JUNE: "10"}}) == (["B"], "11.65")


def test_control_checks_that_paid_sums_fit():
    assert all(row["ok"] for row in control_checks(_executed({"B": {JUNE: "28.35"}, "OB-1": {"2027-03-31": "30"}})))
    process = _executed({"B": {JUNE: "30"}})
    assert [row["code"] for row in control_checks(process) if not row["ok"]] == ["executed"]
    gone = _executed({"RP-9": {JUNE: "1"}})
    failed, = [row for row in control_checks(gone) if not row["ok"]]
    assert failed["code"] == "executed" and "RP-9" in failed["note"]


@pytest.mark.parametrize("value, rule, shortage, below", [
    (8900, "D01", 700, 100), (8999, "D01", 601, 1), (9000, "D02", 600, None), (9599, "D02", 1, None),
    (9600, "D03", None, None), (12000, "D03", None, None)])
def test_rules_judge_the_fact(value, rule, shortage, below):
    from app.services.execution_service import _compare
    process = _decided()
    found = _compare(process, passport(process.runs[-1], "health"), {"period": "2027", "value": value}, 1)
    assert (found["rule"], found["shortage"], found["below"]) == (
        rule, None if shortage is None else str(shortage), None if below is None else str(below))
