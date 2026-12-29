"""API v2 и PostgreSQL: диалог ведомств, права, повторы, сбои, сведения и риски."""
import json
import threading
import uuid
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient

from psycopg2.extras import RealDictCursor

from app.dao import health, processes_dao
from app.dao.database import connection
from app.dao.migrations import SQL_DIR, migrate
from app.main import app
from app.services import auth_service, process_service
from tests.conftest import temporary_database
from tests.income_book import build, changed

pytestmark = pytest.mark.skipif(not health(), reason="PostgreSQL недоступна (docker compose up -d db)")

client = TestClient(app)
API = "/api/v2"
SECRET = "TEST-NOT-FOR-DELIVERY"


def sql(query, *args):
    with connection() as conn, conn.cursor() as cur:
        cur.execute(query, args)
        return cur.fetchall() if cur.description else None


class Seat:
    """Рабочее место сотрудника: свой вход и свои заголовки."""

    def __init__(self, login, password):
        reply = client.post(f"{API}/sessions", json={"login": login, "password": password})
        assert reply.status_code == 201, reply.text
        self.headers = {"Authorization": f"Bearer {reply.json()['token']}"}

    def get(self, path, status=200):
        reply = client.get(API + path, headers=self.headers)
        assert reply.status_code == status, reply.text
        return reply.json()

    def send(self, path, body, status, method="POST", key=None):
        headers = {**self.headers, "Idempotency-Key": key or uuid.uuid4().hex}
        reply = client.request(method, API + path, json=body, headers=headers)
        assert reply.status_code == status, reply.text
        return reply.json()


@pytest.fixture(scope="module")
def seats():
    password = uuid.uuid4().hex
    auth_service.ensure_demo_users(password)
    return {agency if (agency, role) != ("FINANCE", "signatory") else "HEAD": Seat(login, password)
            for login, _, agency, role in auth_service.DEMO_USERS}


START = {"revision": 1, "profile": "expanded_v2", "scenario_codes": ["S0", "S1", "S2", "S3"],
         "knowledge_version": 5}


def _start(seats, run=True, **body):
    plan = seats["FINANCE"].send("/plans", {}, 201)
    process_service.run_pending()  # чужие сообщения из общей очереди тесту не достаются
    process = seats["FINANCE"].send(f"/plans/{plan['id']}/processes", {**START, **body}, 202)
    if run:
        process_service.run_pending()
    return plan["id"], process["process_id"]


def _answer(seats, process_id, status=202, seat="SCIENCE", key=None, request_id=None,
            guaranteed=9000, revision=1, **fact):
    if request_id is None:
        request_id = seats["SCIENCE"].get(f"/processes/{process_id}")["tasks"][0]["request_id"]
    body = {"revision": revision, "reply_to": request_id, "fact": {
        "evidence_code": "RES-7", "guaranteed": guaranteed, "unit": "patient",
        "territory": "NG", "valid_until": "2027-12-31T23:59:59Z", **fact}}
    return seats[seat].send(f"/processes/{process_id}/responses", body, status, key=key)


def _chosen(seats, process_id):
    return [(r["chosen"], r["effect"], r["preliminary"])
            for r in seats["FINANCE"].get(f"/processes/{process_id}")["runs"]]


# ----- основной сценарий -----

def test_two_agencies_change_the_choice(seats):
    _, process_id = _start(seats)
    finance = seats["FINANCE"].get(f"/processes/{process_id}")
    assert finance["status"] == "waiting" and finance["tasks"] == []
    assert finance["runs"][0]["next_action"] == "wait_for_response"
    first = seats["FINANCE"].get(f"/runs/{finance['runs'][0]['run_id']}")

    task, = seats["SCIENCE"].get(f"/processes/{process_id}")["tasks"]
    assert (task["project_code"], task["minimum"], task["sender"]) == ("B", 9000, "HEALTH")
    accepted = _answer(seats, process_id)
    assert accepted["status"] == "collecting"
    process_service.run_pending()

    finance = seats["FINANCE"].get(f"/processes/{process_id}")
    assert finance["status"] == "review" and not finance["busy"]
    assert _chosen(seats, process_id) == [(["A"], "10.00", True), (["B", "D"], "17.50", False)]
    decided = {(e["kind"], e["subject"]): e["decided_by"] for e in finance["runs"][1]["evidence"]}
    assert decided[("admission", "B")] == "H03" and decided[("joint_choice", "C+D")] == "L01"
    # Исходный расчёт и его входы не изменились.
    assert seats["FINANCE"].get(f"/runs/{first['run_id']}") == first
    details = seats["FINANCE"].get(f"/runs/{finance['runs'][1]['run_id']}")["details"]
    assert len(details["variants"]) == 16
    health_view = seats["HEALTH"].get(f"/processes/{process_id}")
    assert health_view["conclusions"]["B"]["health_admission"]["value"] == "allowed"


def test_one_patient_short(seats):
    _, process_id = _start(seats)
    _answer(seats, process_id, guaranteed=8999)
    process_service.run_pending()
    assert _chosen(seats, process_id)[-1] == (["A"], "10.00", False)


def test_events_are_read_in_pages(seats):
    _, process_id = _start(seats)
    path = f"/processes/{process_id}/events"
    first = seats["HEALTH"].get(path)
    assert [e.get("rule") for e in first["items"] if e["kind"] == "rule"] == ["H01", "H02", "H05"]
    assert seats["HEALTH"].get(f"{path}?after={first['next']}")["items"] == []
    _answer(seats, process_id)
    process_service.run_pending()
    rest = seats["HEALTH"].get(f"{path}?after={first['next']}")
    assert "H03" in [e.get("rule") for e in rest["items"]]
    assert seats["HEALTH"].get(path)["items"] == first["items"] + rest["items"]
    assert "seq" not in json.dumps(rest)  # по номерам были бы видны скрытые строки
    seats["HEALTH"].get(f"{path}?after={uuid.uuid4()}", 422)


# ----- права (M25, M09, M13) -----

@pytest.mark.parametrize("method, path", [
    ("GET", "/me"), ("GET", "/plans"), ("POST", "/plans"), ("GET", "/processes"),
    ("GET", "/processes/p1"), ("GET", "/processes/p1/events"),
    ("POST", "/processes/p1/responses"), ("GET", "/runs/1"), ("DELETE", "/sessions/current")])
