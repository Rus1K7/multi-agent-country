"""Исполнение через API и PostgreSQL: M28–M30, платежи, корректировка."""
import psycopg2
import pytest

from tests.test_api_v2 import _start_plan, pytestmark, seats, sql  # noqa: F401
from tests.test_approval import ORDER, _no, _pass, _plan, _run

YEAR_FACT = {"goal": "health", "period": "2027", "value": 8900, "evidence_code": "Отчёт 12"}
JUNE = "2027-06-30"


@pytest.fixture()
def plan(seats):  # noqa: F811
    plan_id, process_id, run_id = _plan(seats)
    _pass(seats, run_id, *ORDER)
    return plan_id, process_id, run_id


@pytest.fixture(scope="module")
def shared(seats):  # noqa: F811
    """Один подписанный план для проверок, которые ничего в нём не меняют."""
    plan_id, process_id, run_id = _plan(seats)
    _pass(seats, run_id, *ORDER)
    return plan_id, process_id, run_id


def _pay(seats, run_id, code, amount, due=JUNE, status=201, **extra):  # noqa: F811
    return seats["TREASURY"].send(f"/runs/{run_id}/payments", {
        "code": code, "due": due, "amount": amount, "paid_on": "2027-06-15", "evidence_code": "ПП-1", **extra}, status)


def _execution(seats, name, process_id):  # noqa: F811
    return seats[name].get(f"/processes/{process_id}/execution")


def test_m28_fact_below_guarantee_asks_for_a_reason(seats, plan):  # noqa: F811
    _, process_id, run_id = plan
    reply = seats["HEALTH"].send(f"/runs/{run_id}/facts", YEAR_FACT, 201)
    assert reply["deviation"] == {"level": "below_guarantee", "shortage": "700", "below": "100", "rule": "D01"}
    asked, = _execution(seats, "HEALTH", process_id)["deviations"]
    assert (asked["status"], asked["mine"], asked["agency"]) == ("open", True, "HEALTH")
    assert "на 700" in asked["explanation"] and "на 100" in asked["explanation"] and asked["due_on"]
    body = {"reason": "Сбой системы наблюдения", "measure": "Подключить резервные бригады",
            "responsible": "Главный врач", "due_on": "2028-02-01"}
    seats["SCIENCE"].send(f"/deviations/{asked['id']}/answers", body, 404)
    seats["HEALTH"].send(f"/deviations/{asked['id']}/answers", {**body, "reason": "  "}, 422)
    seats["HEALTH"].send(f"/deviations/{asked['id']}/answers", body, 201)
    shown, = _execution(seats, "FINANCE", process_id)["deviations"]
    assert (shown["status"], shown["responsible"], shown["measure_due"]) == ("answered", "Главный врач", "2028-02-01")
    # Прогноз подписанной версии прежний, вывод правила виден в журнале.
    row = next(x for x in _execution(seats, "FINANCE", process_id)["indicators"] if x["goal"] == "health")
    assert (row["forecast"], row["guaranteed"], row["facts"][0]["value"]) == ("9600", "9000", 8900)
    journal = seats["HEALTH"].get(f"/processes/{process_id}/events")["items"]
    assert [x["rule"] for x in journal if x["kind"] == "rule"][-1] == "D01"
    assert seats["HEALTH"].get("/rules/D01")["code"] == "D01"


def test_wrong_measurement_is_corrected_by_a_new_record(seats, plan):  # noqa: F811
    _, process_id, run_id = plan
    health, path = seats["HEALTH"], f"/runs/{run_id}/facts"
    first = health.send(path, YEAR_FACT, 201)["id"]
    assert health.send(path, YEAR_FACT, 409)["code"] == "fact_exists"
    fixed = {**YEAR_FACT, "value": 9700, "corrects": first}
    assert health.send(path, fixed, 201)["deviation"]["level"] == "met"
    assert health.send(path, fixed, 409)["code"] == "already_corrected"
    health.send(path, {**fixed, "period": "2027-Q1"}, 422)
    view = _execution(seats, "HEALTH", process_id)
    assert [(x["value"], x["effective"]) for x in view["indicators"][0]["facts"]] == [(8900, False), (9700, True)]
    assert view["deviations"][0]["status"] == "corrected"
    health.send(f"/deviations/{view['deviations'][0]['id']}/answers", {
        "reason": "ошибка", "measure": "сверка", "responsible": "Отдел", "due_on": "2028-01-10"}, 409)


def test_interim_facts_are_kept_without_a_verdict(seats, plan):  # noqa: F811
    _, process_id, run_id = plan
    for period, value in (("2027-01", 700), ("2027-Q1", 2100)):
        reply = seats["HEALTH"].send(f"/runs/{run_id}/facts", {**YEAR_FACT, "period": period, "value": value}, 201)
        assert reply["deviation"] is None
    assert _execution(seats, "HEALTH", process_id)["deviations"] == []


