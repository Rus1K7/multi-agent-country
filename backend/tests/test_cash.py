"""Сроки платежей: A01–A03, (3а), (14). Случайные случаи сверяются с полным перебором."""
import itertools
import random
from fractions import Fraction as F

import pytest

from app.adapters.income_import import apply_income, read_book
from app.adapters.portfolio_adapter import (ChangeError, apply_changes, build_portfolio_snapshot,
                                            plan_inputs, with_budget)
from app.model.cash import Line, deviation, first_gap, fixed_line, least, needs, schedule
from tests.income_book import build
from tests.test_agents import _events, _setup
from tests.test_alpha import _decided


def _f(*values):
    return [F(v) for v in values]


SERVICES = fixed_line("OB-1", _f(30, 30, 60))            # 120 долями 25, 25 и 50 %
WORKS = Line("OB-2", F(60), _f(0, 0, 0), _f(0, 60, 60), _f(0, 40, 20))
INTEREST = fixed_line("OB-3", _f(0, 0, 10))
TABLE_4 = [SERVICES, WORKS, INTEREST]


def test_a01_schedule_from_table_4():
    limits = _f(30, 90, 190)
    assert first_gap(TABLE_4, limits) is None
    plan = schedule(TABLE_4, limits)
    assert plan["OB-2"] == [0, 30, 30]
    assert [sum(row[t] for row in plan.values()) for t in range(3)] == [30, 60, 100]
    assert deviation(TABLE_4, plan) == 20


def test_a02_first_gap_keeps_the_obligation():
    assert first_gap(TABLE_4, _f(30, 55, 190)) == (1, 5, ["OB-1"])
    with pytest.raises(ValueError):
        schedule(TABLE_4, _f(30, 55, 190))


def test_a03_border_moves_all_works_to_december():
    plan = schedule(TABLE_4, _f(30, 60, 190))
    assert plan["OB-2"] == [0, 0, 60]


def test_enough_money_leaves_the_request_unchanged():
    assert schedule(TABLE_4, _f(30, 100, 190))["OB-2"] == WORKS.wish


def test_money_that_comes_later_does_not_help():
    late = [fixed_line("X", _f(10, 0))]
    assert first_gap(late, _f(9, 100)) == (0, 1, ["X"])


def test_least_need_respects_upper_bounds():
    # К декабрю можно отложить не больше 20, поэтому 40 обязательны уже в июне.
    line = Line("X", F(60), _f(0, 10, 0), _f(0, 60, 20), _f(0, 50, 10))
    assert least(line) == [0, 40, 60]
    assert needs([line, SERVICES], 3) == [30, 100, 180]


def test_equal_schedules_are_ordered_by_date_and_code():
    first = Line("A", F(10), _f(0, 0), _f(10, 10), _f(10, 0))
    second = Line("B", F(10), _f(0, 0), _f(10, 10), _f(10, 0))
    # Перенести надо 10 из 20, строки равны: в первой ячейке у A меньший платёж.
    assert schedule([second, first], _f(10, 20)) == {"A": [0, 10], "B": [10, 0]}


def _random_line(rng, code, size):
    wish = [rng.randint(0, 3) for _ in range(size)]
    low = [rng.randint(0, w) for w in wish]
    high = [w + rng.randint(0, 3) for w in wish]
    return Line(code, F(sum(wish)), _f(*low), _f(*high), _f(*wish))


def _all_plans(line):
    options = [range(int(a), int(b) + 1) for a, b in zip(line.low, line.high)]
    return [p for p in itertools.product(*options) if sum(p) == line.total]


def test_schedule_agrees_with_brute_force():
    """400 случайных реестров: тот же ответ, что у перебора всех целых графиков."""
    rng, checked, gaps = random.Random(7), 0, 0
    for _ in range(400):
        size = rng.choice((2, 3))
        lines = [_random_line(rng, code, size) for code in "AB"]
        limits = list(itertools.accumulate(rng.randint(0, 6) for _ in range(size)))
        best = None
        for plans in itertools.product(*map(_all_plans, lines)):
            totals = list(itertools.accumulate(sum(p[t] for p in plans) for t in range(size)))
            if any(x > y for x, y in zip(totals, limits)):
                continue
            away = sum(abs(p[t] - line.wish[t]) for p, line in zip(plans, lines) for t in range(size))
            key = (away, [p[t] for t in range(size) for p in plans])
            best = min(best, key) if best else key
        assert (first_gap(lines, _f(*limits)) is None) == (best is not None)
        if best is None:
            gaps += 1
            continue
        plan = schedule(lines, _f(*limits))
        assert (deviation(lines, plan), [plan[c][t] for t in range(size) for c in "AB"]) == best
        checked += 1
    assert checked > 100 and gaps > 50


def test_fifty_lines_are_fast():
    rng = random.Random(1)
    lines = [_random_line(rng, f"L{i:02}", 3) for i in range(50)]
    limits = [x + 5 for x in needs(lines, 3)]
    plan = schedule(lines, limits)
    assert all(sum(plan[line.code]) == line.total for line in lines)