def test_nothing_without_login(method, path):
    for headers in ({}, {"Authorization": "Bearer x"}, {"Authorization": "Basic x"}):
        reply = client.request(method, API + path, json={}, headers=headers)
        assert reply.status_code == 401
        assert set(reply.json()) == {"code", "field", "message", "request_id"}


def test_wrong_password_and_logout(seats):
    reply = client.post(f"{API}/sessions", json={"login": "minfin", "password": "не тот"})
    assert (reply.status_code, reply.json()["code"]) == (401, "bad_credentials")
    unknown = client.post(f"{API}/sessions", json={"login": "нет такого", "password": "x"})
    assert unknown.json()["message"] == reply.json()["message"]

    password = uuid.uuid4().hex
    sql("INSERT INTO agencies VALUES ('TRANSPORT', 'Минтранс') ON CONFLICT DO NOTHING")
    sql("INSERT INTO users (login, name, agency_code, password_hash) "
        "VALUES (%s, 'Тест', 'TRANSPORT', %s)", password, auth_service.hash_password(password))
    seat = Seat(password, password)
    assert seat.get("/me")["agency"] == "TRANSPORT" and seat.get("/processes")["items"] == []
    assert client.delete(f"{API}/sessions/current", headers=seat.headers).status_code == 204
    seat.get("/me", 401)


def test_only_hashes_are_stored(seats):
    token = seats["FINANCE"].headers["Authorization"].split()[1]
    assert sql("SELECT count(*) FROM sessions WHERE token_hash = %s", token) == [(0,)]


def test_other_agencies_cannot_act_for_finance(seats):
    plan_id, process_id = _start(seats)
    run_id = seats["FINANCE"].get(f"/processes/{process_id}")["runs"][0]["run_id"]
    for seat in (seats["SCIENCE"], seats["HEALTH"]):
        assert "name" not in seat.get("/plans")["items"][0]
        assert not {"name", "inputs"} & set(seat.get(f"/plans/{plan_id}"))
        seat.get(f"/runs/{run_id}", 403)
        seat.send("/plans", {}, 403)
        seat.send(f"/plans/{plan_id}/processes", START, 403)
        assert "runs" not in seat.get(f"/processes/{process_id}")
        assert "plan_name" not in seat.get("/processes")["items"][0]


def test_only_the_addressee_can_answer(seats):
    _, process_id = _start(seats)
    request_id = seats["SCIENCE"].get(f"/processes/{process_id}")["tasks"][0]["request_id"]
    for seat in ("HEALTH", "FINANCE"):
        assert _answer(seats, process_id, 404, seat, request_id=request_id)["code"] == "unknown_request"
    process_service.run_pending()
    assert len(_chosen(seats, process_id)) == 1


def test_uninvolved_agency_does_not_learn_about_process(seats):
    _, process_id = _start(seats)
    name = uuid.uuid4().hex
    sql("INSERT INTO agencies VALUES ('TRANSPORT', 'Минтранс') ON CONFLICT DO NOTHING")
    sql("INSERT INTO users (login, name, agency_code, password_hash) "
        "VALUES (%s, 'Тест', 'TRANSPORT', %s)", name, auth_service.hash_password(name))
    seat = Seat(name, name)
    assert seat.get(f"/processes/{process_id}", 404) .keys() == seat.get("/processes/p999999", 404).keys()
    assert seat.get(f"/processes/{process_id}/events", 404)["code"] == "not_found"


def test_forbidden_field_is_refused_and_not_stored(seats):
    _, process_id = _start(seats)
    refusal = _answer(seats, process_id, 422, private_record=SECRET)
    assert refusal["code"] == "invalid_fact" and SECRET not in json.dumps(refusal)
    refusal = _answer(seats, process_id, 422, unit=SECRET)
    assert refusal["code"] == "invalid_fact" and SECRET not in json.dumps(refusal)
    tables = [t for t, in sql("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")]
    for table in tables:
        assert sql(f"SELECT count(*) FROM {table} t WHERE t::text LIKE %s", f"%{SECRET}%") == [(0,)], table


def test_old_routes_do_not_open_new_plans(seats):
    plan_id, _ = _start(seats)
    headers = seats["FINANCE"].headers
    assert client.get(f"/api/plans/{plan_id}", headers=headers).status_code == 404
    assert plan_id not in [p["id"] for p in client.get("/api/plans", headers=headers).json()["items"]]
    assert client.get(f"/api/plans/{plan_id}/runs", headers=headers).status_code == 404


@pytest.mark.parametrize("method, path", [
    ("GET", "/plans"), ("POST", "/plans"), ("GET", "/plans/{plan}"), ("PUT", "/plans/{plan}"),
    ("GET", "/plans/{plan}/runs"), ("POST", "/plans/{plan}/runs"), ("GET", "/runs/{run}"),
    ("POST", "/runs/{run}/copy"), ("POST", "/runs/{run}/facts")])
def test_m25_old_routes_are_for_finance_only(seats, method, path):
    """Запуск, копия, история и снимки первой версии: без входа 401, чужому ведомству и на запись руководителю 403."""
    headers = seats["FINANCE"].headers
    plan = client.post("/api/plans", json={"year": 2027, "example": "budget"}, headers=headers).json()
    run = client.post(f"/api/plans/{plan['id']}/runs", json={"revision": 1, "scenario_codes": ["S1"]},
                      headers=headers).json()
    url = "/api" + path.format(plan=plan["id"], run=run["run_id"])
    body = None if method == "GET" else {}
    assert client.request(method, url, json=body).status_code == 401
    assert client.request(method, url, json=body, headers={"Authorization": "Bearer чужой".encode()}).status_code == 401
    for name in ("HEALTH", "CONTROL", "TREASURY", "GOVERNMENT"):
        reply = client.request(method, url, json=body, headers=seats[name].headers)
        assert reply.status_code == 403 and set(reply.json()) == {"code", "field", "message", "request_id"}
    head = client.request(method, url, json=body, headers=seats["HEAD"].headers).status_code
    assert head == 200 if method == "GET" else head == 403
    assert client.request(method, url, json=body, headers=headers).status_code not in (401, 403)


