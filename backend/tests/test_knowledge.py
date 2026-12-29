"""База знаний: видимость, версии, проверка изменений, основания (M01, M23, M31–M33)."""
import json
import threading
import uuid
from datetime import date, timedelta
from pathlib import Path

import pytest

from app.agents.graph_check import check
from app.agents.knowledge import Knowledge
from app.agents.process import load
from app.dao import health, knowledge_dao
from app.dao.database import connection
from app.dao.migrations import migrate
from app.services import process_service
from tests.conftest import temporary_database
from tests.test_api_v2 import API, START, _answer, _chosen, client, seats, sql  # noqa: F401

RELATIONS = [
    {"relation": "depends_on", "from_kind": "project", "to_kind": "project", "acyclic": True},
    {"relation": "informs", "from_kind": "project", "to_kind": "project", "acyclic": False},
    {"relation": "changes", "from_kind": "project", "to_kind": "kpi", "acyclic": False},
    {"relation": "owned_by", "from_kind": "kpi", "to_kind": "agency", "acyclic": False},
    {"relation": "proposed_by", "from_kind": "project", "to_kind": "agency", "acyclic": False}]
KINDS = {**{f"project:{c}": "project" for c in "ABC"}, "kpi:K": "kpi", "agency:X": "agency"}
EDGES = [{"id": i, "relation": "proposed_by", "from": f"project:{c}", "to": "agency:X", "actors": []}
         for i, c in enumerate("ABC", 1)] + [
    {"id": 9, "relation": "owned_by", "from": "kpi:K", "to": "agency:X", "actors": []}]


def _add(relation, start, end):
    return {"op": "add", "relation": relation, "from": start, "to": end, "actors": ["ROUTER"]}


# ----- проверка изменений, без базы -----

def test_m33_dependency_cycle_is_shown_with_its_path():
    changes = [_add("depends_on", "project:A", "project:B"), _add("depends_on", "project:B", "project:C"),
               _add("depends_on", "project:C", "project:A")]
    error, = check(EDGES, changes, KINDS, RELATIONS)
    assert error["path"] == ["project:A", "project:B", "project:C", "project:A"]
    assert "A → B → C → A" in error["message"]
    assert check(EDGES, changes[:2], KINDS, RELATIONS) == []


def test_m33_mutual_information_is_allowed():
    changes = [_add("informs", "project:A", "project:B"), _add("informs", "project:B", "project:A")]
    assert check(EDGES, changes, KINDS, RELATIONS) == []


@pytest.mark.parametrize("change, part", [
    (_add("depends_on", "project:A", "project:A"), "сам с собой"),
    (_add("changes", "kpi:K", "project:A"), "не соединяет"),
    (_add("changes", "project:Z", "kpi:K"), "нет в базе"),
    (_add("proposed_by", "project:A", "agency:X"), "уже есть"),
    ({"op": "close", "edge_id": 77}, "действующей связи нет"),
    ({"op": "close", "edge_id": 9}, "K останется без ответственного")])
def test_wrong_changes_are_explained(change, part):
    edges = EDGES + [{"id": 10, "relation": "changes", "from": "project:A", "to": "kpi:K", "actors": []}]
    assert any(part in e["message"] for e in check(edges, [change], KINDS, RELATIONS))


# ----- API и база -----

needs_db = pytest.mark.skipif(not health(), reason="PostgreSQL недоступна (docker compose up -d db)")


@pytest.fixture
def fresh(seats):  # noqa: F811
    """Своя база: версии графа общие для всех, тесты не должны мешать друг другу."""
    from app.services import auth_service
    from tests.test_api_v2 import Seat
    with temporary_database():
        migrate()
        password = uuid.uuid4().hex
        auth_service.ensure_demo_users(password)
        yield {agency: Seat(login, password) for login, _, agency, role in auth_service.DEMO_USERS
               if role == "officer" or agency == "GOVERNMENT"}


def _publish(seats, draft_id, status=200):  # noqa: F811
    """Минфин передаёт черновик, Правительство публикует."""
    seats["FINANCE"].send(f"/knowledge/{draft_id}/submit", {}, 200)
    return seats["GOVERNMENT"].send(f"/knowledge/{draft_id}/publish", {}, status)


