"""Протокол: состав, обезличенность, права на момент скачивания (M09, M25, M42) и сравнение расчётов."""
import csv
import io
from datetime import date, timedelta

import pytest

from app.adapters.protocol import certainty, to_csv
from app.services import auth_service, process_service, protocol_service
from tests.test_api_v2 import API, _answer, _start, client, pytestmark, seats, sql  # noqa: F401
from tests.test_approval import ORDER, _pass, _plan, _run
from tests.test_execution import YEAR_FACT, _execution, _pay

SECRET = "ПАЦИЕНТ-ИВАНОВ-4711"
FULL = ["summary", "goals", "evidence", "sets", "refusals", "budget", "approval", "checks", "allocation", "facts",
        "deviations", "payments", "aid", "versions"]


def _protocol(seats, name, run_id, status=200):  # noqa: F811
    return seats[name].get(f"/runs/{run_id}/export?format=json", status=status)


def _csv(seats, name, run_id):  # noqa: F811
    return client.get(f"{API}/runs/{run_id}/export", headers=seats[name].headers)


def _part(protocol, code):
    return next(s for s in protocol["sections"] if s["code"] == code)


def _field(protocol, name):
    return dict(_part(protocol, "summary")["rows"])[name]


@pytest.fixture(scope="module")
def done(seats):  # noqa: F811
    """План, прошедший весь путь: подпись, факт ниже гарантии, ответ и платёж."""
    plan_id, process_id, run_id = _plan(seats)
    _pass(seats, run_id, *ORDER)
    seats["HEALTH"].send(f"/runs/{run_id}/facts", YEAR_FACT, 201)
    asked, = _execution(seats, "HEALTH", process_id)["deviations"]
    seats["HEALTH"].send(f"/deviations/{asked['id']}/answers", {
        "reason": "=HYPERLINK(1)", "measure": "Подключить бригады", "responsible": "Иванов И. И.",
        "due_on": "2028-02-01"}, 201)
    _pay(seats, run_id, "D", "23.1")
    return plan_id, process_id, run_id


def test_whole_protocol(seats, done):  # noqa: F811
    _, _, run_id = done
    shown = _protocol(seats, "FINANCE", run_id)
    assert [s["code"] for s in shown["sections"]] == FULL
    assert all(len(row) == len(s["columns"]) for s in shown["sections"] for row in s["rows"])
    assert _field(shown, "Выбран набор") == "B + D" and _field(shown, "Худший эффект, млн") == "17.50"
    assert _field(shown, "Что установлено") == "Оптимум доказан: проверены все наборы, их 16."
    assert _field(shown, "Повторный расчёт по тому же входу") == "совпал"
    assert _field(shown, "Состояние") == "Роспись подписана и действует, финансирование открыто"
    health = next(row for row in _part(shown, "goals")["rows"] if row[0] == "Наблюдение после выписки")
    assert health[1:] == ["пациентов", "9000", "9000", "9600", "10000", "96"]
    sets = _part(shown, "sets")["rows"]
    assert len(sets) == 16 and [row[5] for row in sets].count("выбран") == 1 and sets[0][0] == "B + D"
    # А + В не хватает 0,2 млн: причина записана с числами, а не одним словом «отклонён».
    assert ["A + C", "Годовой лимит", None, "109.2", "109", "0.2", "млн", None] in _part(shown, "refusals")["rows"]
    # Гарантия — в пациентах, а не в сотнях, как считает модель.
    assert ["D", "Гарантированный минимум", "Наблюдение после выписки", "9000", "8000", "1000", "пациентов",
            None] in _part(shown, "refusals")["rows"]
    assert ["30.06.2027", "Деньги к сроку", "хватает"] in [row[:3] for row in _part(shown, "evidence")["rows"]]
    admission = next(row for row in _part(shown, "evidence")["rows"] if row[:2] == ["B", "Медицинский допуск"])
    assert admission[2:4] == ["разрешено", "H03"] and admission[5] and admission[7]
    steps = _part(shown, "approval")["rows"]
    assert [row[2] for row in steps] == ["принято"] * 5 and steps[3][:2] == [
        "Подпись руководителя Минфина", "Руководитель Минфина"]
    assert {row[1] for row in _part(shown, "checks")["rows"]} == {"сошлось"}
    assert ["Итог", "Расхождение", "0", "0", "0", "0"] in _part(shown, "allocation")["rows"]
    assert ["D", "Стажировки с трудоустройством", "30.06.2027", "23.1", "23.1"] in _part(shown, "payments")["rows"]


def test_protocol_has_no_names(seats, done):  # noqa: F811
    """Учебные имена совпадают с должностями, поэтому на время проверки подставлены фамилии."""
    sql("UPDATE users SET name = 'Петров ' || login")
    try:
        assert "Петров ministr" in str(seats["FINANCE"].get(f"/plans/{done[0]}/allocations"))
        for name in ("FINANCE", "CONTROL", "GOVERNMENT", "TREASURY"):
            text = _csv(seats, name, done[2]).content.decode()
            assert "Петров" not in text and "Иванов" not in text, name
    finally:
        auth = {login: name for login, name, _, _ in auth_service.DEMO_USERS}
        for login, name in auth.items():
            sql("UPDATE users SET name = %s WHERE login = %s", name, login)