# ----- повторы и версии (M35, M36) -----

def test_m35_same_key_does_not_repeat_action(seats):
    finance = seats["FINANCE"]
    plan = finance.send("/plans", {}, 201, key="plan-" + (tag := uuid.uuid4().hex))
    assert finance.send("/plans", {}, 201, key="plan-" + tag) == plan
    path = f"/plans/{plan['id']}/processes"
    started = finance.send(path, START, 202, key=tag)
    assert finance.send(path, START, 202, key=tag) == started
    conflict = finance.send(path, {**START, "knowledge_version": 1}, 409, key=tag)
    assert conflict["code"] == "idempotency_conflict"
    # Двойной щелчок с новым ключом второй процесс тоже не создаёт.
    assert finance.send(path, START, 409)["code"] == "process_exists"
    process_service.run_pending()
    process_id = started["process_id"]
    answered = _answer(seats, process_id, key="answer-" + tag)
    request_id = finance.get(f"/processes/{process_id}") and sql(
        "SELECT event->>'reply_to' FROM deliveries WHERE process_id = %s ORDER BY id DESC LIMIT 1",
        int(process_id[1:]))[0][0]
    process_service.run_pending()
    assert _answer(seats, process_id, key="answer-" + tag, request_id=request_id) == answered
    process_service.run_pending()
    assert len(_chosen(seats, process_id)) == 2
    reply = client.post(API + path, json=START, headers=finance.headers)
    assert (reply.status_code, reply.json()["code"]) == (422, "idempotency_key_required")


