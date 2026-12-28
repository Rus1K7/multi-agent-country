"""Редакции правил, границы мандата и видимость маршрутов в PostgreSQL."""
from datetime import date, timedelta

from app.dao import knowledge_dao
from app.dao.database import connection
from app.services import process_service
from tests.test_api_v2 import _answer, _start, pytestmark, seats, sql  # noqa: F401
from tests.test_knowledge import EDU_LINK, SEEDED, _draft, _publish, fresh  # noqa: F401

EDIT = {"code": "E05", "based_on": 1, "priority": 50, "basis": "Споры о поставках",
        "tests": ["M20"], "threshold_pct": 7}


def test_m20_decisions_use_the_approved_edition(fresh):  # noqa: F811
    finance, control, government = (fresh[k] for k in ("FINANCE", "CONTROL", "GOVERNMENT"))
    _, old = _start(fresh)
    original = finance.get(f"/processes/{old}")["runs"][0]
    assert finance.get("/rule-editions?code=E05")["rules"][0]["threshold_pct"] == 10
    today = {"effective_from": date.today().isoformat()}
    fresh["EDU"].get("/rule-editions", 403)
    control.send("/rule-editions", EDIT, 403)
    finance.send("/rule-editions", {**EDIT, "tests": ["M99"]}, 422)
    finance.send("/rule-editions", {**EDIT, "then": [{"action": "call"}]}, 422)
    finance.send("/rule-editions", {**EDIT, "code": "H01"}, 422)
    first, parallel = [finance.send("/rule-editions", EDIT, 201)["id"] for _ in range(2)]
    checked = f"/rule-editions/{first}/check"
    approved = f"/rule-editions/{first}/approve"
    finance.send(checked, {}, 403)
    government.send(approved, today, 409)
    assert control.send(checked, {}, 200)["status"] == "checked"
    control.send(f"/rule-editions/{parallel}/check", {}, 200)
    assert finance.get("/rules/E05")["version"] == 1
    control.send(approved, today, 403)
    government.send(approved, {"effective_from": "2000-05-01"}, 422)
    assert government.send(approved, today, 200)["status"] == "active"
    government.send(f"/rule-editions/{parallel}/approve", today, 409)
    for code in ("E05", "E06"):
        rule = finance.get(f"/rules/{code}")
        assert (rule["version"], rule["threshold_pct"]) == (2, 7)
    assert control.get("/rule-editions?code=E05")["items"][-1]["affected"] == ["E05", "E06"]
    _, new = _start(fresh)
    old_events, new_events = [fresh["EDU"].get(f"/processes/{p}/events")["items"] for p in (old, new)]
    assert not any(e.get("type") == "supply.request" for e in old_events)
    assert any(e.get("type") == "supply.request" for e in new_events)
    latest = finance.get(f"/processes/{new}")["runs"][0]
    assert latest["versions"]["rules"] == original["versions"]["rules"] + 1
    # Ответ в начатом процессе продолжает использовать прежнюю редакцию.
    _answer(fresh, old)
    process_service.run_pending()
    old_runs = finance.get(f"/processes/{old}")["runs"]
    assert len(old_runs) == 2 and old_runs[0] == original
    assert old_runs[-1]["versions"]["rules"] == original["versions"]["rules"]


def test_scheduled_edition_and_return(fresh):  # noqa: F811
    finance, control, government = (fresh[k] for k in ("FINANCE", "CONTROL", "GOVERNMENT"))
    first, second = [finance.send("/rule-editions", EDIT, 201)["id"] for _ in range(2)]
    reason = {"reason": "Проверьте границу"}
    assert control.send(f"/rule-editions/{first}/return", reason, 200)["status"] == "returned"
    government.send(f"/rule-editions/{first}/approve", {"effective_from": date.today().isoformat()}, 409)
    control.send(f"/rule-editions/{second}/check", {}, 200)
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    result = government.send(f"/rule-editions/{second}/approve", {"effective_from": tomorrow}, 200)
    assert result["status"] == "approved"
    assert finance.get("/rules/E05")["version"] == 1
    assert finance.get(f"/rules/E05?at={tomorrow}")["version"] == 2
    assert [row["status"] for row in control.get("/rule-editions")["items"]] == ["approved", "returned"]


def test_m34_controller_sees_only_the_conflict(seats, monkeypatch):  # noqa: F811
    original = knowledge_dao.active_rules

    def conflict(conn, *args):
        rules = original(conn, *args)
        sample = next(r for r in rules["rules"] if r["code"] == "H03")
        rules["rules"].append({**sample, "code": "H98", "then": [
            {"action": "derive", "field": "health_admission", "value": "denied"}]})
        return rules

    monkeypatch.setattr(knowledge_dao, "active_rules", conflict)
    plan, process = _start(seats)
    control = seats["CONTROL"]
    path = f"/processes/{process}"
    control.get(path, 404)
    _answer(seats, process)
    process_service.run_pending()
    summary = control.get(path)
    assert summary["status"] == "waiting" and not {"runs", "approval", "allocation"} & summary.keys()
    assert process in [row["process_id"] for row in control.get("/processes")["items"]]
    record, = control.get(path + "/events")["items"]
    assert record["reason"] == "rule_conflict" and record["rules"] == ["H03", "H98"]
    assert "payload" not in record and "inputs" not in record
    seats["GOVERNMENT"].get(path, 404)
    run = seats["FINANCE"].get(path)["runs"][0]["run_id"]
    for suffix in ("", "/control", "/export?format=json", "/sensitivity", f"/compare?other_id={run}"):
        control.get(f"/runs/{run}{suffix}", 404)
    control.get(f"/plans/{plan}/comparison", 404)


