"""Каталог показателей и свёртка по периодам (M02)."""
from fractions import Fraction as F
from pathlib import Path

import psycopg2
import pytest

from app.adapters.catalog import PATH, load
from app.model.periods import children, compare, roll
from tests.test_api_v2 import pytestmark as needs_db
from tests.test_api_v2 import seats, sql  # noqa: F401

DOCS = Path(__file__).resolve().parents[2] / "docs" / "data" / "indicators_80.csv"
JAN, FEB, MAR = "2027-01", "2027-02", "2027-03"
Q1 = "2027-Q1"


def _people(**groups):
    return {"groups": [{"code": k, "count": n} for k, n in groups.items()]}


# ----- свёртка, без базы -----

def test_catalog_is_the_agreed_file():
    assert PATH.read_bytes() == DOCS.read_bytes()
    rows = load()
    assert len(rows) == 80 and [sum(p["owner"] == a for p in rows.values()) for a in (
        "HEALTH", "SCIENCE", "EDU", "LABOUR")] == [20] * 4
    assert sorted(p["code"] for p in rows.values() if p["in_plan"]) == ["EDU01", "HEALTH01", "LABOUR01", "SCIENCE01"]


def test_periods_inside_each_other():
    assert children(Q1, "month") == (JAN, FEB, MAR) and children("2027-Q4", "month")[-1] == "2027-12"
    assert len(children("2027", "month")) == 12 and len(children("2027", "quarter")) == 4
    assert children(JAN, "quarter") == () and children(Q1, "year") == ()


@pytest.mark.parametrize("method, entries, value", [
    ("sum", ({"value": "10"}, {"value": "20.5"}, {"value": "3"}), F("33.5")),
    # Остаток на конец марта, а не сумма трёх остатков.
    ("stock", ({"value": "10"}, {"value": "12"}, {"value": "9"}), 9),
    # Группа января вернулась в феврале и марте: это те же люди.
    ("unique", (_people(JAN=700), _people(JAN=700, FEB=300), _people(JAN=650, MAR=100)), 1100),
    # 90/100 и 10/100 и 100/800: 200 из 1 000, а не среднее трёх долей.
    ("ratio", ({"numerator": "90", "denominator": "100"}, {"numerator": "10", "denominator": "100"},
               {"numerator": "100", "denominator": "800"}), F(1, 5)),
    ("weighted", ({"value": "2", "weight": "1"}, {"value": "5", "weight": "3"}, {"value": "1", "weight": "4"}), F(21, 8)),
    # Медиана девяти наблюдений — 4. Медиана трёх медиан (2, 3 и 5) дала бы 3.
    ("median", ({"observations": ["1", "2", "30"]}, {"observations": ["1", "3", "31"]},
                {"observations": ["4", "5", "6"]}), 4),
    ("difference", ({"program_result": "60", "program_size": "100", "control_result": "20", "control_size": "50"},
                    {"program_result": "50", "program_size": "100", "control_result": "30", "control_size": "50"},
                    {"program_result": "10", "program_size": "20", "control_result": "0", "control_size": "0"}), 10)])
def test_quarter_follows_the_passport(method, entries, value):
    found = roll(method, "month", Q1, dict(zip((JAN, FEB, MAR), entries)))
    assert (found["value"], found["complete"]) == (value, True)


def test_incomplete_period_is_not_compared():
    part = roll("sum", "month", Q1, {JAN: {"value": "10"}})
    assert (part["value"], part["present"], part["expected"], part["complete"]) == (10, 1, 3, False)
    full = {"value": F(10), "complete": True}
    assert compare(full, part, "more") == (None, None) and compare(full, full, "more") == (1, True)
    # Без последнего месяца остаток на конец квартала неизвестен.
    assert roll("stock", "month", Q1, {JAN: {"value": "10"}, FEB: {"value": "11"}})["value"] is None
    assert roll("sum", "month", Q1, {}) == {"value": None, "present": 0, "expected": 3, "complete": False}
    assert roll("sum", "quarter", JAN, {}) is None