def test_m35_parallel_clicks_start_one_process(seats):
    plan = seats["FINANCE"].send("/plans", {}, 201)
    codes, headers = [], {**seats["FINANCE"].headers, "Idempotency-Key": uuid.uuid4().hex}

    def click():
        codes.append(client.post(f"{API}/plans/{plan['id']}/processes", json=START,
                                 headers=headers).status_code)
    threads = [threading.Thread(target=click) for _ in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert codes == [202] * 4
    assert sql("SELECT count(*) FROM processes WHERE plan_id = %s", plan["id"]) == [(1,)]


def test_m36_new_revision_stops_old_process(seats):
    plan_id, process_id = _start(seats)
    request_id = seats["SCIENCE"].get(f"/processes/{process_id}")["tasks"][0]["request_id"]
    change = {"revision": 1, "changes": [
        {"object": "fact:source_terms:S-EDU", "field": "allowed_purposes", "value": ["обучение"]}]}
    codes = []

    def edit():
        reply = client.patch(f"{API}/plans/{plan_id}", json=change, headers={
            **seats["TREASURY"].headers, "Idempotency-Key": uuid.uuid4().hex})
        codes.append(reply.status_code)
    threads = [threading.Thread(target=edit) for _ in range(2)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(codes) == [200, 409]

    late = _answer(seats, process_id, 409, request_id=request_id)
    assert late["code"] == "revision_conflict"
    process_service.run_pending()
    old = seats["FINANCE"].get(f"/processes/{process_id}")
    assert (old["status"], len(old["runs"])) == ("superseded", 1)
    kinds = [row[0]["kind"] for row in sql(
        "SELECT entry FROM process_journal WHERE process_id = %s ORDER BY seq", int(process_id[1:]))]
    assert kinds[-2:] == ["superseded", "stale"]

    # Новая версия считается по новым условиям (M10): источник Г запрещён.
    second = seats["FINANCE"].send(f"/plans/{plan_id}/processes", {**START, "revision": 2}, 202)
    process_service.run_pending()
    _answer(seats, second["process_id"], revision=2)
    process_service.run_pending()
    assert _chosen(seats, second["process_id"])[-1] == (["B", "C"], "15.00", False)


@pytest.mark.parametrize("change", [
    {"object": "project:D", "field": "winner", "value": True},
    {"object": "project:Z", "field": "hours", "value": 1},
    {"object": "scenario:S3", "field": "limit", "value": "много"},
    {"object": "scenario:S3", "field": "limit", "value": None},
    {"object": "scenario:S3", "field": "limit", "value": 109},
    {"object": "project:D", "field": "nominal_cost", "value": {"S9": "1"}},
])
def test_one_wrong_change_rejects_all(seats, change):
    plan = seats["FINANCE"].send("/plans", {}, 201)
    good = {"object": "resource:hours", "field": "total", "value": 994}
    refusal = seats["FINANCE"].send(f"/plans/{plan['id']}", {"revision": 1, "changes": [good, change]},
                                    422, "PATCH")
    assert (refusal["code"], refusal["field"]) == ("invalid_change", "changes.1")
    stored = seats["FINANCE"].get(f"/plans/{plan['id']}")
    assert (stored["revision"], stored["inputs"]["hours"]["total"]) == (1, 1000)


# ----- сбои исполнителя (M37) и ожидание -----

def _expire_lease(process_id):
    sql("UPDATE deliveries SET lease_until = now() - interval '1 second' "
        "WHERE process_id = %s AND status = 'processing'", int(process_id[1:]))


def test_m37_message_returns_after_worker_stops(seats):
    _, process_id = _start(seats, run=False)
    with connection() as conn:
        lost = processes_dao.take(conn)  # исполнитель взял сообщение и остановился
    assert lost["attempts"] == 1
    assert process_service.process_one() is False  # пока аренда действует, порядок не нарушается
    _expire_lease(process_id)
    process_service.run_pending()
    assert seats["FINANCE"].get(f"/processes/{process_id}")["status"] == "waiting"
    rows = sql("SELECT status, attempts FROM deliveries WHERE process_id = %s ORDER BY id",
               int(process_id[1:]))
    assert rows[0] == ("done", 2) and {status for status, _ in rows} == {"done"}
    journal = [r[0] for r in sql("SELECT entry FROM process_journal WHERE process_id = %s",
                                 int(process_id[1:]))]
    assert [r["attempt"] for r in journal if r["kind"] == "redelivered"] == [2]
    assert len(_chosen(seats, process_id)) == 1
    with connection() as conn:  # прежний исполнитель вернулся: сообщение уже не его
        assert not processes_dao.still_mine(conn, lost)


def test_m37_failed_step_leaves_no_trace(seats, monkeypatch):
    _, process_id = _start(seats, run=False)
    before = sql("SELECT status, cursor::text FROM processes WHERE id = %s", int(process_id[1:]))
    original = processes_dao.save

    def broken(conn, process, done=None):
        original(conn, process, done)
        raise RuntimeError("сбой до фиксации")
    monkeypatch.setattr(processes_dao, "save", broken)
    with pytest.raises(RuntimeError):
        process_service.process_one()
    assert sql("SELECT status, cursor::text FROM processes WHERE id = %s",
               int(process_id[1:])) == before
    assert sql("SELECT count(*) FROM process_events WHERE process_id = %s",
               int(process_id[1:])) == [(0,)]
    monkeypatch.undo()
    for _ in range(process_service.MAX_ATTEMPTS + 1):  # постоянный сбой не крутится вечно
        _expire_lease(process_id)
        with connection() as conn:
            processes_dao.take(conn)
    _expire_lease(process_id)
    process_service.run_pending()
    failed = seats["FINANCE"].get(f"/processes/{process_id}")
    assert (failed["status"], failed["reason"]) == ("failed", "handler_error")


def test_silence_repeats_once_then_goes_to_a_person(seats):
    _, process_id = _start(seats)
    for _ in range(3):
        sql("UPDATE process_waits SET deadline = now() - interval '1 second' WHERE process_id = %s",
            int(process_id[1:]))
        process_service.tick()
        process_service.run_pending()
    task, = seats["SCIENCE"].get(f"/processes/{process_id}")["tasks"]
    assert task["escalated"] is True
    assert seats["FINANCE"].get(f"/processes/{process_id}")["status"] == "waiting"
    _answer(seats, process_id)
    process_service.run_pending()
    assert _chosen(seats, process_id)[-1][0] == ["B", "D"]


@pytest.mark.parametrize("part", ["", "/events"])
def test_reading_during_processing_sees_one_moment(seats, monkeypatch, part):
    """Исполнитель записывает шаги ровно между двумя запросами одного чтения."""
    _, process_id = _start(seats, run=False)
    fired = []

    class Racing(RealDictCursor):
        def execute(self, query, args=None):
            super().execute(query, args)
            if "FROM process_events" in str(query) and not fired:
                fired.append(True)
                process_service.run_pending()
    monkeypatch.setattr(processes_dao, "cursor", lambda conn: conn.cursor(cursor_factory=Racing))
    seen = seats["FINANCE"].get(f"/processes/{process_id}{part}")
    assert fired and seen["status"] == "collecting" and seen["busy"]
    assert seats["FINANCE"].get(f"/processes/{process_id}{part}")["status"] == "waiting"


def test_background_worker_finishes_dialogue_by_itself(seats):
    _, process_id = _start(seats, run=False)
    worker = process_service.Worker(pause=0.05)
    worker.start()
    try:
        def until(status):
            for _ in range(200):
                if seats["FINANCE"].get(f"/processes/{process_id}")["status"] == status:
                    return
                threading.Event().wait(0.02)
            raise AssertionError(f"нет состояния {status}")
        until("waiting")
        _answer(seats, process_id)
        until("review")
    finally:
        worker.stop()
    assert not worker.is_alive()
    assert _chosen(seats, process_id)[-1] == (["B", "D"], "17.50", False)


# ----- сведения ведомств -----

def test_agency_changes_only_its_own_facts(seats):
    plan = seats["FINANCE"].send("/plans", {}, 201)
    path = f"/plans/{plan['id']}"
    workshop = next(f for f in seats["EDU"].get(path)["facts"] if f["title"].startswith("Материал"))
    change = {"object": workshop["object"], "field": "confirmed", "value": 8}

    # Чужое, несуществующее и закрытое от правки дают один и тот же отказ.
    refusals = [
        seats["LABOUR"].send(path, {"revision": 1, "changes": [change]}, 422, "PATCH"),
        seats["LABOUR"].send(path, {"revision": 1, "changes": [{**change, "object": "fact:x:C"}]},
                             422, "PATCH"),
        seats["EDU"].send(path, {"revision": 1, "changes": [{**change, "field": "required"}]},
                          422, "PATCH"),
        seats["FINANCE"].send(path, {"revision": 1, "changes": [change]}, 422, "PATCH")]
    assert {(r["code"], r["message"]) for r in refusals} == {
        ("invalid_change", "Это поле нельзя изменить.")}
    for value in (-1, "8", True, 1.5):
        seats["EDU"].send(path, {"revision": 1, "changes": [{**change, "value": value}]}, 422, "PATCH")

    assert seats["EDU"].send(path, {"revision": 1, "changes": [change]}, 200, "PATCH")["revision"] == 2
    seen = json.dumps(seats["LABOUR"].get(path), ensure_ascii=False)
    assert "мастерской" not in seen and "source_terms" not in seen
    process = seats["FINANCE"].send(f"{path}/processes", {**START, "revision": 2}, 202)
    process_service.run_pending()
    view = seats["EDU"].get(f"/processes/{process['process_id']}")
    assert view["conclusions"]["C"]["readiness"]["value"] == "denied"


def test_missing_source_list_is_asked_from_treasury(seats):
    plan = seats["FINANCE"].send("/plans", {}, 201)
    path = f"/plans/{plan['id']}"
    seats["TREASURY"].send(path, {"revision": 1, "changes": [
        {"object": "fact:source_terms:S-EDU", "field": "allowed_purposes", "value": None}]}, 200, "PATCH")
    process_id = seats["FINANCE"].send(f"{path}/processes", {**START, "revision": 2}, 202)["process_id"]
    process_service.run_pending()
    _answer(seats, process_id, revision=2)
    process_service.run_pending()
    run = seats["FINANCE"].get(f"/processes/{process_id}")["runs"][-1]
    assert (run["preliminary"], [n["subject"] for n in run["waiting_for"]]) == (True, ["C", "D"])

    tasks = seats["TREASURY"].get(f"/processes/{process_id}")["tasks"]
    assert [(t["type"], t["purpose"]) for t in tasks] == [
        ("source.request", "обучение"), ("source.request", "стажировки")]
    for task in tasks:
        seats["TREASURY"].send(f"/processes/{process_id}/responses", {
            "revision": 2, "reply_to": task["request_id"], "fact": {
                "evidence_code": "NG-SRC-01", "territory": "NG",
                "allowed_purposes": ["обучение", "стажировки"],
                "valid_until": "2027-12-31T23:59:59Z"}}, 202)
    process_service.run_pending()
    assert _chosen(seats, process_id)[-1] == (["B", "D"], "17.50", False)


# ----- риски (M11, M12) -----

RISK = {"code": "TEST-1", "event": "Срыв поставки", "category": "инфраструктурный",
        "probability_pct": "25", "probability_basis": "3 случая из 12", "impact_class": 3,
        "owner_name": "Отдел снабжения", "measure": "Второй поставщик", "review_date": "2027-03-01",
        "residual": "Задержка до недели", "shared_summary": "Возможна задержка запуска"}


def _risk(seats, seat, status, version=0, **change):
    return seats[seat].send("/risks", {"version": version, "risk": {**RISK, **change}}, status)


def test_m11_score_and_escalation(seats):
    for agency in ("HEALTH", "SCIENCE", "EDU", "LABOUR", "TREASURY", "FINANCE"):  # таблица из ТЗ
        assert len(seats[agency].get("/risks")["items"]) >= 1, agency
    saved = _risk(seats, "EDU", 201, code="M11")
    assert saved["assessment"] == {"probability_class": 2, "score": 6, "reaction": "escalate",
                                   "next_step": "escalate", "check_required": False}
    stored = next(r for r in seats["EDU"].get("/risks")["items"] if r["code"] == "M11")
    assert {k: stored[k] for k in ("measure", "review_date", "owner_name", "residual")} == {
        k: RISK[k] for k in ("measure", "review_date", "owner_name", "residual")}


@pytest.mark.parametrize("percent, impact, score, reaction", [
    ("10", 1, 1, "observe"), ("10.01", 1, 2, "observe"), ("30", 2, 4, "act"),
    ("30.01", 1, 3, "act"), ("30.01", 2, 6, "escalate"), ("0", 3, 3, "act"), ("100", 3, 9, "escalate")])
def test_risk_matrix_borders(percent, impact, score, reaction):
    from app.agents.risks import assess
    result = assess({**RISK, "probability_pct": percent, "impact_class": impact,
                     "threatens_guarantee": False, "stress_damages": []})
    assert (result["score"], result["reaction"]) == (score, reaction)


def test_m12_unknown_probability_is_not_zero(seats):
    empty = dict(code="M12", probability_pct=None, probability_basis=None)
    first = _risk(seats, "SCIENCE", 201, **empty)["assessment"]
    assert (first["score"], first["reaction"], first["next_step"]) == (
        None, "not_assessed", "request_range")
    second = _risk(seats, "SCIENCE", 201, version=1, **empty, stress_damages=["10", "35"])
    assert second["assessment"]["next_step"] == "approve_reserve"
    history = seats["SCIENCE"].get("/risks/M12/history")["items"]
    assert [h["stress_damages"] for h in history] == [[], ["10", "35"]]


def test_risk_details_stay_with_owner(seats):
    _risk(seats, "LABOUR", 201, code="PRIV", cause=SECRET, shared_summary=None)
    _risk(seats, "LABOUR", 201, code="OPEN", cause=SECRET)
    shared = seats["FINANCE"].get("/risks")
    assert SECRET not in json.dumps(shared)
    codes = [r["code"] for r in shared["shared"] if r["agency"] == "LABOUR"]
    assert "OPEN" in codes and "PRIV" not in codes
    assert "shared" not in seats["EDU"].get("/risks")
    seats["EDU"].get("/risks/PRIV/history", 404)


@pytest.mark.parametrize("change, field", [
    ({"probability_basis": None}, None), ({"measure": None}, None), ({"probability_pct": "101"},
    "probability_pct"), ({"impact_class": 4}, "impact_class"), ({"score": 1}, None)])
def test_incomplete_risk_is_refused(seats, change, field):
    refusal = _risk(seats, "EDU", 422, code="BAD", **change)
    assert (refusal["code"], refusal["field"]) == ("invalid_risk", field)


def test_risk_edit_conflict(seats):
    _risk(seats, "TREASURY", 201, code="CONF")
    _risk(seats, "TREASURY", 201, version=1, code="CONF", impact_class=1)
    assert _risk(seats, "TREASURY", 409, version=1, code="CONF")["code"] == "revision_conflict"


# ----- регионы, суды и субсидии (M20, M22) -----

def _start_plan(seats, plan_id, revision):
    process_id = seats["FINANCE"].send(f"/plans/{plan_id}/processes", {**START, "revision": revision}, 202)["process_id"]
    process_service.run_pending()
    _answer(seats, process_id, revision=revision)
    process_service.run_pending()
    return process_id


def _region_answer(seats, seat, process_id, request, **fact):
    seats[seat].send(f"/processes/{process_id}/responses", {
        "revision": 2, "reply_to": request["request_id"], "fact": {
            "evidence_code": "Р-1", "territory": "NG", "valid_until": "2027-12-31T23:59:59Z", **fact}}, 202)
    process_service.run_pending()


def test_m20_courts_publish_and_supplier_answers(seats):
    plan_id = seats["FINANCE"].send("/plans", {}, 201)["id"]
    seats["COURTS"].send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "fact:disputes:NORTH", "field": "disputes", "value": 12}]}, 200, "PATCH")
    process_id = _start_plan(seats, plan_id, 2)
    task, = seats["NORTH"].get(f"/processes/{process_id}")["tasks"]
    assert (task["type"], task["needed_by"]) == ("supply.request", "2027-04-01")
    assert seats["SOUTH"].get(f"/processes/{process_id}", 404)["code"] == "not_found"
    _region_answer(seats, "NORTH", process_id, task, delivery_date="2027-03-01")
    assert _chosen(seats, process_id)[-1] == (["B", "D"], "17.50", False)


