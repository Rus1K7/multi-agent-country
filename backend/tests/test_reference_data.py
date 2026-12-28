"""Учебные паспорта и справочные правовые ссылки, M01–M02 и M23."""
from datetime import date, timedelta
from fractions import Fraction

import pytest

from app.adapters import catalog
from tests.test_api_v2 import pytestmark as needs_db, seats  # noqa: F401
from tests.test_knowledge import fresh  # noqa: F401


def test_examples_match_the_catalog_and_keep_the_four_original_indicators():
    rows = catalog.load()
    assert len(rows) == 80
    assert {key for key, row in rows.items() if row["in_plan"]} == {
        "HEALTH01", "SCIENCE01", "EDU01", "LABOUR01"}
    for row in rows.values():
        assert row["status"] == "training" and row["version"] == 0
        assert row["shared"] == row["in_plan"]
        if not row["in_plan"]:
            assert row["source"].startswith("Учебный пример")
            assert all(row[field] is not None for field in catalog.NUMBERS)
            catalog.check_passport(row, row)


@pytest.mark.parametrize("column", catalog.NUMBERS)
def test_related_examples_agree(column):
    values = {code: Fraction(row[column]) for code, row in catalog.load().items() if not row["in_plan"]}
    assert values["HEALTH06"] == values["HEALTH05"] / 12
    assert values["SCIENCE17"] == values["SCIENCE16"] * 5
    assert values["EDU10"] == (values["EDU03"] - values["EDU12"]) * 100 / values["EDU03"]
    assert values["LABOUR15"] == values["LABOUR08"] * values["LABOUR09"] / 100 - 24
    assert values["LABOUR17"] == values["LABOUR15"] * Fraction("0.4")
    assert values["LABOUR18"] == values["LABOUR15"] * Fraction("0.375")


@pytest.mark.parametrize("change", ["duplicate", "missing", "in_plan"])
def test_incomplete_or_conflicting_file_is_rejected(monkeypatch, tmp_path, change):
    lines = catalog.EXAMPLES.read_text(encoding="utf-8-sig").splitlines()
    if change == "duplicate":
        lines.append(lines[1])
    elif change == "missing":
        lines.pop()
    else:
        lines[1] = lines[1].replace("HEALTH02", "HEALTH01")
    path = tmp_path / "examples.csv"
    path.write_text("\n".join(lines), encoding="utf-8")
    monkeypatch.setattr(catalog, "EXAMPLES", path)
    with pytest.raises(catalog.CatalogError):
        catalog.load()


@needs_db
def test_examples_are_not_observations_and_owner_edits_take_priority(seats):  # noqa: F811
    health = seats["HEALTH"]
    url = "/catalogs/indicators"

    def read():
        return next(p for p in health.get(url)["items"] if p["code"] == "HEALTH06")

    item = read()
    assert (item["base"], item["minimum"], item["target"], item["ceiling"]) == ("15", "12", "10", "8")
    assert not item["entries"] and item["plan"]["value"] is None and item["fact"]["value"] is None
    assert "HEALTH06" not in {p["code"] for p in seats["FINANCE"].get(url)["items"]}
    body = {"version": 0, "source": item["source"], "base": "14", "status": "confirmed"}
    health.send(url + "/HEALTH06", body, 422)
    health.send(url + "/HEALTH06", {**body, "source": "Документ ведомства 27"}, 201)
    changed = read()
    assert changed["base"] == "14" and changed["target"] is None
    assert changed["status"] == "confirmed" and changed["source"] == "Документ ведомства 27"
    health.send(url + "/HEALTH06", {"version": 1, "status": "excluded", "reason": "Нет ряда"}, 201)
    excluded = read()
    assert not excluded["source"] and excluded["base"] is None and excluded["status"] == "excluded"


@needs_db
def test_references_are_bound_to_the_seeded_edition(fresh):  # noqa: F811
    finance = fresh["FINANCE"]
    for key in ("UNIQ", "CAP", "SUPPLY", "ACCEPT", "RESERVE", "RATE", "FUND"):
        norm = finance.get(f"/norms/NG-{key}-01")["current"]
        assert norm["version"] == 1 and norm["comparison"]
        assert all(r["title"] and r["url"].startswith("https://") for r in norm["refs"])
        assert len(norm["refs"]) == (2 if key in ("UNIQ", "FUND") else 1)
    assert "Сингапур" in norm["refs"][1]["title"]
    path = "/norms/NG-CAP-01"
    before = finance.get(path)["current"]
    day = (date.today() + timedelta(days=14)).isoformat()
    finance.send(path, {"version": 1, "body": "Изменённые условия", "clause": "Пункт 3",
                        "effective_from": day, "refs": []}, 201)
    assert finance.get(path)["current"] == before
    after = finance.get(path + "?at=" + day)["current"]
    assert after["version"] == 2 and after["refs"] == [] and after["comparison"] is None