# ----- касса и реестр в согласовании -----

JUNE = "2027-06-30"


def _cash(**available):
    """Сведения Казначейства: _cash(june="55")."""
    setup = _setup()
    days = {"march": "2027-03-31", "june": JUNE, "december": "2027-12-31"}
    for fact in setup["facts"]:
        for name, value in available.items():
            if fact["name"] == "cash" and fact["project_code"] == f"CASH-{days[name]}":
                fact["values"]["available"] = value
    return setup


def _row(**changes):
    return {"title": "Ремонт", "agency": "HEALTH", "basis": "Договор № 3", "source": "GENERAL",
            "quantity": "0", "tariff": "0", "fixed": "20",
            "schedule": {"kind": "flexible", "values": {JUNE: "20", "2027-12-31": "0"}}, **changes}


def _paid(process, code):
    line, = [x for x in process.runs[-1]["details"]["payments"]["lines"] if x["code"] == code]
    return list(line["amounts"].values())


def test_tables_4_and_5_hold_together():
    process = _decided()
    run = process.runs[-1]
    general = [r for r in run["snapshot"]["calendar"] if r["source"] == "GENERAL"]
    assert [(r["total"], str(F(r["tied"]) + F(r["obligations"])), r["reserve"], r["left"])
            for r in general] == [("2500", "2450", "50", "0"), ("5000", "4875", "50", "75"),
                                  ("9961", "9802", "50", "109")]
    assert general[-1]["scenario"] == "S3"
    assert (_paid(process, "OB-1"), _paid(process, "OB-2")) == (["30", "30", "60"], ["0", "30", "30"])
    assert run["details"]["payments"]["moved"] == "20"


def test_a02_treasury_names_date_and_amount():
    process = _decided(_cash(june="55"))
    run = process.runs[-1]
    decision, = [e["payload"] for e in _events(process, "cash.decision")
                 if e["payload"]["decision"] == "denied"]
    assert (decision["date"], decision["shortage"], decision["rule_code"]) == (JUNE, "5", "K10")
    assert (run["result"], run["chosen"]) == ("cash_gap", [])
    assert run["gap"] == {"rule": "alpha_cash", "amount": "5", "date": JUNE, "source": "CONTRACTS",
                          "codes": ["OB-1"]}
    assert "payments" not in run["details"]
    # Долг не списан: строка реестра и сумма за год прежние.
    assert run["snapshot"]["budget"]["S0"]["obligations"] == "9800"


def test_a03_june_border():
    process = _decided(_cash(june="60"))
    assert _paid(process, "OB-2") == ["0", "0", "60"] and process.runs[-1]["chosen"] == ["B", "D"]


def test_first_gap_is_the_earliest_one():
    run = _decided(_cash(march="29", june="0")).runs[-1]
    assert (run["gap"]["date"], run["gap"]["amount"]) == ("2027-03-31", "1")


def test_unknown_cash_is_not_a_consent():
    process = _decided(_cash(june=None))
    run = process.runs[-1]
    assert (process.status, run["preliminary"]) == ("waiting", True)
    assert run["waiting_for"] == [{"kind": "cash", "subject": f"CASH-{JUNE}"}]
    # О неподтверждённом сроке расчёт не утверждает, что денег хватает.
    assert [r["date"] for r in run["snapshot"]["calendar"] if r["source"] == "CONTRACTS"] == [
        "2027-03-31", "2027-12-31"]


def test_money_tied_to_contracts_is_not_free():
    # К июню держат на 10 больше: у проектов на 10 меньше, за год ничего не изменилось.
    process = _decided(_cash(june="100"))
    assert [r["left"] for r in process.runs[-1]["snapshot"]["calendar"]
            if r["source"] == "GENERAL"] == ["0", "65", "109"]
    # Лишние 10 остаются связанными, пока Казначейство их не освободит.
    cheaper = [{"object": "obligation:OB-2", "field": "terms", "value": _row(
        source="CONTRACTS", fixed="50", schedule={"kind": "flexible", "values": {
            JUNE: "30", "2027-12-31": "20"}})}]
    kept, freed = _decided(changes=cheaper), _decided(_cash(december="170"), cheaper)
    assert [p.runs[-1]["snapshot"]["budget"]["S3"]["idle"] for p in (kept, freed)] == ["10", "0"]
    assert [p.runs[-1]["snapshot"]["scenarios"]["S3"]["limit"] for p in (kept, freed)] == ["109", "119"]