def test_m22_subsidy_through_api(seats):
    finance = seats["FINANCE"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    terms = {"full_cost": "10", "share_pct": 20, "region": "SOUTH", "source_code": "S-EDU"}
    for wrong in ({**terms, "share_pct": 120}, {**terms, "full_cost": "0"}, {**terms, "region": "EAST"},
                  {**terms, "extra": 1}, "10"):
        finance.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
            {"object": "subsidy:SUB-1", "field": "terms", "value": wrong}]}, 422, "PATCH")
    finance.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "subsidy:SUB-1", "field": "terms", "value": terms}]}, 200, "PATCH")
    process_id = _start_plan(seats, plan_id, 2)
    region = seats["SOUTH"]
    task, = region.get(f"/processes/{process_id}")["tasks"]
    assert (task["type"], task["required_regional"]) == ("cofinancing.request", "2")
    _region_answer(seats, "SOUTH", process_id, task, regional="1")
    view = region.get(f"/processes/{process_id}")
    assert view["tasks"] == [] and [a["request_id"] for a in view["answered"]] == [task["request_id"]]
    # Ответ можно исправить: это новая версия факта, а не правка старой.
    _region_answer(seats, "SOUTH", process_id, task, regional="2")
    run = finance.get(f"/processes/{process_id}")["runs"][-1]
    assert (run["chosen"], run["subsidies"][0]["federal"]) == (["B", "C"], "8")
    facts = sql("SELECT fact->'values'->>'regional' FROM process_facts WHERE process_id = %s "
                "AND owner_code = 'SOUTH' ORDER BY seq", int(process_id[1:]))
    assert facts == [("1",), ("2",)]


