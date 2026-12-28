"""Книга «Доходы»: сверка строк, календаря, статей и сценариев (M24, M43). Без БД."""
import io
import os
import zipfile
from pathlib import Path

import pytest

from app.adapters import income_import
from app.adapters.income_import import BookError, compare, content_hash, read_book
from tests.income_book import ROWS, SCENARIOS, build, changed


def _errors(content):
    report = read_book(content)
    assert report["data"] is None and report["errors"]
    return report["errors"]


def _set(sheet, cell, value):
    return lambda book: book[sheet].__setitem__(cell, value)


def test_seventeen_rows_give_the_known_budget():
    report = read_book(build())
    assert (report["errors"], report["warnings"]) == ([], [])
    data = report["data"]
    assert len(data["rows"]) == 17 and len(data["articles"]) == 9
    assert data["articles"]["Налоги"] == "7000"
    table = {code: (s["income"], s["payment_cap"], s["obligations"], s["limit"])
             for code, s in data["scenarios"].items()}
    assert table == {"S0": ("9850", "10000", "9800", "150"), "S1": ("9850", "10000", "9802", "148"),
                     "S2": ("9831", "9981", "9802", "129"), "S3": ("9831", "9961", "9802", "109")}


@pytest.mark.skipif(not os.getenv("NORDGARD_INCOME_BOOK"), reason="нет настоящей книги «Доходы.xlsx»")
def test_real_book_matches_the_test_copy():
    real = read_book(Path(os.environ["NORDGARD_INCOME_BOOK"]).read_bytes())
    assert (real["errors"], real["warnings"]) == ([], [])
    assert content_hash(real["data"]) == content_hash(read_book(build())["data"])


def test_m24_higher_profit_is_counted_once():
    scenarios = {**SCENARIOS, "F": ("S3", 0.1, 1000, 0)}
    before, after = (read_book(build(scenarios=s))["data"] for s in (None, scenarios))
    assert (before["scenarios"]["S3"]["profit_tax"], after["scenarios"]["S3"]["profit_tax"]) == (
        "171", "190")
    assert (before["scenarios"]["S3"]["income"], after["scenarios"]["S3"]["income"]) == ("9831", "9850")
    assert [r["amount"] for r in before["rows"]] == [r["amount"] for r in after["rows"]]


def test_m43_grant_below_received_names_row_and_period():
    error, = _errors(build(rows=changed("G01", other=58.2)))
    assert (error["sheet"], error["row"], error["code"], error["period"]) == (
        "Календарь", 22, "G01", "01.07–31.12")
    assert "-41,8" in error["message"] and "уже поступает 100 при 58,2 за год" in error["message"]