def test_zero_denominator_is_not_a_zero():
    empty = roll("ratio", "month", JAN, {JAN: {"numerator": "0", "denominator": "0"}})
    assert empty["value"] is None and empty["complete"]
    zero = {"value": F(0), "complete": True}
    assert compare(zero, {"value": F(5), "complete": True}, "less") == (None, False)


def test_direction_decides_what_is_better():
    plan, fact = {"value": F(10), "complete": True}, {"value": F(12), "complete": True}
    assert [compare(plan, fact, d)[1] for d in ("more", "less", "watch")] == [True, False, None]


# ----- через API -----

def _value(seat, code, period, parts, kind="fact", status=201, **extra):
    return seat.send(f"/catalogs/indicators/{code}/values", {
        "kind": kind, "period": period, "parts": parts, "evidence_code": "Отчёт", **extra}, status)


def _row(seat, code, period):
    return next(x for x in seat.get(f"/catalogs/indicators?period={period}")["items"] if x["code"] == code)


@needs_db
def test_m02_month_quarter_year(seats):  # noqa: F811
    health = seats["HEALTH"]
    # HEALTH02 — уникальные люди, HEALTH03 — доля, HEALTH07 — остаток.
    for month, plan, fact in ((JAN, 700, 700), (FEB, 300, 280), (MAR, 200, 150)):
        _value(health, "HEALTH02", month, _people(**{month[-2:]: plan}), "plan")
        _value(health, "HEALTH02", month, _people(**{"01": 700, month[-2:]: fact}))
    for month, top in ((JAN, "90"), (FEB, "50"), (MAR, "10")):
        _value(health, "HEALTH03", month, {"numerator": top, "denominator": "100"})
        _value(health, "HEALTH07", month, {"value": top})
    people = _row(health, "HEALTH02", Q1)
    assert (people["plan"]["value"], people["fact"]["value"], people["met"]) == ("1200", "1130", None)
    assert people["execution_pct"].startswith("94.16")
    assert _row(health, "HEALTH02", FEB)["fact"]["value"] == "980"  # за месяц видны все, кого наблюдали
    assert _row(health, "HEALTH03", Q1)["fact"]["value"] == "50" and _row(health, "HEALTH07", Q1)["fact"]["value"] == "10"
    year = _row(health, "HEALTH02", "2027")
    assert (year["fact"]["present"], year["fact"]["expected"], year["execution_pct"]) == (3, 12, None)
    assert _row(health, "HEALTH07", "2027")["fact"]["value"] is None
    assert _row(health, "HEALTH05", JAN)["fact"] is None  # квартальный показатель по месяцам не показывают


@needs_db
def test_wrong_entry_is_corrected_by_a_new_one(seats):  # noqa: F811
    science = seats["SCIENCE"]
    first = _value(science, "SCIENCE07", JAN, {"observations": ["2", "4", "60"]})["id"]
    assert _value(science, "SCIENCE07", JAN, {"observations": ["2"]}, status=409)["code"] == "value_exists"
    _value(science, "SCIENCE07", FEB, {"observations": ["2"]}, status=422, corrects=first)
    _value(science, "SCIENCE07", JAN, {"observations": ["2", "4", "6"]}, corrects=first)
    assert _value(science, "SCIENCE07", JAN, {"observations": ["1"]}, status=409, corrects=first)["code"] == "already_corrected"
    row = _row(science, "SCIENCE07", JAN)
    assert row["fact"]["value"] == "4" and [e["parts"]["observations"][-1] for e in row["entries"]] == ["6"]
    for query in ("UPDATE indicator_values SET period = 'x'", "DELETE FROM indicator_values"):
        with pytest.raises(psycopg2.errors.RaiseException):
            sql(query)