# ----- фонд и чрезвычайный резерв (A10, M12) -----

def test_fund_manager_and_emergency_service_have_own_seats(seats):
    finance, fund, rescue = seats["FINANCE"], seats["FUND"], seats["EMERGENCY"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    own, = fund.get(f"/plans/{plan_id}")["facts"]
    assert own["object"] == "fact:fund:FUND"
    assert list(own["editable"])[:3] == ["net_assets", "real_return_pct", "liquidity"]  # порядок формы
    assert [f["object"] for f in rescue.get(f"/plans/{plan_id}")["facts"]] == ["fact:losses:RESERVE"]
    for wrong in ({"field": "paid", "value": 8}, {"field": "stressed_scenarios", "value": ["S9"]},
                  {"field": "real_return_pct", "value": "4%"}):
        fund.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
            {"object": "fact:fund:FUND", **wrong}]}, 422, "PATCH")
    rescue.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "fact:fund:FUND", "field": "paid", "value": "8"}]}, 422, "PATCH")
    fund.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "fact:fund:FUND", "field": "paid", "value": "8"},
        {"object": "fact:fund:FUND", "field": "real_capital", "value": "990"}]}, 200, "PATCH")
    process_id = _start_plan(seats, plan_id, 2)
    run = finance.get(f"/processes/{process_id}")["runs"][-1]
    details = finance.get(f"/runs/{run['run_id']}")["snapshot"]
    assert [details["scenarios"][c]["limit"] for c in ("S0", "S3")] == ["138", "117"]
    assert details["fund"]["capital_gap"] == "10"


def test_m12_reserve_waits_for_approval(seats):
    finance, rescue = seats["FINANCE"], seats["EMERGENCY"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    rescue.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "fact:losses:RESERVE", "field": "losses", "value": None}]}, 200, "PATCH")
    view = finance.get(f"/processes/{_start_plan(seats, plan_id, 2)}")
    assert view["status"] == "waiting"
    assert view["runs"][-1]["waiting_for"] == [{"kind": "reserve_approval", "subject": "RESERVE"}]
    finance.send(f"/plans/{plan_id}", {"revision": 2, "changes": [
        {"object": "reserve:RESERVE", "field": "approved",
         "value": {"amount": "35", "basis": "Постановление 7"}}]}, 200, "PATCH")
    view = finance.get(f"/processes/{_start_plan(seats, plan_id, 3)}")
    assert (view["status"], view["runs"][-1]["preliminary"]) == ("review", False)


def test_plan_saved_before_the_balance_still_works(seats):
    finance = seats["FINANCE"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    with connection() as conn, conn.cursor() as cur:  # так план выглядел до миграции 008
        cur.execute("UPDATE plan_revisions SET inputs = inputs - 'budget' WHERE plan_id = %s", (plan_id,))
        assert cur.rowcount == 1
    assert finance.get(f"/plans/{plan_id}")["inputs"]["budget"]["policy"]["fund"]["approved"] == "20"
    process_id = _start_plan(seats, plan_id, 1)
    assert _chosen(seats, process_id)[-1] == (["B", "D"], "17.50", False)
    # Сведения фонда и ЦБ не только запрошены, но и учтены в расчёте.
    run = finance.get(f"/processes/{process_id}")["runs"][-1]
    details = finance.get(f"/runs/{run['run_id']}")["snapshot"]
    assert details["fund"]["decision"] == "allowed" and details["budget"]["S0"]["cap"] == "10000"


def test_a09_gap_stops_the_choice(seats):
    finance, rescue = seats["FINANCE"], seats["EMERGENCY"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    rescue.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "fact:losses:RESERVE", "field": "old_claims", "value": "170"}]}, 200, "PATCH")
    run = finance.get(f"/processes/{_start_plan(seats, plan_id, 2)}")["runs"][-1]
    assert (run["result"], run["chosen"], run["gap"]["amount"]) == ("budget_gap", [], "51")


# ----- реестр обязательств и касса (A02, A11, A12) -----

def test_a02_gap_comes_from_the_treasury(seats):
    finance, treasury = seats["FINANCE"], seats["TREASURY"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    treasury.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "fact:cash:CASH-2027-06-30", "field": "available", "value": "55"}]}, 200, "PATCH")
    process_id = _start_plan(seats, plan_id, 2)
    run = finance.get(f"/processes/{process_id}")["runs"][-1]
    assert (run["gap"]["amount"], run["gap"]["date"], run["gap"]["codes"]) == ("5", "2027-06-30", ["OB-1"])
    # Казначейство видит свой вывод, но не чужой расчёт.
    view = treasury.get(f"/processes/{process_id}")
    assert view["conclusions"]["CASH-2027-06-30"]["shortage"]["value"] == "5" and "runs" not in view