@pytest.mark.parametrize("content, sheet, code, part", [
    (build(edit=_set("Реестр Д1", "F6", None)), "Реестр Д1", "T01", "нет значения"),
    (build(edit=_set("Реестр Д1", "H6", "20%")), "Реестр Д1", "T01", "нужно число"),
    (build(edit=_set("Реестр Д1", "F6", True)), "Реестр Д1", "T01", "нужно число"),
    (build(edit=_set("Реестр Д1", "K6", 1711)), "Реестр Д1", "T01", "в книге 1711, по строкам 1710"),
    (build(edit=_set("Реестр Д1", "B7", "T01")), "Реестр Д1", "T01", "уже есть в строке 6"),
    (build(edit=_set("Реестр Д1", "B22", "X99")), "Реестр Д1", "X99", "Неизвестный код"),
    (build(edit=_set("Реестр Д1", "C6", "Сборы")), "Реестр Д1", "T01", "Неизвестная статья"),
    (build(edit=_set("Реестр Д1", "K23", 19700)), "Реестр Д1", None, "Суммарный доход"),
    (build(rows=changed("T01", base=-9000)), "Реестр Д1", "T01", "отрицательное"),
    (build(rows=changed("T03", rate=13)), "Реестр Д1", "T03", "в процентах"),
    (build(rows=changed("O01", paid=80)), "Реестр Д1", "O01", "больше 1"),
    (build(rows=changed("C01", base=9000)), "Реестр Д1", "T02", "импорту с пошлиной"),
    (build(rows=ROWS[:-1]), "Реестр Д1", "G01", "Нет строки G01"),
    (build(rows=changed("T04", other=5)), "Реестр Д1", "T04", "Прочие поступления"),
    (build(edit=_set("Календарь", "G7", 470)), "Календарь", "T02", "По периодам 1860, а за год 1850"),
    (build(edit=_set("Календарь", "B8", "T02")), "Календарь", "T02", "уже есть в строке 7"),
    (build(rows=changed("T04", first=50)), "Календарь", "T04", "во втором полугодии"),
    (build(edit=_set("Итог", "C7", 601)), "Итог", None, "Таможенные пошлины"),
    (build(edit=_set("Контроль", "E15", 130)), "Контроль", None, "Лимит на проекты, S2"),
    (build(edit=_set("Контроль", "D5", "S2")), "Контроль", None, "ожидается сценарий S1"),
    (build(edit=_set("Контроль", "C7", 900)), "Контроль", "T04", "а в реестре 1000"),
    (build(edit=_set("Контроль", "D6", 10)), "Контроль", None, "в процентах"),
])
def test_contradictions_are_errors(content, sheet, code, part):
    found = [e for e in _errors(content) if (e["sheet"], e["code"]) == (sheet, code)]
    assert any(part in e["message"] for e in found), found


def test_all_errors_are_shown_at_once():
    def spoil(book):
        book["Реестр Д1"]["F6"] = None
        book["Реестр Д1"]["H8"] = "?"
        book["Календарь"]["G10"] = None
    assert [e["cell"] for e in _errors(build(edit=spoil))] == ["F6", "H8", "G10"]
    assert all(e["owner"] == "Минфин" and e["rule"] and e["action"]
               for e in _errors(build(edit=spoil)))


def test_new_figures_are_a_warning_not_an_error():
    report = read_book(build(rows=changed("S01", rate=310)))
    assert report["errors"] == [] and report["data"]["scenarios"]["S3"]["limit"] == "119"
    assert any("в контроле ТЗ 109" in w for w in report["warnings"])


@pytest.mark.parametrize("content, part", [
    (b"", "не читается"), (b"not a workbook", "не читается"), (b"x" * (2 * 1024 * 1024 + 1), "2 МБ"),
    (build(drop=["Контроль", "Итог"]), "нет листов: Контроль, Итог")],
    ids=["empty", "not-xlsx", "over-2mb", "missing-sheets"])
def test_wrong_file(content, part):
    with pytest.raises(BookError, match=part):
        read_book(content)


def test_archive_bomb_is_not_unpacked(monkeypatch):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("xl/workbook.xml", b"0" * (31 * 1024 * 1024))
    assert len(stream.getvalue()) < 100_000
    monkeypatch.setattr(income_import, "load_workbook", lambda *a, **k: pytest.fail("книга открыта"))
    with pytest.raises(BookError, match="распаковки"):
        read_book(stream.getvalue())


def test_resaved_book_is_the_same_batch():
    first, second = build(author="А"), build(author="Б")
    assert first != second
    assert content_hash(read_book(first)["data"]) == content_hash(read_book(second)["data"])


def test_comparison_shows_only_what_changed():
    old, new = (read_book(build(rows=r))["data"] for r in (None, changed("S01", rate=310)))
    assert compare(None, new) == {"first": True, "rows": [], "limits": []}
    assert compare(old, new)["rows"] == [
        {"code": "S01", "name": "Строка S01", "before": "300", "after": "310"}]
    assert compare(old, new)["limits"][3] == {"scenario": "S3", "before": "109", "after": "119"}