@needs_db
@pytest.mark.parametrize("code, period, parts", [
    ("HEALTH02", Q1, _people(A=1)),                     # вносят по месяцам
    ("HEALTH02", JAN, {"value": "5"}),                  # людей нельзя внести одним числом
    ("HEALTH02", JAN, _people(A=-1)),
    ("HEALTH02", JAN, {"groups": [{"code": "Иванов", "count": 1}]}),
    ("HEALTH02", JAN, {"groups": [{"code": "A", "count": 1}, {"code": "A", "count": 2}]}),
    ("HEALTH02", JAN, {**_people(A=1), "diagnosis": "x"}),
    ("HEALTH03", JAN, {"numerator": "5", "denominator": "4"}),
    ("HEALTH03", JAN, {"numerator": "5"}),
    ("HEALTH07", JAN, {"value": 5})])
def test_wrong_parts_are_refused(seats, code, period, parts):  # noqa: F811
    assert _value(seats["HEALTH"], code, period, parts, status=422)["code"] == "invalid_request"


@needs_db
def test_owner_confirms_or_excludes_the_passport(seats):  # noqa: F811
    edu, path = seats["EDU"], "/catalogs/indicators/EDU10"
    body = {"version": 0, "status": "training", "base": "70", "target": "85", "source": "Учебный ряд"}
    for change in ({"source": " "}, {"base": None}, {"target": "60"}, {"minimum": "90"}, {"status": "excluded"}):
        edu.send(path, {**body, **change}, 422)
    assert edu.send(path, body, 201)["version"] == 1
    assert edu.send(path, body, 409)["code"] == "revision_conflict"
    row = _row(edu, "EDU10", "2027")
    assert (row["status"], row["base"], row["target"], row["minimum"], row["version"]) == ("training", "70", "85", None, 1)
    edu.send(path, {"version": 1, "status": "excluded", "reason": "Нет источника"}, 201)
    row = _row(edu, "EDU10", "2027")
    assert _value(edu, "EDU10", Q1, {"numerator": "1", "denominator": "2"}, status=409)["code"] == "excluded"
    assert edu.send("/catalogs/indicators/EDU01", body, 409)["code"] == "in_plan"


@needs_db
def test_catalog_stays_inside_the_agency(seats):  # noqa: F811
    assert {x["owner"] for x in seats["LABOUR"].get("/catalogs/indicators")["items"]} == {"LABOUR"}
    _value(seats["LABOUR"], "HEALTH02", JAN, _people(A=1), status=404)
    seats["LABOUR"].send("/catalogs/indicators/HEALTH02", {"version": 0, "status": "excluded", "reason": "нет"}, 404)
    # Минфину открыты только четыре согласованных паспорта, без рядов.
    rows = seats["FINANCE"].get("/catalogs/indicators")["items"]
    assert [r["code"] for r in rows if r["mine"]] == ["GOV18"]
    shown = [r for r in rows if not r["mine"]]
    assert sorted(x["code"] for x in shown) == ["EDU01", "HEALTH01", "LABOUR01", "SCIENCE01"]
    assert all(not x["mine"] and "fact" not in x and "entries" not in x for x in shown)
    assert seats["NORTH"].get("/catalogs/indicators")["items"] == []
    seats["HEALTH"].get("/catalogs/indicators?period=2028", 422)


@needs_db
def test_other_catalogs(seats):  # noqa: F811
    health = seats["HEALTH"]
    assert "HEALTH" in {x["code"] for x in health.get("/catalogs/agencies")["items"]}
    assert [x["code"] for x in health.get("/catalogs/scenarios")["items"]] == ["S0", "S1", "S2", "S3"]
    for kind in ("goals", "programs", "resources", "risks", "sources"):
        assert any(seats[name].get(f"/catalogs/{kind}")["items"] for name in ("HEALTH", "EDU", "TREASURY")), kind
    # Видимость та же, что в базе знаний: чужие мощности Минздраву не показаны.
    assert health.get("/catalogs/resources")["items"] == []
    health.get("/catalogs/users", 404)