def test_register_is_edited_by_finance_only(seats):
    finance = seats["FINANCE"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    row = {"title": "Ремонт", "agency": "HEALTH", "basis": "Договор № 3", "source": "GENERAL",
           "quantity": "0", "tariff": "0", "fixed": "5",
           "schedule": {"kind": "shares", "values": {"2027-06-30": "50", "2027-12-31": "45"}}}
    change = {"object": "obligation:RP-3", "field": "new", "value": row}
    seats["HEALTH"].send(f"/plans/{plan_id}", {"revision": 1, "changes": [change]}, 422, "PATCH")
    reply = finance.send(f"/plans/{plan_id}", {"revision": 1, "changes": [change]}, 422, "PATCH")
    assert reply["field"] == "changes.0" and "95 %" in reply["message"]
    row["schedule"]["values"]["2027-12-31"] = "50"
    finance.send(f"/plans/{plan_id}", {"revision": 1, "changes": [change]}, 200, "PATCH")
    reply = finance.send(f"/plans/{plan_id}", {"revision": 2, "changes": [change]}, 422, "PATCH")
    assert "RP-3 уже есть" in reply["message"]
    process_id = _start_plan(seats, plan_id, 2)
    run = finance.get(f"/processes/{process_id}")["runs"][-1]
    details = finance.get(f"/runs/{run['run_id']}")
    assert details["snapshot"]["scenarios"]["S3"]["limit"] == "104"
    assert [x["code"] for x in details["details"]["payments"]["lines"]] == ["OB-1", "OB-2", "RP-3"]


# ----- ставка ЦБ и условия займа (A04, A05) -----

def test_a04_a05_through_api(seats):
    finance, bank = seats["FINANCE"], seats["BANK"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    own, = bank.get(f"/plans/{plan_id}")["facts"]
    assert own["object"] == "fact:rate:RATE"
    decision = {"next_rate_pct": "10", "announced": "2027-06-20", "effective": "2027-07-01"}
    for field, wrong in (("effective", "2027-02-30"), ("effective", "01.07.2027"), ("effective", 7),
                         ("next_rate_pct", "10 %")):
        bank.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
            {"object": "fact:rate:RATE", "field": field, "value": wrong}]}, 422, "PATCH")
    bank.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "fact:rate:RATE", "field": k, "value": v} for k, v in decision.items()]}, 200, "PATCH")

    def limit(revision):
        run = finance.get(f"/processes/{_start_plan(seats, plan_id, revision)}")["runs"][-1]
        return finance.get(f"/runs/{run['run_id']}")["snapshot"]["scenarios"]["S0"]["limit"]
    assert limit(2) == "150"
    bank.send(f"/plans/{plan_id}", {"revision": 2, "changes": [
        {"object": "debt:LOAN", "field": "fixings", "value": ["2027-01-01"]}]}, 422, "PATCH")
    finance.send(f"/plans/{plan_id}", {"revision": 2, "changes": [
        {"object": "debt:LOAN", "field": "fixings", "value": ["2027-01-01", "2027-07-01"]}]}, 200, "PATCH")
    assert limit(3) == "149"


# ----- объёмы и разрешённые графики (M39, M40) -----

