"""Два учебных профиля и согласование условий до отбора (§§13, 15, 20, 28)."""
import uuid

import pytest
import psycopg2
from psycopg2 import sql as pg

from app.agents.process import Process
from app.dao.database import connection
from app.prepare_database import grant_runtime
from app.services import process_service
from tests.test_api_v2 import START, _answer, _start, seats, sql, pytestmark


def _last(finance, process):
    run = finance.get(f"/processes/{process}")["runs"][-1]
    return finance.get(f"/runs/{run['run_id']}")


def test_report_preserves_profile_on_revision_and_uses_selected_scenarios(seats):
    finance = seats["FINANCE"]
    options = dict(profile="report_v2", scenario_codes=["S0", "S2"])
    plan = finance.send("/plans", options, 201)
    path = f"/plans/{plan['id']}"
    finance.send(path, {"revision": 1, "changes": [
        {"object": "project:A", "field": "hours", "value": 81}]}, 200, method="PATCH")
    draft = finance.get(path)
    assert draft["profile"] == "report_v2" and set(draft["inputs"]["projects"]) == {"A", "B"}
    finance.send(path + "/processes", {**START, "revision": 2, "profile": "report_v2"}, 422)
    process = finance.send(path + "/processes", {**START, "revision": 2, **options}, 202)["process_id"]
    process_service.run_pending()
    _answer(seats, process, revision=2)
    process_service.run_pending()
    run = _last(finance, process)
    assert set(run["snapshot"]["goals"]) == {"health"}
    assert set(run["details"]["limits"]) == {"S0", "S2"}
    assert len(run["details"]["variants"]) == 4
    assert run["snapshot"]["provenance"]["profile"] == "report_v2"
    assert run["snapshot"]["provenance"]["scenarios"] == ["S0", "S2"]
    assert run["details"]["allocation"]["scenarios"] == ["S0", "S2"]
    checks = seats["CONTROL"].get(f"/runs/{run['run_id']}/control")["checks"]
    assert checks and all(row["ok"] for row in checks)


def test_weights_require_approval_and_remain_frozen(seats):
    finance, gov = seats["FINANCE"], seats["GOVERNMENT"]
    path = "/goal-weights"
    info = gov.get(path)
    base = info["items"][0]["version"] if info["items"] else 0
    criteria = {goal: dict(importance=3, consequence=4, days_left=90, horizon_days=365,
                           scale_width="100", demand=100, unmet=20) for goal in info["services"]}
    data = {"criteria": criteria, "based_on": base, "reason": "Протокол о целях"}
    seats["SCIENCE"].get(path, 403)
    finance.send(path, data, 403)
    finance.send("/plans", {"weights_version": 100000}, 422)
    criteria["health"]["unmet"] = 101
    gov.send(path, data, 422)
    criteria["health"]["unmet"] = 70
    preview = gov.send(path + "/preview", {"criteria": criteria}, 200)
    saved = gov.send(path, data, 201)
    assert saved["weights"] == preview["weights"]
    gov.send(path, data, 409)
    finance.send("/plans", {"profile": "report_v2", "weights_version": saved["version"]}, 422)
    plan = finance.send("/plans", {"weights_version": saved["version"]}, 201)
    criteria["jobs"]["importance"] = 0
    gov.send(path, {**data, "based_on": saved["version"]}, 201)
    process = finance.send(f"/plans/{plan['id']}/processes", START, 202)["process_id"]
    process_service.run_pending()
    _answer(seats, process)
    process_service.run_pending()
    run = _last(finance, process)
    assert run["snapshot"]["goal_weights"] == saved
    assert run["status"] == "review"


def test_revised_while_calculating_releases_lock_and_discards_result(seats, monkeypatch):
    plan, process = _start(seats, run=False)
    original = Process._calculate
    calls = []

    def competing_update(self):
        original(self)
        with connection() as conn, conn.cursor() as cur:
            cur.execute("SET LOCAL lock_timeout='500ms'")
            cur.execute("UPDATE processes SET reason='superseded', status='superseded' WHERE id=%s",
                        (int(process[1:]),))
            cur.execute("UPDATE deliveries SET status='cancelled' WHERE process_id=%s AND status='processing'",
                        (int(process[1:]),))
        calls.append(self.id)

    monkeypatch.setattr(Process, "_calculate", competing_update)
    process_service.run_pending()
    assert calls == [process]
    assert sql("SELECT count(*) FROM process_runs WHERE process_id=%s", int(process[1:])) == [(0,)]


def test_restricted_database_role_has_no_implicit_access(seats):
    # Роль создаётся в откатываемой транзакции только в тестовом кластере.
    role = "ng_test_" + uuid.uuid4().hex[:12]
    with connection() as conn, conn.cursor() as cur:
        try:
            cur.execute("SELECT rolcreaterole OR rolsuper FROM pg_roles WHERE rolname=current_user")
            if not cur.fetchone()[0]:
                pytest.skip("Нужно право CREATEROLE в изолированном тестовом кластере")
            cur.execute(pg.SQL("CREATE ROLE {} NOLOGIN").format(pg.Identifier(role)))
            grant_runtime(cur, role)
            cur.execute("SELECT id FROM users WHERE agency_code='SCIENCE' LIMIT 1")
            uid = cur.fetchone()[0]
            key = uuid.uuid4().hex
            cur.execute("INSERT INTO idempotency_keys (user_id, key, request_hash) VALUES (%s,%s,'test')",
                        (uid, key))
            cur.execute(pg.SQL("SET LOCAL ROLE {}").format(pg.Identifier(role)))
            cur.execute("SELECT count(*) FROM idempotency_keys")
            assert cur.fetchone() == (0,)
            cur.execute("SELECT set_config('ng.user_id', %s, true)", (str(uid),))
            cur.execute("SELECT key FROM idempotency_keys WHERE key=%s", (key,))
            assert cur.fetchone() == (key,)
            cur.execute("SELECT set_config('ng.agency','SCIENCE',true)")
            cur.execute("SELECT count(*) FROM imports")
            assert cur.fetchone() == (0,)
            with pytest.raises(psycopg2.errors.InsufficientPrivilege):
                cur.execute("INSERT INTO risks(agency_code, code, version, risk, author_id) "
                            "VALUES('FINANCE','test',1,'{}',%s)", (uid,))
        finally:
            conn.rollback()


def test_rebuild_uses_the_original_format_for_plans_before_provenance():
    process = Process("p10", 10, 1)
    process.start()
    stored = process.runs[-1]["snapshot"]
    assert process.rebuild() == stored
    stored["provenance"]["profile"] = "tampered"
    assert process.rebuild() != stored
    del stored["provenance"]
    assert process.rebuild() == stored