def _draft(seat, changes, based_on=None, status=201):
    based_on = based_on or seat.get("/knowledge/versions")["latest"]
    return seat.send("/knowledge/versions", {
        "based_on": based_on, "basis": "Учебный опыт", "changes": changes}, status)


SEEDED = 5  # версия графа после всех миграций
EDU_LINK = {"op": "add", "relation": "changes", "from": "project:B", "to": "kpi:EDU01"}


@needs_db
def test_m31_sql_lab_matches_knowledge_reader_and_rolls_back():
    source = Path(__file__).resolve().parents[2] / "docs" / "architecture" / "graph_lab.sql"
    script, rollback, tail = source.read_text(encoding="utf-8").rpartition("ROLLBACK;")
    assert rollback and not tail.strip()
    with connection() as conn, conn.cursor() as cur:
        # Все операторы и встроенные проверки SQL из исходного опыта выполняются без правки.
        cur.execute(script)
        cur.execute("SELECT actor, ver, addresses FROM pg_temp.recipients ORDER BY actor, ver")
        paths = cur.fetchall()
        cur.execute(rollback)
        cur.execute("SELECT to_regclass('pg_temp.recipients')")
        assert cur.fetchone() == (None,)
    graph = Knowledge(load("expanded_v2")["edges"])
    assert paths == [(actor, version, sorted(p[-1] for p in graph.affected("OUTAGE", version, actor)))
                     for actor in ("LIMITED", "ROUTER") for version in (1, 2)]


@needs_db
def test_seeded_graph_routes_like_the_profile():
    with connection() as conn:
        stored = Knowledge(knowledge_dao.edges(conn, SEEDED, routed=True))
    profile = Knowledge([e for e in load("expanded_v2")["edges"] if e["since"] == 1])
    v = SEEDED
    assert stored.affected("OUTAGE", v) == profile.affected("OUTAGE", v)
    assert sorted(stored.resources(v)) == sorted(profile.resources(v))
    assert stored.shared_groups(v) == profile.shared_groups(v)
    assert stored.supplies(v) == profile.supplies(v) != []
    assert stored.deliveries(v) == profile.deliveries(v) == [("B", "SCIENCE01", "SCIENCE")]
    for project in "ABCD":
        assert stored.sources(project, v) == profile.sources(project, v) != []


@needs_db
def test_m01_goal_leads_to_owner_and_project(seats):  # noqa: F811
    seat = seats["HEALTH"]
    view = seat.get("/knowledge?root=goal:HEALTH&depth=3")
    nodes = {n["id"]: n for n in view["nodes"]}
    assert {"program:OBSERVE", "project:B", "kpi:HEALTH01"} <= set(nodes)
    kpi = seat.get("/knowledge?root=kpi:HEALTH01")
    linked = {(e["relation"], e["to"]) for e in kpi["edges"] if e["from"] == "kpi:HEALTH01"}
    assert {("owned_by", "agency:HEALTH"), ("measured_in", "territory:NG")} <= linked
    attrs = next(n for n in kpi["nodes"] if n["id"] == "kpi:HEALTH01")["attrs"]
    assert (attrs["unit"], attrs["minimum"], attrs["deadline"]) == ("чел.", 9000, "2027-12-31")
    with connection() as conn:  # у каждого показателя графа есть ответственный
        edges = knowledge_dao.edges(conn, 1)
    kpis = {e["to"] for e in edges if e["relation"] == "changes"}
    assert kpis <= {e["from"] for e in edges if e["relation"] == "owned_by"}


