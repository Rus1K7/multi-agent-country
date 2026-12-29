"""Утверждение через API и PostgreSQL: M26, роли, возврат, неизменность истории."""
import uuid
from concurrent.futures import ThreadPoolExecutor

import psycopg2
import pytest

from tests.test_api_v2 import (API, START, _answer, _start_plan, client, pytestmark, seats,  # noqa: F401
                               sql)

ORDER = ("CONTROL", "GOVERNMENT", "PARLIAMENT", "HEAD", "TREASURY")
STATUSES = ("review", "government_approved", "limits_approved", "signed", "execution")
YES = {"verdict": "approved"}


def _plan(seats, changes=None):
    finance = seats["FINANCE"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    if changes:
        finance.send(f"/plans/{plan_id}", {"revision": 1, "changes": changes}, 200, "PATCH")
    process_id = _start_plan(seats, plan_id, 2 if changes else 1)
    return plan_id, process_id, _run(seats, process_id)


def _run(seats, process_id):
    return seats["FINANCE"].get(f"/processes/{process_id}")["runs"][-1]["run_id"]


def _pass(seats, run_id, *names):
    for name in names:
        reply = seats[name].send(f"/runs/{run_id}/decisions", YES, 201)
    return reply


def _no(seats, name, run_id, status, body=YES):
    return seats[name].send(f"/runs/{run_id}/decisions", body, status)["code"]


def test_m26_whole_way_from_return_to_execution(seats):
    plan_id, process_id, run_id = _plan(seats)
    # До подписи финансирование закрыто, и ни одну ступень не пропустить.
    assert [_no(seats, name, run_id, 409) for name in ORDER[1:]] == ["not_ready"] * 4
    _pass(seats, run_id, "CONTROL")
    assert _no(seats, "TREASURY", run_id, 409) == "not_ready"
    # Возврат без причины не принимается.
    assert _no(seats, "GOVERNMENT", run_id, 422, {"verdict": "returned", "reason": " "}) == "reason_required"
    reply = seats["GOVERNMENT"].send(f"/runs/{run_id}/decisions", {
        "verdict": "returned", "reason": "Уточните срок поставки"}, 201)
    assert reply["status"] == "returned"
    view = seats["FINANCE"].get(f"/processes/{process_id}")
    assert (view["status"], view["reason"]) == ("returned", "Уточните срок поставки")
    assert view["approval"]["next"] is None
    assert _no(seats, "PARLIAMENT", run_id, 409) == "revision_conflict"
    # По возвращённой версии заново не начать: нужна исправленная.
    finance = seats["FINANCE"]
    assert finance.send(f"/plans/{plan_id}/processes", START, 409)["code"] == "process_exists"
    finance.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "project:A", "field": "savings", "value": "61"}]}, 200, "PATCH")
    view = finance.get(f"/processes/{process_id}")
    assert (view["revision"], view["plan_revision"]) == (1, 2)
    fixed = _start_plan(seats, plan_id, 2)
    run_id = _run(seats, fixed)
    seen = []
    for name in ORDER:
        seen.append(_pass(seats, run_id, name)["status"])
    assert tuple(seen) == STATUSES
    item, = finance.get(f"/plans/{plan_id}/allocations")["items"]
    assert item["active"] and item["revision"] == 2 and item["opened_by"] == "Сотрудник Казначейства"
    assert item["signed_by"] == "Руководитель Минфина" and item["content"]["selected"] == ["B", "D"]
    assert item["content"]["allocation"]["totals"]["S0"] == "10000"
    history = finance.get(f"/processes/{fixed}")["approval"]["decisions"]
    assert [row["step"] for row in history] == ["control", "government", "parliament", "signature", "financing"]
    assert len(history[0]["checks"]) == 18 and all(row["ok"] for row in history[0]["checks"])