@pytest.mark.parametrize("name, body, status", [
    ("FINANCE", YEAR_FACT, 403), ("SCIENCE", YEAR_FACT, 403), ("HEALTH", {**YEAR_FACT, "goal": "jobs"}, 403),
    ("HEALTH", {**YEAR_FACT, "goal": "нет"}, 403), ("HEALTH", {**YEAR_FACT, "period": "2028"}, 422),
    ("HEALTH", {**YEAR_FACT, "value": -1}, 422), ("HEALTH", {**YEAR_FACT, "value": "8900"}, 422),
    ("HEALTH", {**YEAR_FACT, "evidence_code": " "}, 422), ("HEALTH", {**YEAR_FACT, "forecast": 1}, 422),
    ("HEALTH", {**YEAR_FACT, "corrects": 999999}, 422)])
def test_fact_is_checked(seats, shared, name, body, status):  # noqa: F811
    seats[name].send(f"/runs/{shared[2]}/facts", body, status)


def test_facts_and_payments_need_a_signed_plan(seats):  # noqa: F811
    _, process_id, run_id = _plan(seats)
    assert seats["HEALTH"].send(f"/runs/{run_id}/facts", YEAR_FACT, 409)["code"] == "not_signed"
    assert _pay(seats, run_id, "B", "1", status=409)["code"] == "not_signed"
    assert _execution(seats, "FINANCE", process_id) == {"signed": False}
    _pass(seats, run_id, *ORDER[:4])
    assert _pay(seats, run_id, "B", "1", status=409)["code"] == "not_open"


def test_treasury_pays_within_the_allocation(seats, plan):  # noqa: F811
    _, process_id, run_id = plan
    assert seats["FINANCE"].send(f"/runs/{run_id}/payments", {
        "code": "B", "due": JUNE, "amount": "1", "paid_on": "2027-06-15", "evidence_code": "ПП"}, 403)
    first = _pay(seats, run_id, "B", "28.35")["id"]
    over = _pay(seats, run_id, "B", "0.01", status=409)
    assert over["code"] == "over_allocation" and "28,35" in over["message"]
    _pay(seats, run_id, "A", "1", status=422)        # проект не выбран
    _pay(seats, run_id, "RESERVE", "1", status=422)  # у резерва нет даты платежа
    _pay(seats, run_id, "INTEREST", "12", due="2027-12-31")  # фактическая ставка дошла до стресса
    # Неверную сумму исправляет новая запись, прежняя остаётся.
    _pay(seats, run_id, "B", "20", corrects=first)
    rows = _execution(seats, "TREASURY", process_id)["payments"]
    assert next(x for x in rows["rows"] if x["code"] == "B")["paid"] == {JUNE: "20"}
    assert [(x["amount"], x["effective"]) for x in rows["entries"] if x["code"] == "B"] == [("20", True), ("28.35", False)]
    # Декабрьский платёж вперёд не должен съесть июньскую часть.
    assert _pay(seats, run_id, "B", "36.71", due="2027-12-31", status=409)["code"] == "over_allocation"
    # Если к концу года оплачено всё, запоздалый июньский платёж тоже лишний.
    _pay(seats, run_id, "D", "46.2", due="2027-12-31")
    assert _pay(seats, run_id, "D", "1", status=409)["code"] == "over_allocation"
    assert "payments" not in _execution(seats, "HEALTH", process_id)