def test_volumes_and_schedule_options_through_api(seats):
    finance = seats["FINANCE"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    row = {"title": "Ремонт", "agency": "HEALTH", "basis": "Договор № 3", "source": "GENERAL",
           "quantity": "0", "tariff": "0", "fixed": "20", "schedule": {
               "kind": "options", "values": {"2027-06-30": "20"}, "options": [{"2027-12-31": "20"}]}}
    changes = [{"object": "obligation:RP-3", "field": "new", "value": row},
               {"object": "cash:2027-06-30", "field": "limit", "value": "40"},
               {"object": "scenario:S3", "field": "limit", "value": "150"},
               {"object": "project:A", "field": "volume", "value": {"min_pct": "20", "step_pct": "10"}}]
    seats["HEALTH"].send(f"/plans/{plan_id}", {"revision": 1, "changes": changes[3:]}, 422, "PATCH")
    finance.send(f"/plans/{plan_id}", {"revision": 1, "changes": changes}, 200, "PATCH")
    run = finance.get(f"/processes/{_start_plan(seats, plan_id, 2)}")["runs"][-1]
    assert (run["result"], run["certainty"], run["bound"]) == ("ok", "optimal", None)
    details = finance.get(f"/runs/{run['run_id']}")
    repair, = [x for x in details["details"]["payments"]["lines"] if x["code"] == "RP-3"]
    assert repair["amounts"]["2027-12-31"] == "20"
    assert any("volumes" in v for v in details["details"]["variants"])


# ----- загрузка доходов (M43) -----

def _upload(seat, plan_id, content, status=201, name="Доходы.xlsx"):
    reply = client.post(f"{API}/imports", params={"plan_id": plan_id}, content=content, headers={
        **seat.headers, "Idempotency-Key": uuid.uuid4().hex, "X-File-Name": quote(name)})
    assert reply.status_code == status, reply.text
    return reply.json()


def test_m43_import_preview_and_publish(seats):
    finance = seats["FINANCE"]
    plan_id, process_id = _start(seats)
    batch = _upload(finance, plan_id, build())
    preview = finance.get(f"/imports/{batch['id']}")
    assert (preview["status"], preview["rows"], preview["file_name"]) == ("checked", 17, "Доходы.xlsx")
    assert preview["changes"]["first"] and not preview["in_use"]
    assert finance.get(f"/plans/{plan_id}")["revision"] == 1  # предпросмотр план не меняет

    published = finance.send(f"/imports/{batch['id']}/publish", {"revision": 1}, 200)
    assert published == {"id": plan_id, "revision": 2, "changed": True}
    inputs = finance.get(f"/plans/{plan_id}")["inputs"]
    assert inputs["limits"] == ["150", "148", "129", "109"] and len(inputs["income"]["rows"]) == 17
    assert finance.get(f"/processes/{process_id}")["status"] == "superseded"

    # Та же книга и её пересохранённая копия второй партии не создают.
    for content in (build(), build(author="другой автор")):
        assert _upload(finance, plan_id, content, 200) == {
            "id": batch["id"], "status": "published", "repeated": True}
    again = finance.send(f"/imports/{batch['id']}/publish", {"revision": 2}, 200)
    assert again == {"id": plan_id, "revision": 2, "changed": False}
    assert len(finance.get(f"/imports?plan_id={plan_id}")["items"]) == 1


def test_m43_broken_book_changes_nothing(seats):
    finance = seats["FINANCE"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    good = _upload(finance, plan_id, build())
    finance.send(f"/imports/{good['id']}/publish", {"revision": 1}, 200)
    before = finance.get(f"/plans/{plan_id}")

    bad = _upload(finance, plan_id, build(rows=changed("G01", other=58.2)))
    assert bad["status"] == "rejected"
    error, = finance.get(f"/imports/{bad['id']}")["errors"]
    assert (error["code"], error["row"], error["period"]) == ("G01", 22, "01.07–31.12")
    refusal = finance.send(f"/imports/{bad['id']}/publish", {"revision": 2}, 422)
    assert refusal["code"] == "import_has_errors"
    assert finance.get(f"/plans/{plan_id}") == before


def test_new_income_changes_the_choice(seats):
    finance = seats["FINANCE"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    # Услуги дают на 0,2 млн больше: лимит 109,20, и набор А + В проходит (M17).
    batch = _upload(finance, plan_id, build(rows=changed("S01", rate=300.2)))
    assert finance.get(f"/imports/{batch['id']}")["warnings"]
    finance.send(f"/imports/{batch['id']}/publish", {"revision": 1}, 200)
    process_id = finance.send(f"/plans/{plan_id}/processes", {**START, "revision": 2}, 202)["process_id"]
    process_service.run_pending()
    _answer(seats, process_id, revision=2)
    process_service.run_pending()
    assert _chosen(seats, process_id)[-1] == (["A", "C"], "21.54", False)

    manual = {"revision": 2, "changes": [{"object": "scenario:S3", "field": "limit", "value": "500"}]}
    refusal = finance.send(f"/plans/{plan_id}", manual, 422, "PATCH")
    assert "рассчитан из доходов" in refusal["message"]


def test_return_to_previous_batch_is_a_new_revision(seats):
    finance = seats["FINANCE"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    first = _upload(finance, plan_id, build())["id"]
    second = _upload(finance, plan_id, build(rows=changed("S01", rate=310)))["id"]
    for revision, batch in enumerate((first, second, first), 1):
        assert finance.send(f"/imports/{batch}/publish", {"revision": revision}, 200)["revision"] == revision + 1
    assert finance.send(f"/imports/{second}/publish", {"revision": 1}, 409)["code"] == "revision_conflict"
    assert finance.get(f"/plans/{plan_id}")["inputs"]["limits"][3] == "109"


def test_import_is_only_for_finance_and_small_files(seats):
    plan_id = seats["FINANCE"].send("/plans", {}, 201)["id"]
    batch = _upload(seats["FINANCE"], plan_id, build())["id"]
    _upload(seats["HEALTH"], plan_id, build(), 403)
    seats["HEALTH"].get(f"/imports/{batch}", 403)
    seats["HEALTH"].get(f"/imports?plan_id={plan_id}", 403)
    seats["HEALTH"].send(f"/imports/{batch}/publish", {"revision": 1}, 403)
    assert "income" not in json.dumps(seats["HEALTH"].get(f"/plans/{plan_id}"))
    assert client.post(f"{API}/imports?plan_id={plan_id}", content=b"x").status_code == 401
    assert _upload(seats["FINANCE"], plan_id, b"x" * (2 * 1024 * 1024 + 1), 413)["code"] == "file_too_large"
    assert _upload(seats["FINANCE"], plan_id, b"text", 422)["code"] == "invalid_file"
    _upload(seats["FINANCE"], 10 ** 9, build(), 404)


# ----- миграции (M38) -----

def test_m38_old_database_keeps_its_data():
    from app.dao import plans_dao
    from tests.demo import budget_plan

    with temporary_database():
        for name in ("schema.sql", "seed.sql"):  # база прежней версии
            sql((SQL_DIR / name).read_text(encoding="utf-8"))
        sql("INSERT INTO plans (year, name, kind) VALUES (2027, 'старый план', 'budget')")
        sql("INSERT INTO runs (plan_id, revision, algorithm_version, scenario_codes, status, "
            "snapshot, result) VALUES (1, 1, 'v1', '[]', 'ok', '{}', '{}')")
        sql("INSERT INTO facts (run_id, indicator, scenario, territory, date, value, forecast, source) "
            "VALUES (1, 'service', 'S1', 'Север', '2028-06-30', 99, 102, 'реестр')")
        sql("INSERT INTO resources (plan_id, total, emergency_reserved) VALUES (1, 8, 2), (1, 17, 0)")
        sql("INSERT INTO targets (plan_id, name) VALUES (1, 'основная'), (1, 'дополнительная')")
        tables = ("plans", "runs", "facts", "rules", "resources", "targets")
        before = [sql(f"SELECT t::text FROM {t} t ORDER BY 1") for t in tables]
        assert migrate() == ["001_schema", "002_seed", "003_agents", "004_agencies",
                             "005_imports", "006_knowledge",
                             "007_regions", "008_alpha", "009_cash",
                             "010_rate", "011_approval", "012_execution", "013_aid",
                             "014_knowledge_review", "015_catalog", "016_graph_scope", "017_access",
                             "018_weights", "019_carryover", "020_norm_comparisons", "021_state", "022_state_revision"]
        assert migrate() == []
        assert [sql(f"SELECT t::text FROM {t} t ORDER BY 1") for t in tables] == before
        assert sql("SELECT count(*) FROM agencies") == [(98,)]
        old = plans_dao.get_plan(1)
        assert [r["total"] for r in old["resources"]] == ["8", "17"]
        assert [s["name"] for s in old["services"]] == ["основная", "дополнительная"]
        assert plans_dao.update_plan(1, budget_plan(), 1) == 2
        assert plans_dao.get_plan(1, 1) == old
        updated = plans_dao.get_plan(1)
        assert updated["services"][1] == old["services"][1]
        assert updated["resources"][1] == old["resources"][1]
        assert [sql(f"SELECT t::text FROM {t} t ORDER BY 1") for t in tables[1:]] == before[1:]