def test_schedule_is_chosen_together_with_projects():
    """Как в M40: заявка ведомства не должна вытеснить проект, если срок можно подвинуть."""
    changes = [{"object": "obligation:RP-3", "field": "new", "value": _row()},
               {"object": f"cash:{JUNE}", "field": "limit", "value": "40"},
               {"object": "scenario:S3", "field": "limit", "value": "150"}]
    process = _decided(changes=changes)
    run = process.runs[-1]
    # По заявке в июне осталось бы 20 млн, а проекту А нужно 33,6.
    assert run["chosen"] == ["A"] and run["snapshot"]["cash"][0]["limit"] == "40"
    assert _paid(process, "RP-3") == ["0", "6.4", "13.6"]
    # Жёсткий срок подвинуть нельзя, и проект не проходит.
    fixed = _row(schedule={"kind": "amounts", "values": {JUNE: "20"}})
    changes[0] = {**changes[0], "value": fixed}
    blocked = _decided(changes=changes)
    assert blocked.runs[-1]["snapshot"]["cash"][0]["limit"] == "20"
    assert blocked.runs[-1]["chosen"] == []


def test_new_obligation_reduces_the_limit_once():
    process = _decided(changes=[{"object": "obligation:RP-3", "field": "new", "value": _row(fixed="5",
        schedule={"kind": "amounts", "values": {"2027-12-31": "5"}})}])
    row = process.runs[-1]["snapshot"]["budget"]["S3"]
    assert (row["obligations"], row["limit"]) == ("9807", "104")


def _rejected(code, field, value):
    with pytest.raises(ChangeError) as exc:
        apply_changes(plan_inputs(), [{"object": f"obligation:{code}", "field": field, "value": value}])
    return exc.value.message


def test_a11_shares_must_give_the_whole_sum():
    text = _rejected("RP-3", "new", _row(schedule={"kind": "shares", "values": {
        "2027-03-31": "25", JUNE: "25", "2027-12-31": "45"}}))
    assert "95 %" in text and "100 %" in text


def test_a12_repeated_code_goes_back_for_reconciliation():
    row = _row(quantity="12", tariff="10", fixed="0", schedule={"kind": "amounts", "values": {JUNE: "120"}})
    inputs = apply_changes(plan_inputs(), [{"object": "obligation:C-01", "field": "new", "value": row}])
    with pytest.raises(ChangeError, match="C-01 уже есть"):
        apply_changes(inputs, [{"object": "obligation:C-01", "field": "new", "value": row}])
    assert "OB-1 уже есть" in _rejected("OB-1", "new", row)


@pytest.mark.parametrize("code, field, value", [
    ("RP-3", "terms", _row()), ("RP-3", "new", None), ("rp 3", "new", _row()),
    ("RP-3", "new", _row(agency="NORTH")), ("RP-3", "new", _row(source="FUND")),
    ("RP-3", "new", _row(fixed="0")), ("RP-3", "new", _row(fixed="-5")), ("RP-3", "new", _row(title=" ")),
    ("RP-3", "new", {**_row(), "note": "лишнее"}), ("RP-3", "new", _row(schedule="июнь")),
    ("RP-3", "new", _row(schedule={"kind": "amounts", "values": {JUNE: "19"}})),
    ("RP-3", "new", _row(schedule={"kind": "amounts", "values": {"2027-07-15": "20"}})),
    ("RP-3", "new", _row(schedule={"kind": "amounts", "values": {JUNE: "20"}, "min": {JUNE: "1"}})),
    ("RP-3", "new", _row(schedule={"kind": "flexible", "values": {JUNE: "20"}, "max": {JUNE: "10"}})),
    ("RP-3", "new", _row(schedule={"kind": ["flexible"], "values": {JUNE: "20"}}))])
def test_wrong_register_rows_are_rejected(code, field, value):
    assert _rejected(code, field, value)


def test_older_plans_get_missing_parts_but_not_removed_rows():
    removed = apply_changes(plan_inputs(), [{"object": "obligation:OB-2", "field": "terms", "value": None}])
    assert list(with_budget(removed)["budget"]["obligations"]) == ["OB-1"]
    old = plan_inputs()
    del old["budget"]["obligations"], old["budget"]["cash"], old["budget"]["parameters"]["repayment"]
    old["budget"]["policy"]["fund"]["approved"] = "5"
    budget = with_budget(old)["budget"]
    assert budget["parameters"]["repayment"] == "80" and list(budget["obligations"]) == ["OB-1", "OB-2"]
    assert budget["policy"]["fund"]["approved"] == "5"


def test_june_cash_follows_the_book_calendar():
    data = read_book(build())["data"]
    row = next(r for r in data["rows"] if F(r["calendar"][1]) >= 10)

    def june():
        snapshot = build_portfolio_snapshot(apply_income(plan_inputs(), data, 1))
        found = next(r for r in snapshot["calendar"] if (r["date"], r["source"]) == (JUNE, "GENERAL"))
        return F(found["total"]), F(found["left"])
    before = june()
    first, second, third = map(F, row["calendar"])
    row["calendar"] = [str(first), str(second - 10), str(third + 10)]  # 10 млн придут позже
    assert june() == (before[0] - 10, before[1] - 10)