def test_csv_opens_as_a_table(seats, done):  # noqa: F811
    reply = _csv(seats, "FINANCE", done[2])
    assert reply.headers["content-type"] == "text/csv; charset=utf-8" and reply.headers["cache-control"] == "no-store"
    assert f'filename="protocol-plan-{done[0]}-v1-run-{done[2]}.csv"' in reply.headers["content-disposition"]
    assert reply.content.startswith(b"\xef\xbb\xbf")
    rows = list(csv.reader(io.StringIO(reply.content.decode("utf-8-sig")), delimiter=";"))
    assert ["Наблюдение после выписки", "пациентов", "9000", "9000", "9600", "10000", "96"] in rows
    assert any("109,2" in row for row in rows)
    # Введённый человеком текст остаётся текстом, а не формулой. Числа со знаком не портятся.
    cells = {cell for row in rows for cell in row}
    assert "'=HYPERLINK(1)" in cells and "=HYPERLINK(1)" not in cells


def test_formula_guard_spares_numbers():
    text = to_csv({"title": "П", "note": "н", "sections": [{"title": "Р", "note": None, "columns": ["а"], "rows": [
        ["-0.5"], ["-1+1"], ["@x"], [None], ["a;b"]]}]})
    assert text.split("\r\n")[5:10] == ["-0,5", "'-1+1", "'@x", '""', '"a;b"']


@pytest.mark.parametrize("name, codes", [
    ("CONTROL", FULL),
    ("HEAD", FULL),
    ("GOVERNMENT", ["summary", "goals", "evidence", "approval", "allocation", "facts", "deviations", "payments", "aid"]),
    ("PARLIAMENT", ["summary", "goals", "evidence", "approval", "allocation", "facts", "deviations", "payments", "aid"]),
    ("TREASURY", ["summary", "goals", "approval", "allocation", "facts", "deviations", "payments", "aid"])])
def test_m25_everyone_gets_only_the_permitted_part(seats, done, name, codes):  # noqa: F811
    assert [s["code"] for s in _protocol(seats, name, done[2])["sections"]] == codes


@pytest.mark.parametrize("name", ["HEALTH", "SCIENCE", "EDU", "NORTH", "BANK"])
def test_m25_agencies_have_no_protocol(seats, done, name):  # noqa: F811
    assert _protocol(seats, name, done[2], 403)["code"] == "forbidden"
    assert client.get(f"{API}/runs/{done[2]}/export").status_code == 401


def test_m42_rights_are_checked_at_the_download(seats, done):  # noqa: F811
    """Права отозваны посреди сеанса: наборы и сметы закрыты, а сам расчёт не изменился."""
    _, _, run_id = done
    before = _protocol(seats, "CONTROL", run_id)
    move = "UPDATE users SET agency_code = %s, role = %s WHERE login = 'kontrol'"
    sql(move, "GOVERNMENT", "signatory")
    try:
        after = _protocol(seats, "CONTROL", run_id)
        assert not {"sets", "refusals", "budget", "checks", "versions"} & {s["code"] for s in after["sections"]}
        assert _csv(seats, "CONTROL", run_id).content.decode().count("Все наборы") == 0
        assert _field(after, "Контрольная сумма входа") == _field(before, "Контрольная сумма входа")
        sql(move, "HEALTH", "officer")
        assert _protocol(seats, "CONTROL", run_id, 403)["code"] == "forbidden"
    finally:
        sql(move, "CONTROL", "officer")
    again = _protocol(seats, "CONTROL", run_id)
    assert _part(again, "sets") == _part(before, "sets")


def test_m09_forbidden_field_is_not_exported(seats):  # noqa: F811
    _, process_id = _start(seats)
    for extra in ({"diagnosis": SECRET}, {"unit": {"patient": SECRET}}):
        _answer(seats, process_id, status=422, **extra)
    run_id = _run(seats, process_id)
    assert SECRET not in _csv(seats, "FINANCE", run_id).content.decode()
    assert SECRET not in str(_protocol(seats, "FINANCE", run_id))


