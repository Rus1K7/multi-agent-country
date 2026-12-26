"""Этап 1 через API v2 и PostgreSQL: диалог двух ведомств, права, повторы, сбои."""
import json
import threading
import uuid

import pytest
from fastapi.testclient import TestClient

from app.dao import health, processes_dao
from app.dao.database import connection
from app.dao.migrations import SQL_DIR, migrate
from app.main import app
from app.services import auth_service, process_service
from tests.conftest import temporary_database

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
    return {agency: Seat(login, password) for login, _, agency in auth_service.DEMO_USERS}


START = {"revision": 1, "profile": "expanded_v2", "scenario_codes": ["S0", "S1", "S2", "S3"],
         "knowledge_version": 1}


def _start(seats, run=True, **body):
    plan = seats["FINANCE"].send("/plans", {}, 201)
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
    assert finance["runs"][1]["evidence"][0]["decided_by"] == "H03"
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
    sql("INSERT INTO users (login, name, agency_code, password_hash) VALUES (%s, 'Тест', 'EDU', %s)",
        password, auth_service.hash_password(password))
    seat = Seat(password, password)
    assert seat.get("/me")["agency"] == "EDU" and seat.get("/processes")["items"] == []
    assert client.delete(f"{API}/sessions/current", headers=seat.headers).status_code == 204
    seat.get("/me", 401)


def test_only_hashes_are_stored(seats):
    token = seats["FINANCE"].headers["Authorization"].split()[1]
    assert sql("SELECT count(*) FROM sessions WHERE token_hash = %s", token) == [(0,)]


def test_other_agencies_cannot_act_for_finance(seats):
    plan_id, process_id = _start(seats)
    run_id = seats["FINANCE"].get(f"/processes/{process_id}")["runs"][0]["run_id"]
    for seat in (seats["SCIENCE"], seats["HEALTH"]):
        seat.get("/plans", 403)
        seat.get(f"/plans/{plan_id}", 403)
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
    sql("INSERT INTO users (login, name, agency_code, password_hash) VALUES (%s, 'Тест', 'LABOUR', %s)",
        name, auth_service.hash_password(name))
    seat = Seat(name, name)
    assert seat.get(f"/processes/{process_id}", 404) .keys() == seat.get("/processes/p999999", 404).keys()
    assert seat.get(f"/processes/{process_id}/events", 404)["code"] == "not_found"


def test_forbidden_field_is_refused_and_not_stored(seats):
    _, process_id = _start(seats)
    refusal = _answer(seats, process_id, 422, private_record=SECRET)
    assert refusal["code"] == "invalid_request" and SECRET not in json.dumps(refusal)
    refusal = _answer(seats, process_id, 422, unit=SECRET)
    assert refusal["code"] == "invalid_fact" and SECRET not in json.dumps(refusal)
    tables = [t for t, in sql("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")]
    for table in tables:
        assert sql(f"SELECT count(*) FROM {table} t WHERE t::text LIKE %s", f"%{SECRET}%") == [(0,)], table


def test_old_routes_do_not_open_new_plans(seats):
    plan_id, _ = _start(seats)
    assert client.get(f"/api/plans/{plan_id}").status_code == 404
    assert plan_id not in [p["id"] for p in client.get("/api/plans").json()["items"]]
    assert client.get(f"/api/plans/{plan_id}/runs").status_code == 404


# ----- повторы и версии (M35, M36) -----

def test_m35_same_key_does_not_repeat_action(seats):
    finance = seats["FINANCE"]
    plan = finance.send("/plans", {}, 201, key="plan-" + (tag := uuid.uuid4().hex))
    assert finance.send("/plans", {}, 201, key="plan-" + tag) == plan
    path = f"/plans/{plan['id']}/processes"
    started = finance.send(path, START, 202, key=tag)
    assert finance.send(path, START, 202, key=tag) == started
    conflict = finance.send(path, {**START, "knowledge_version": 2}, 409, key=tag)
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
        {"object": "project:D", "field": "source_allowed", "value": False}]}
    codes = []

    def edit():
        reply = client.patch(f"{API}/plans/{plan_id}", json=change, headers={
            **seats["FINANCE"].headers, "Idempotency-Key": uuid.uuid4().hex})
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


# ----- миграции (M38) -----

def test_m38_old_database_keeps_its_data():
    with temporary_database():
        for name in ("schema.sql", "seed.sql"):  # база прежней версии
            sql((SQL_DIR / name).read_text(encoding="utf-8"))
        sql("INSERT INTO plans (year, name, kind) VALUES (2027, 'старый план', 'budget')")
        sql("INSERT INTO runs (plan_id, revision, algorithm_version, scenario_codes, status, "
            "snapshot, result) VALUES (1, 1, 'v1', '[]', 'ok', '{}', '{}')")
        sql("INSERT INTO facts (run_id, indicator, scenario, territory, date, value, forecast, source) "
            "VALUES (1, 'service', 'S1', 'Север', '2028-06-30', 99, 102, 'реестр')")
        tables = ("plans", "runs", "facts", "rules")
        before = [sql(f"SELECT t::text FROM {t} t ORDER BY 1") for t in tables]
        assert migrate() == ["001_schema", "002_seed", "003_agents"]
        assert migrate() == []
        assert [sql(f"SELECT t::text FROM {t} t ORDER BY 1") for t in tables] == before
        assert sql("SELECT count(*) FROM agencies") == [(6,)]