def test_m30_correction_keeps_forecast_and_payments(seats, plan):  # noqa: F811
    plan_id, first, run_id = plan
    finance = seats["FINANCE"]
    _pay(seats, run_id, "D", "23.1")
    seats["HEALTH"].send(f"/runs/{run_id}/facts", YEAR_FACT, 201)
    asked, = _execution(seats, "HEALTH", first)["deviations"]
    seats["HEALTH"].send(f"/deviations/{asked['id']}/answers", {
        "reason": "Сбой системы", "measure": "Резервные бригады", "responsible": "Главный врач",
        "due_on": "2028-02-01"}, 201)
    before = sql("SELECT run FROM process_runs WHERE id = %s", run_id)
    change = {"revision": 1, "changes": [{"object": "credit:D", "field": "index_pct", "value": "16"}]}
    assert finance.send(f"/plans/{plan_id}", change, 422, "PATCH")["code"] == "reason_required"
    finance.send(f"/plans/{plan_id}", {**change, "reason": "Подорожал кредит подрядчика"}, 200, "PATCH")
    second = _start_plan(seats, plan_id, 2)
    new_run = _run(seats, second)
    run = finance.get(f"/runs/{new_run}")
    # Г начат, поэтому остаётся, хотя без платежей победил бы набор Б + В.
    assert run["chosen"] == ["B", "D"] and run["snapshot"]["committed"] == ["D"]
    _pass(seats, new_run, *ORDER)
    new, old = finance.get(f"/plans/{plan_id}/allocations")["items"]
    assert new["reasons"] == ["Подорожал кредит подрядчика"] and old["reasons"] == []
    assert sql("SELECT run FROM process_runs WHERE id = %s", run_id) == before
    paid = _execution(seats, "TREASURY", second)["payments"]["rows"]
    assert next(x for x in paid if x["code"] == "D")["paid"] == {JUNE: "23.1"}
    assert _execution(seats, "HEALTH", first)["deviations"][0]["status"] == "replanned"
    # По заменённой росписи больше не платят и не отчитываются.
    assert _pay(seats, run_id, "D", "1", status=409)["code"] == "revision_conflict"
    assert seats["HEALTH"].send(f"/runs/{run_id}/facts", {**YEAR_FACT, "period": "2027-Q2"}, 409)[
        "code"] == "revision_conflict"


def test_new_plan_that_loses_a_payment_is_refused(seats, plan):  # noqa: F811
    plan_id, _, run_id = plan
    _pay(seats, run_id, "OB-1", "30", due="2027-03-31")
    seats["FINANCE"].send(f"/plans/{plan_id}", {"revision": 1, "reason": "Договор расторгнут", "changes": [
        {"object": "obligation:OB-1", "field": "terms", "value": None}]}, 200, "PATCH")
    latest = _run(seats, _start_plan(seats, plan_id, 2))
    assert _no(seats, "CONTROL", latest, 409) == "control_failed"
    checks = seats["CONTROL"].get(f"/runs/{latest}/control")["checks"]
    assert [x["code"] for x in checks if not x["ok"]] == ["executed"]


def test_m30_accuracy_is_shown_to_finance(seats, plan):  # noqa: F811
    _, process_id, run_id = plan
    seats["LABOUR"].send(f"/runs/{run_id}/facts", {**YEAR_FACT, "goal": "jobs", "value": 249}, 201)
    rows = {x["goal"]: x for x in _execution(seats, "FINANCE", process_id)["accuracy"]}
    assert rows["jobs"]["count"] == 1 and (rows["jobs"]["mean"], rows["jobs"]["absolute"]) == ("-3", "3")
    assert "accuracy" not in _execution(seats, "HEALTH", process_id)


def test_m29_next_year(seats, plan):  # noqa: F811
    plan_id, _, run_id = plan
    _pay(seats, run_id, "B", "28.35")
    body = {"increments": [{"project": "B", "article": "T04", "expected": "8", "included": "5"}]}
    draft = seats["FINANCE"].send(f"/plans/{plan_id}/next-year", body, 200)
    assert (draft["income"]["rows"][0]["added"], draft["income"]["total"]) == ("3", "9853")
    left = {x["code"]: x["amount"] for x in draft["obligations"]}
    assert left["B"] == "28.35" and left["D"] == "46.2" and draft["not_requested_again"] == ["B", "D"]
    assert len(draft["obligations"]) == len(left)  # каждый договор один раз
    assert draft["balance"]["closing"] is None and len(draft["balance"]["missing"]) == 4
    for code, amount in (("INCOME", "9850"), ("FUND", "20"), ("BORROWING", "80"), ("CONTRIBUTION", "30")):
        _pay(seats, run_id, code, amount, due="2027-12-31", kind="flow")
    balance = seats["FINANCE"].send(f"/plans/{plan_id}/next-year", {}, 200)["balance"]
    assert (balance["closing"], balance["opening"]) == ("9991.65", "9971.65")
    seats["FINANCE"].send(f"/plans/{plan_id}/next-year", {"increments": body["increments"] * 2}, 422)
    seats["FINANCE"].send(f"/plans/{plan_id}/next-year", {"increments": [
        {**body["increments"][0], "included": "9"}]}, 422)
    seats["HEALTH"].send(f"/plans/{plan_id}/next-year", body, 403)


def test_execution_history_is_locked(seats, plan):  # noqa: F811
    seats["HEALTH"].send(f"/runs/{plan[2]}/facts", YEAR_FACT, 201)
    _pay(seats, plan[2], "B", "1")
    for table in ("observations", "deviations", "treasury_payments"):
        for query in (f"UPDATE {table} SET created_at = now()", f"DELETE FROM {table}"):
            with pytest.raises(psycopg2.errors.RaiseException):
                sql(query)