def test_unsigned_protocol_says_so(seats):  # noqa: F811
    """В протоколе нет неподтверждённых отметок: каждая непройденная ступень названа."""
    _, process_id = _start(seats)
    first = _run(seats, process_id)
    shown = _protocol(seats, "FINANCE", first)
    assert _field(shown, "Что установлено").startswith("Не хватает сведений")
    assert "Медицинский допуск: B" in _field(shown, "Не подтверждено")
    assert {row[2] for row in _part(shown, "approval")["rows"]} == {"решения нет"}
    # До проверки утверждающие о процессе не знают, Казначейство ждёт подписи.
    assert _protocol(seats, "GOVERNMENT", first, 404)["code"] == "not_found"
    assert _protocol(seats, "TREASURY", first, 409)["code"] == "not_signed"
    _answer(seats, process_id)
    process_service.run_pending()
    last = _run(seats, process_id)
    assert _field(_protocol(seats, "FINANCE", first), "Состояние") == "Расчёт заменён более поздним, не утверждён"
    assert _protocol(seats, "GOVERNMENT", first, 404)["code"] == "not_found"
    shown = _protocol(seats, "GOVERNMENT", last)
    assert [s["code"] for s in shown["sections"]] == ["summary", "evidence", "approval", "allocation"]
    assert _part(shown, "allocation")["note"].startswith("Проект росписи, не подписан.")
    seats["CONTROL"].send(f"/runs/{last}/decisions", {"verdict": "returned", "reason": "Уточните срок"}, 201)
    shown = _protocol(seats, "FINANCE", last)
    assert _field(shown, "Состояние") == "Возвращён, не утверждён"
    assert [row[2] for row in _part(shown, "approval")["rows"]][:2] == ["возвращён", "решения нет"]
    assert _part(shown, "approval")["rows"][0][4] == "Уточните срок"


def test_stopped_choice_has_a_protocol(seats):  # noqa: F811
    _, _, run_id = _plan(seats, [{"object": "debt:LOAN", "field": "borrowing_limit", "value": "70"}])
    shown = _protocol(seats, "FINANCE", run_id)
    assert _field(shown, "Что установлено") == "Отбор остановлен: превышен предел долга."
    assert _field(shown, "Выбран набор") == "нет"
    assert not {"goals", "sets", "allocation"} & {s["code"] for s in shown["sections"]}


def test_unproved_optimum_is_named():
    run = {"preliminary": False, "gap": None, "result": "search_incomplete", "certainty": "bounded"}
    assert certainty(run) == "План допустим, но лучший не доказан: поиск остановлен до конца."
    assert certainty({**run, "certainty": None}) == "Поиск остановлен, результат не доказан."


def test_contract_route_compares_two_runs(seats):  # noqa: F811
    """GET /runs/{id}/compare?other_id= из контракта: расчёты до и после ответа Миннауки."""
    _, process_id, last = _plan(seats)
    first = seats["FINANCE"].get(f"/processes/{process_id}")["runs"][0]["run_id"]
    shown = seats["CONTROL"].get(f"/runs/{first}/compare?other_id={last}")
    assert (shown["base"]["chosen"], shown["other"]["chosen"], shown["changes"]) == (["A"], ["B", "D"], [])
    assert {"code": "admission", "subject": "B", "goal": None, "scenario": None, "base": "unknown", "other": "allowed",
            "delta": None} in shown["conditions"]
    assert seats["FINANCE"].get(f"/runs/{last}/compare?other_id={first}", status=422)["field"] == "other_id"
    _, foreign = _start(seats)
    assert seats["FINANCE"].get(f"/runs/{last}/compare?other_id={_run(seats, foreign)}", status=422)["field"] == "other_id"
    seats["FINANCE"].get(f"/runs/{last}/compare?other_id=999999", status=404)
    seats["GOVERNMENT"].get(f"/runs/{first}/compare?other_id={last}", status=403)


def test_decision_belongs_to_its_own_run(seats):  # noqa: F811
    """Финконтроль принял расчёт, затем Миннауки исправило ответ: новый расчёт ещё никто не проверял."""
    _, process_id, first = _plan(seats)
    _pass(seats, first, "CONTROL")
    asked = seats["SCIENCE"].get(f"/processes/{process_id}")["answered"][0]["request_id"]
    _answer(seats, process_id, request_id=asked, guaranteed=9100)
    process_service.run_pending()
    last = _run(seats, process_id)
    assert last != first
    decided = [_part(_protocol(seats, "FINANCE", run_id), "approval")["rows"][0][2] for run_id in (first, last)]
    assert decided == ["принято", "решения нет"]


def test_changed_result_is_noticed(seats, done, monkeypatch):  # noqa: F811
    monkeypatch.setattr(protocol_service, "calculate", lambda snapshot, codes: {"status": "ok"})
    assert _field(_protocol(seats, "FINANCE", done[2]), "Повторный расчёт по тому же входу") == "НЕ СОВПАЛ"


def test_norm_is_the_one_in_force_on_the_day_of_the_run(seats, done):  # noqa: F811
    code = "NG-HEALTH-01"
    current = seats["FINANCE"].get(f"/norms/{code}")["current"]
    seats["FINANCE"].send(f"/norms/{code}", {
        "version": current["version"], "body": "Новая редакция", "clause": "Новый пункт", "refs": [],
        "effective_from": (date.today() + timedelta(30)).isoformat()}, 201)
    rows = _part(_protocol(seats, "FINANCE", done[2]), "evidence")["rows"]
    admission = next(row for row in rows if row[1] == "Медицинский допуск")
    assert admission[6:] == [current["clause"], str(current["version"])]


def test_treasury_sees_the_link_after_the_signature(seats, done):  # noqa: F811
    _, process_id, _ = _plan(seats)
    shown = [seats[name].get(f"/processes/{number}")["approval"]["protocol"] for name, number in (
        ("TREASURY", process_id), ("FINANCE", process_id), ("TREASURY", done[1]))]
    assert shown == [False, True, True]