def test_new_signed_plan_replaces_the_previous_one(seats):
    plan_id, first, run_id = _plan(seats)
    _pass(seats, run_id, *ORDER)
    finance = seats["FINANCE"]
    finance.send(f"/plans/{plan_id}", {"revision": 1, "reason": "Пересмотрена экономия", "changes": [
        {"object": "project:D", "field": "savings", "value": "1"}]}, 200, "PATCH")
    # Подписанная роспись действует, пока не подписана следующая.
    assert finance.get(f"/processes/{first}")["status"] == "execution"
    second = _start_plan(seats, plan_id, 2)
    _pass(seats, _run(seats, second), *ORDER[:4])
    new, old = finance.get(f"/plans/{plan_id}/allocations")["items"]
    assert (new["active"], old["active"]) == (True, False) and old["replaced_at"] and new["opened_at"] is None
    assert old["content"]["selected"] == ["B", "D"] != new["content"]["selected"]
    assert finance.get(f"/processes/{first}")["status"] == "superseded"


def test_others_cannot_decide(seats):
    _, _, run_id = _plan(seats)
    for name in ("FINANCE", "HEALTH", "FUND", "BANK"):
        assert _no(seats, name, run_id, 403) == "forbidden"


def test_one_person_prepares_and_another_signs(seats):
    head, (plan_id, process_id, run_id) = seats["HEAD"], _plan(seats)
    head.send("/plans", {}, 403)
    head.send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "project:A", "field": "savings", "value": "61"}]}, 403, "PATCH")
    head.send(f"/plans/{plan_id}/processes", START, 403)
    head.send("/knowledge/versions", {"based_on": 5, "basis": "опыт", "changes": [
        {"op": "close", "edge_id": 1}]}, 403)
    assert head.get("/me")["actions"] == ["approve"]
    _pass(seats, run_id, "CONTROL", "GOVERNMENT", "PARLIAMENT")
    assert _no(seats, "FINANCE", run_id, 403) == "forbidden"
    assert _pass(seats, run_id, "HEAD")["status"] == "signed"
    assert _no(seats, "TREASURY", run_id, 403, {"verdict": "returned", "reason": "Не согласны"}) == "forbidden"


def test_corrected_answer_needs_a_new_check(seats):
    _, process_id, run_id = _plan(seats)
    _pass(seats, run_id, "CONTROL")
    task = seats["SCIENCE"].get(f"/processes/{process_id}")["answered"][0]
    body = {"revision": 1, "reply_to": task["request_id"], "fact": {
        "evidence_code": "RES-8", "guaranteed": 9100, "unit": "patient", "territory": "NG",
        "valid_until": "2027-12-31T23:59:59Z"}}
    seats["SCIENCE"].send(f"/processes/{process_id}/responses", body, 202)
    # Сведения уже новые, а расчёта по ним ещё нет.
    assert _no(seats, "GOVERNMENT", run_id, 409) == "stale_run"
    from app.services import process_service
    process_service.run_pending()
    latest = _run(seats, process_id)
    assert latest != run_id and _no(seats, "GOVERNMENT", latest, 409) == "not_ready"
    _pass(seats, latest, "CONTROL", "GOVERNMENT")
    late = seats["SCIENCE"].send(f"/processes/{process_id}/responses", body, 409)
    assert late["code"] == "on_approval"
    assert "answered" not in seats["SCIENCE"].get(f"/processes/{process_id}")


def test_new_version_stops_an_unsigned_approval(seats):
    plan_id, process_id, run_id = _plan(seats)
    _pass(seats, run_id, "CONTROL", "GOVERNMENT", "PARLIAMENT")
    seats["FINANCE"].send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": "project:A", "field": "savings", "value": "61"}]}, 200, "PATCH")
    assert _no(seats, "HEAD", run_id, 409) == "revision_conflict"
    assert seats["GOVERNMENT"].get(f"/processes/{process_id}")["status"] == "superseded"  # история видна


def test_control_refuses_a_manual_limit(seats):
    _, _, run_id = _plan(seats, [{"object": "scenario:S3", "field": "limit", "value": "109.2"}])
    checks = seats["CONTROL"].get(f"/runs/{run_id}/control")["checks"]
    assert [row["code"] for row in checks if not row["ok"]] == ["cash", "sources", "balance"]
    reply = seats["CONTROL"].send(f"/runs/{run_id}/decisions", YES, 409)
    assert reply["code"] == "control_failed" and "вручную" in reply["message"]
    seats["CONTROL"].send(f"/runs/{run_id}/decisions", {
        "verdict": "returned", "reason": "Лимит задан вручную"}, 201)