def test_graph_blocks_private_edits_and_rechecks_on_publication(fresh):  # noqa: F811
    finance = fresh["FINANCE"]
    hidden = sql("SELECT id FROM kg_edges WHERE to_id = 'kpi:PRIVATE'")[0][0]
    for pair in (({**EDU_LINK, "to": "kpi:PRIVATE"}, {**EDU_LINK, "to": "kpi:UNKNOWN"}),
                 ({"op": "close", "edge_id": hidden}, {"op": "close", "edge_id": 999999})):
        first, second = [_draft(finance, [change], status=200) for change in pair]
        assert first == second and first["id"] is None
    draft = _draft(finance, [EDU_LINK])
    finance.send(f"/knowledge/{draft['id']}/submit", {}, 200)
    sql("UPDATE kg_nodes SET actors='{}' WHERE id='kpi:EDU01'")
    fresh["GOVERNMENT"].send(f"/knowledge/{draft['id']}/publish", {}, 422)
    assert finance.get("/knowledge/versions")["latest"] == SEEDED


def test_graph_checks_period_purpose_and_territory_at_each_step(fresh):  # noqa: F811
    finance = fresh["FINANCE"]
    first = date.today() + timedelta(days=2)
    last = first + timedelta(days=10)
    change = {**EDU_LINK, "valid_from": first.isoformat(), "valid_until": last.isoformat(),
              "territory": "NORTH", "purpose": "process"}
    wrong = _draft(finance, [{**change, "valid_until": change["valid_from"]}], status=200)
    assert wrong["id"] is None
    draft = _draft(finance, [change])
    assert not draft["added"]
    version = _publish(fresh, draft["id"])["version"]
    fresh["EDU"].get("/knowledge/managed", 403)
    managed, = finance.get("/knowledge/managed")["items"]
    assert managed["territory"] == "NORTH" and managed["valid_from"] == first.isoformat()
    removal = _draft(finance, [{"op": "close", "edge_id": managed["id"]}])
    assert removal["id"] is not None

    def matches(conn, at, region="NORTH"):
        return any(e["from"] == "project:B" and e["to"] == "kpi:EDU01"
                   for e in knowledge_dao.edges(conn, version, routed=True, at=at, territory=region))

    with connection() as conn:
        assert not matches(conn, date.today())
        assert matches(conn, first)
        assert not matches(conn, first, "SOUTH")
        assert not matches(conn, last)
        _, visible, _ = knowledge_dao.around(conn, "project:B", version, "NORTH", 1, at=first)
        assert not any(e["to"] == "kpi:EDU01" for e in visible)
    sql("UPDATE kg_nodes SET valid_until=%s WHERE id='kpi:EDU01'", first)
    with connection() as conn:
        assert not matches(conn, first)


def test_project_links_are_constraints_in_the_next_snapshot(fresh):  # noqa: F811
    finance = fresh["FINANCE"]
    before = _start(fresh)[1]
    requirement = {"op": "add", "relation": "depends_on", "from": "project:D", "to": "project:C"}
    conflict = {"op": "add", "relation": "conflicts_with", "from": "project:B", "to": "project:A"}
    duplicate = {**conflict, "from": "project:A", "to": "project:B"}
    assert _draft(finance, [conflict, duplicate], status=200)["id"] is None
    version = _publish(fresh, _draft(finance, [requirement, conflict])["id"])["version"]
    after = _start(fresh, knowledge_version=version, scenario_codes=["S0", "S3"])[1]

    def run(process):
        _answer(fresh, process)
        process_service.run_pending()
        run_id = finance.get(f"/processes/{process}")["runs"][-1]["run_id"]
        return finance.get(f"/runs/{run_id}")

    first, second = run(before), run(after)
    assert first["chosen"] == ["B", "D"]
    assert "requires" not in first["snapshot"]["projects"]["D"]
    assert second["snapshot"]["projects"]["D"]["requires"] == ["C"]
    assert ["A", "B"] in second["snapshot"]["incompatible"]
    assert "D" not in second["chosen"]
    variants = {"".join(v["projects"]): v for v in second["details"]["variants"]}
    assert "dependency" in [v["code"] for v in variants["BD"]["violations"]]
    assert "incompatible" in [v["code"] for v in variants["AB"]["violations"]]
    assert set(second["details"]["effects"]) == {"S0", "S3"}