@needs_db
def test_closed_part_of_graph_is_not_mentioned(seats):  # noqa: F811
    for agency, seat in seats.items():
        seen = json.dumps([seat.get("/knowledge/nodes"), seat.get("/knowledge?root=project:B&depth=3")])
        assert "PRIVATE" not in seen, agency
        seat.get("/knowledge?root=kpi:PRIVATE", 404)
    hidden, missing = (seats["EDU"].get(f"/knowledge?root={r}", 404) for r in ("risk:OUTAGE", "risk:NO"))
    assert hidden["message"] == missing["message"]
    around_c = {n["id"] for n in seats["HEALTH"].get("/knowledge?root=project:C&depth=2")["nodes"]}
    assert "group:GRP-7" not in around_c and "resource:WORKSHOP" not in around_c
    assert "group:GRP-7" in {n["id"] for n in seats["LABOUR"].get("/knowledge?root=project:C")["nodes"]}


@needs_db
def test_hidden_edge_does_not_open_a_way_around(fresh):
    # Узел открыт, но связь к нему закрыта: из проекта его не видно.
    sql("UPDATE kg_edges SET actors = '{}' WHERE from_id = 'project:B' AND to_id = 'kpi:SCIENCE01'")
    view = fresh["HEALTH"].get("/knowledge?root=project:B&depth=1")
    assert "kpi:SCIENCE01" not in {n["id"] for n in view["nodes"]}


@needs_db
def test_depth_limit_reports_incomplete_view(seats):  # noqa: F811
    assert seats["HEALTH"].get("/knowledge?root=goal:HEALTH&depth=1")["complete"] is False
    seats["HEALTH"].get("/knowledge?root=goal:HEALTH&depth=9", 422)


@needs_db
def test_m31_m32_new_link_changes_who_is_asked(fresh):
    finance = fresh["FINANCE"]
    plan = finance.send("/plans", {}, 201)["id"]
    old = finance.send(f"/plans/{plan}/processes", START, 202)["process_id"]
    process_service.run_pending()

    draft = _draft(finance, [EDU_LINK])
    assert [(a["agency"], "EDU01" in a["question"]) for a in draft["added"]] == [("Минобр", True)]
    assert draft["removed"] == [] and finance.get("/knowledge/versions")["latest"] == SEEDED
    published = _publish(fresh, draft["id"])
    assert published == {"version": SEEDED + 1, "changed": True}

    def asked(process_id):
        return {r for r, in sql("SELECT recipient FROM process_events WHERE process_id = %s "
                                "AND event->>'type' = 'risk.detected'", int(process_id[1:]))}
    second = finance.send("/plans", {}, 201)["id"]
    new = finance.send(f"/plans/{second}/processes", {**START, "knowledge_version": SEEDED + 1}, 202)["process_id"]
    process_service.run_pending()
    assert (asked(old), asked(new)) == ({"HEALTH"}, {"HEALTH", "EDU"})
    # Начатое согласование закончится на своей версии графа.
    _answer(fresh, old)
    process_service.run_pending()
    assert _chosen(fresh, old)[-1][0] == ["B", "D"]
    assert finance.get(f"/processes/{old}")["knowledge_version"] == SEEDED
    # Прежняя версия читается как раньше.
    for version, seen in ((SEEDED, False), (SEEDED + 1, True)):
        view = finance.get(f"/knowledge?root=project:B&version={version}")
        assert ("kpi:EDU01" in {n["id"] for n in view["nodes"]}) == seen


@needs_db
def test_m31_limited_role_sees_one_recipient(fresh):
    finance = fresh["FINANCE"]
    _publish(fresh, _draft(finance, [EDU_LINK])["id"])
    with connection() as conn:
        graph = Knowledge(knowledge_dao.edges(conn, SEEDED + 1))
    found = {actor: sorted({p[-1] for p in graph.affected("OUTAGE", SEEDED + 1, actor)})
             for actor in ("ROUTER", "LIMITED")}
    assert found == {"ROUTER": ["agency:EDU", "agency:HEALTH"], "LIMITED": ["agency:HEALTH"]}


@needs_db
def test_m33_cycle_is_not_published(fresh):
    finance = fresh["FINANCE"]
    refusal = _draft(finance, [
        {"op": "add", "relation": "depends_on", "from": "project:A", "to": "project:B"},
        {"op": "add", "relation": "depends_on", "from": "project:B", "to": "project:A"}], status=200)
    assert refusal["id"] is None and refusal["errors"][0]["path"] == ["project:A", "project:B", "project:A"]
    assert finance.get("/knowledge/versions")["latest"] == SEEDED


