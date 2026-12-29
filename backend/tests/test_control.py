"""Роспись (13) и независимая сверка финконтроля: M27, β6, β7."""
import copy
from fractions import Fraction as F

import pytest

from app.adapters.allocation import CUTS
from app.adapters.income_import import apply_income, read_book
from app.adapters.portfolio_adapter import plan_inputs
from app.model import portfolio
from app.model.control import verify
from app.services.approval_service import control_checks
from tests.income_book import build
from tests.test_agents import _answer, _started
from tests.test_alpha import CODES, _change, _decided

JUNE, DECEMBER = "2027-06-30", "2027-12-31"


def _allocation(process):
    return process.runs[-1]["details"]["allocation"]


def _part(content, cut, code, scenario):
    return next(F(row["amounts"][scenario]) for row in content["cuts"][cut] if row["code"] == code)


def _failed(process):
    return [row["code"] for row in control_checks(process) if not row["ok"]]


def test_m27_two_scenarios_add_up():
    content = _allocation(_decided())
    for scenario, parts, total in (("S0", ("9800", "50", "102.9", "47.1"), 10000),
                                   ("S3", ("9802", "50", "102.9", "6.1"), 9961)):
        found = [_part(content, "article", "OR", scenario), _part(content, "article", "RCH", scenario),
                 _part(content, "article", "FGU", scenario) + _part(content, "article", "GIR", scenario),
                 _part(content, "article", "O", scenario)]
        assert found == [F(x) for x in parts] and sum(found) == total == F(content["totals"][scenario])
    assert set(content["difference"].values()) == {"0"}


def test_m27_cuts_divide_one_sum_and_are_not_added_together():
    content = _allocation(_decided())
    assert tuple(content["cuts"]) == CUTS
    for rows in content["cuts"].values():
        for scenario in CODES:
            assert sum(F(row["amounts"][scenario]) for row in rows) == F(content["cap"][scenario])
            assert abs(sum(F(row["share_pct"][scenario]) for row in rows) - 100) < F(1, 10 ** 6)
    # Срок платежей проектов: половина к июню, половина в декабре.
    project = next(row for row in content["rows"] if row["code"] == "B")
    assert {day: x["S0"] for day, x in project["periods"].items()} == {JUNE: "28.35", DECEMBER: "28.35"}
    assert (project["owner"], project["article"], project["program"]) == ("SCIENCE", "GIR", "SYSTEMS")


def test_allocation_holds_with_every_kind_of_spending():
    repair = {"title": "Ремонт", "agency": "HEALTH", "basis": "Договор № 3", "source": "GENERAL",
              "territory": "NORTH", "quantity": "0", "tariff": "0", "fixed": "5",
              "schedule": {"kind": "amounts", "values": {DECEMBER: "5"}}}
    process = _decided(changes=[
        _change("obligation:RP-3", "new", repair), _change("project:A", "volume", {"min_pct": "10", "step_pct": "3"}),
        _change("reserve:RESERVE", "extra", {"amount": "3", "basis": "Закон", "from": DECEMBER})])
    content = _allocation(process)
    assert set(content["difference"].values()) == {"0"} and _failed(process) == []
    assert _part(content, "territory", "NORTH", "S0") == 5 and _part(content, "article", "RCH", "S0") == 53


def test_allocation_follows_the_income_book():
    process = _started(inputs=apply_income(plan_inputs(), read_book(build())["data"], 1))
    _answer(process)
    assert set(_allocation(process)["difference"].values()) == {"0"} and _failed(process) == []


def test_project_payments_follow_the_contract_share():
    process = _started(inputs={**plan_inputs(), "june_share": "0.3"})
    _answer(process)
    content = _allocation(process)
    project = next(row for row in content["rows"] if row["code"] == "B")
    assert {day: x["S0"] for day, x in project["periods"].items()} == {JUNE: "17.01", DECEMBER: "39.69"}
    assert set(content["difference"].values()) == {"0"} and _failed(process) == []


def test_preliminary_plan_does_not_pass():
    process = _started()  # Миннауки ещё не ответило
    assert process.status == "waiting" and "result" in _failed(process)


@pytest.mark.parametrize("change, failed", [
    # Лимит, взятый не из баланса, ломает и саму роспись: в ней больше денег, чем в пределе выплат.
    (_change("scenario:S3", "limit", "109.2"), ["cash", "sources", "balance"]),
    (_change(f"cash:{JUNE}", "limit", "80"), ["sources"])])
def test_manual_limit_cannot_be_approved(change, failed):
    assert _failed(_decided(changes=[change])) == failed


def test_unproved_optimum_cannot_be_approved(monkeypatch):
    monkeypatch.setattr(portfolio, "SEARCH_LIMIT", 0)
    process = _decided(changes=[_change("project:A", "volume", {"min_pct": "10", "step_pct": "1"})])
    assert process.runs[-1]["result"] == "search_incomplete"
    assert {"result", "optimal"} <= set(_failed(process))


def _set(path, value):
    def change(run):
        *keys, last = path
        for key in keys:
            run = run[key]
        run[last] = value
    return change


@pytest.mark.parametrize("spoil, code", [
    (_set(("details", "cost"), "100"), "cost"),
    (_set(("details", "worst_effect"), "18"), "effect"),
    (_set(("snapshot", "projects", "D", "admission"), "denied"), "permissions"),
    (_set(("snapshot", "incompatible"), [["B", "D"]]), "permissions"),
    (_set(("snapshot", "scenarios", "S3", "limit"), "102"), "limit"),
    (_set(("snapshot", "hours", "total"), 994), "hours"),
    (_set(("snapshot", "projects", "B", "guaranteed", "health"), "9.99"), "guarantees"),
    (_set(("snapshot", "debt", "checks", 2, "need"), "99"), "debt"),
    (_set(("details", "allocation", "rows", 0, "periods", JUNE, "S0"), "2500"), "cash"),
    (_set(("details", "allocation", "rows", 0, "owner"), ""), "owners"),
    (_set(("details", "allocation", "rows", 0, "code"), "B"), "owners"),
    (_set(("details", "allocation", "rows", 0, "periods", DECEMBER, "S0"), "4744"), "balance"),
    (_set(("details", "allocation", "cuts", "owner", 0, "amounts", "S0"), "49"), "cuts")])
def test_control_notices_every_kind_of_error(spoil, code):
    run = copy.deepcopy(_decided().runs[-1])
    assert all(row["ok"] for row in verify(run["snapshot"], run["details"], run["details"]["allocation"]))
    spoil(run)
    checks = verify(run["snapshot"], run["details"], run["details"]["allocation"])
    assert code in [row["code"] for row in checks if not row["ok"]]
    assert all(row["note"] for row in checks if not row["ok"])


def test_control_rebuilds_the_snapshot_from_confirmed_facts():
    process = _decided()
    process.inputs["projects"]["D"]["savings"] = "1"  # вход плана изменился после расчёта
    assert _failed(process) == ["inputs"]
    process = _decided()
    process.runs[-1]["details"]["variants"][0]["cost"] = "1"
    assert _failed(process) == ["repeat"]