def test_each_seat_sees_its_part(seats):
    finance = seats["FINANCE"]
    plan_id = finance.send("/plans", {}, 201)["id"]
    waiting = finance.send(f"/plans/{plan_id}/processes", START, 202)["process_id"]
    from app.services import process_service
    process_service.run_pending()
    for name in ("CONTROL", "GOVERNMENT", "PARLIAMENT"):  # до готовности согласование не их дело
        seats[name].get(f"/processes/{waiting}", 404)
    _answer(seats, waiting, revision=1)
    process_service.run_pending()
    run_id = _run(seats, waiting)
    view = seats["GOVERNMENT"].get(f"/processes/{waiting}")
    assert len(view["runs"]) == 1 and view["allocation"]["totals"]["S3"] == "9961"
    assert view["tasks"] == [] and view["conclusions"] == {}
    assert seats["GOVERNMENT"].get(f"/processes/{waiting}/events")["items"] == []
    assert seats["CONTROL"].get(f"/runs/{run_id}")["snapshot"]["budget"]
    for name in ("GOVERNMENT", "PARLIAMENT", "TREASURY"):
        seats[name].get(f"/runs/{run_id}", 403)
        seats[name].get(f"/runs/{run_id}/control", 403)
    assert "allocation" not in seats["TREASURY"].get(f"/processes/{waiting}")
    assert "approval" not in seats["HEALTH"].get(f"/processes/{waiting}")
    seats["HEALTH"].get(f"/plans/{plan_id}/allocations", 403)
    _pass(seats, run_id, *ORDER[:4])
    assert seats["TREASURY"].get(f"/processes/{waiting}")["allocation"]
    assert "checks" not in seats["GOVERNMENT"].get(f"/processes/{waiting}")["approval"]["decisions"][0]


def test_decision_is_taken_once(seats):
    _, _, run_id = _plan(seats)
    path, key = f"/runs/{run_id}/decisions", uuid.uuid4().hex
    first = seats["CONTROL"].send(path, YES, 201, key=key)
    assert seats["CONTROL"].send(path, YES, 201, key=key) == first
    assert _no(seats, "CONTROL", run_id, 409) == "already_decided"

    def click(_):
        headers = {**seats["GOVERNMENT"].headers, "Idempotency-Key": uuid.uuid4().hex}
        return client.post(API + path, json=YES, headers=headers).status_code
    with ThreadPoolExecutor(4) as pool:
        assert sorted(pool.map(click, range(4))) == [201, 409, 409, 409]
    assert sql("SELECT count(*) FROM decisions WHERE run_id = %s", run_id) == [(2,)]


def test_approved_history_is_locked_in_the_database(seats):
    _, _, run_id = _plan(seats)
    _pass(seats, run_id, *ORDER)
    for query in (
            "UPDATE decisions SET reason = 'иначе' WHERE run_id = %s",
            "DELETE FROM decisions WHERE run_id = %s",
            "UPDATE allocations SET content = '{}' WHERE run_id = %s",
            "UPDATE allocations SET signed_at = now() + interval '1 day' WHERE run_id = %s",
            "UPDATE allocations SET opened_at = NULL WHERE run_id = %s",
            "DELETE FROM allocations WHERE run_id = %s",
            "UPDATE process_runs SET run = '{}' WHERE id = %s"):
        with pytest.raises(psycopg2.errors.RaiseException):
            sql(query, run_id)


def test_unknown_run_and_wrong_body(seats):
    seats["CONTROL"].send("/runs/999999/decisions", YES, 404)
    _, _, run_id = _plan(seats)
    for body in ({"verdict": "maybe"}, {}, {**YES, "step": "signature"}):
        seats["CONTROL"].send(f"/runs/{run_id}/decisions", body, 422)