@needs_db
def test_closing_the_risk_link_removes_the_question(fresh):
    finance = fresh["FINANCE"]
    edge = next(e for e in finance.get("/knowledge?root=risk:OUTAGE")["edges"] if e["relation"] == "affects")
    draft = _draft(finance, [{"op": "close", "edge_id": edge["id"]}])
    assert [a["agency"] for a in draft["removed"]] == ["Минздрав"]


@needs_db
def test_graph_version_conflict(fresh):
    finance = fresh["FINANCE"]
    first, second = (_draft(finance, [{**EDU_LINK, "to": kpi}]) for kpi in ("kpi:EDU01", "kpi:LABOUR01"))
    codes = []
    for draft in (first, second):
        finance.send(f"/knowledge/{draft['id']}/submit", {}, 200)

    def publish(draft):
        codes.append(client.post(f"{API}/knowledge/{draft['id']}/publish", headers={
            **fresh["GOVERNMENT"].headers, "Idempotency-Key": uuid.uuid4().hex}).status_code)
    threads = [threading.Thread(target=publish, args=(d,)) for d in (first, second)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(codes) == [200, 409] and finance.get("/knowledge/versions")["latest"] == SEEDED + 1
    _draft(finance, [EDU_LINK], based_on=SEEDED, status=409)


@needs_db
def test_author_and_approver_are_different_people(fresh):
    finance, government = fresh["FINANCE"], fresh["GOVERNMENT"]
    draft = _draft(finance, [EDU_LINK])["id"]
    # До передачи Правительство о черновике не знает, а Минфин сам не публикует.
    assert government.get("/knowledge/drafts") == {"items": []}
    government.send(f"/knowledge/{draft}/publish", {}, 404)
    finance.send(f"/knowledge/{draft}/submit", {}, 200)
    assert finance.send(f"/knowledge/{draft}/publish", {}, 403)["code"] == "forbidden"
    assert finance.send(f"/knowledge/{draft}/return", {"reason": "сам"}, 403)["code"] == "forbidden"
    government.send(f"/knowledge/{draft}/submit", {}, 403)
    shown, = government.get("/knowledge/drafts")["items"]
    assert (shown["status"], shown["changes"]) == ("waiting", ["Добавить: B меняет показатель EDU01"])
    assert [(x["agency"], "EDU01" in x["question"]) for x in shown["added"]] == [("Минобр", True)]
    # Возврат требует причины и закрывает черновик.
    government.send(f"/knowledge/{draft}/return", {"reason": "  "}, 422)
    government.send(f"/knowledge/{draft}/return", {"reason": "Нет расчёта влияния"}, 200)
    assert government.send(f"/knowledge/{draft}/publish", {}, 409)["code"] == "already_decided"
    shown, = finance.get("/knowledge/drafts")["items"]
    assert (shown["status"], shown["returned_reason"]) == ("returned", "Нет расчёта влияния")
    assert finance.get("/knowledge/versions")["latest"] == SEEDED
    # Новый черновик опубликован, а поданный вместе с ним устарел.
    first, late = (_draft(finance, [{**EDU_LINK, "to": kpi}])["id"] for kpi in ("kpi:EDU01", "kpi:LABOUR01"))
    finance.send(f"/knowledge/{late}/submit", {}, 200)
    assert _publish(fresh, first) == {"version": SEEDED + 1, "changed": True}
    assert _publish(fresh, first) == {"version": SEEDED + 1, "changed": False}
    assert government.send(f"/knowledge/{first}/return", {"reason": "поздно"}, 409)["code"] == "already_decided"
    assert [x["status"] for x in government.get("/knowledge/drafts")["items"]] == ["outdated", "published", "returned"]
    assert government.send(f"/knowledge/{late}/publish", {}, 409)["code"] == "revision_conflict"
    fresh["HEALTH"].get("/knowledge/drafts", 403)


@needs_db
def test_only_finance_changes_knowledge(seats):  # noqa: F811
    for path, body in (("/knowledge/versions", {"based_on": SEEDED, "basis": "опыт", "changes": [EDU_LINK]}),
                       ("/knowledge/1/publish", {}), ("/norms/NG-SRC-01", _edition())):
        assert seats["EDU"].send(path, body, 403)["code"] == "forbidden"


@needs_db
def test_unknown_graph_version_cannot_be_used(seats):  # noqa: F811
    plan = seats["FINANCE"].send("/plans", {}, 201)["id"]
    refusal = seats["FINANCE"].send(f"/plans/{plan}/processes", {**START, "knowledge_version": 99}, 422)
    assert refusal["field"] == "knowledge_version"


@needs_db
def test_decision_shows_the_path_that_led_to_the_question(seats):  # noqa: F811
    plan = seats["FINANCE"].send("/plans", {}, 201)["id"]
    process_id = seats["FINANCE"].send(f"/plans/{plan}/processes", START, 202)["process_id"]
    process_service.run_pending()
    _answer(seats, process_id)
    process_service.run_pending()
    evidence = seats["FINANCE"].get(f"/processes/{process_id}")["runs"][-1]["evidence"]
    paths = {(e["kind"], e["subject"]): e["paths"] for e in evidence}
    assert paths[("admission", "B")] == [["risk:OUTAGE", "project:B", "kpi:HEALTH01", "agency:HEALTH"]]
    assert paths[("source", "D")] == [["project:D", "source:S-EDU", "agency:TREASURY"]]
    assert paths[("joint_choice", "C+D")] == [["project:C", "group:GRP-7", "project:D"]]


@needs_db
def test_migration_does_not_rewrite_the_first_version(seats):  # noqa: F811
    def seen(version):
        view = seats["FINANCE"].get(f"/knowledge?root=project:B&version={version}")
        return {e["relation"] for e in view["edges"] if e["to"] == "kpi:SCIENCE01" and e["from"] == "project:B"}
    assert (seen(1), seen(SEEDED)) == ({"changes"}, {"delivers"})


# ----- основания правил (M23) -----

def _edition(**change):
    return {"version": 1, "body": "Новая редакция", "clause": "Пункт 2", "refs": [],
            "effective_from": (date.today() + timedelta(days=30)).isoformat(), **change}


@needs_db
def test_every_rule_has_a_basis_card(seats):  # noqa: F811
    for rule in load("rules")["rules"]:
        card = seats["TREASURY"].get(f"/rules/{rule['code']}")
        assert card["norm"]["current"]["code"] == rule["basis_code"], rule["code"]
    card = seats["FINANCE"].get("/rules/K01")
    assert card["norm"]["current"]["refs"][0]["title"] == "БК РФ, статья 38"
    assert card["conditions"] == [{"op": "not_in", "left": "purpose", "right": "allowed_purposes"}]


@needs_db
def test_m23_future_edition_does_not_replace_the_reason(fresh):
    finance = fresh["FINANCE"]
    saved = finance.send("/norms/NG-SRC-01", _edition(), 201)
    today = finance.get("/rules/K01")["norm"]
    assert (today["current"]["version"], [n["version"] for n in today["upcoming"]]) == (1, [2])
    later = finance.get(f"/rules/K01?at={saved['effective_from']}")["norm"]
    assert (later["current"]["version"], later["upcoming"]) == (2, [])
    finance.send("/norms/NG-SRC-01", _edition(), 409)
    earlier = _edition(version=2, effective_from=(date.today() + timedelta(days=5)).isoformat())
    assert finance.send("/norms/NG-SRC-01", earlier, 422)["field"] == "effective_from"


@needs_db
@pytest.mark.parametrize("change", [
    {"effective_from": date.today().isoformat()}, {"effective_from": "завтра"},
    {"refs": [{"title": "x", "url": "javascript:alert(1)"}]}, {"body": ""}])
def test_wrong_edition_is_refused(seats, change):  # noqa: F811
    seats["FINANCE"].send("/norms/NG-CAP-01", _edition(**change), 422)
