"""M41, §27. Поставка в мастерскую проекта В (C) из Севера на Юг."""
from copy import deepcopy
from datetime import datetime, timezone

import pytest
from psycopg2.extras import Json

from app.agents.knowledge import Knowledge
from app.agents.process import Process, ProcessError, load
from app.agents.transport import profile
from app.dao import health, knowledge_dao, processes_dao
from app.dao.database import connection


def _clock():
    return datetime(2027, 1, 3, 10, tzinfo=timezone.utc)


def _started(**kwargs):
    process = Process("p41", 41, 1, clock=_clock, **profile(**kwargs))
    process.start()
    return process


def _reply(process, total, *, unit="trip", agency="NORTH"):
    request = next(e for e in process.events if e["type"] == "capacity.request")
    return process.respond(agency, {
        "revision": process.revision, "reply_to": request["event_id"],
        "fact": {"unit": unit, "confirmed_total": total, "territory": "NG",
                 "valid_until": "2027-04-01T00:00:00Z", "evidence_code": f"TR-{total}"}})


def _readiness(process):
    return process.states["FINANCE"]["projects"]["C"]["readiness"]["value"]


def test_m41_confirmed_shortfall_then_extra_trips_and_recalculation():
    process = _started()
    first = deepcopy(process.runs[0])
    assert first["chosen"] == ["A"] and _readiness(process) == "denied"
    assert not any(v["feasible"] for v in first["details"]["variants"] if "C" in v["projects"])
    request, = [e for e in process.view("NORTH")["events"] if e["type"] == "capacity.request"]
    assert (request["sender"], request["recipient"]) == ("TRANSPORT", "NORTH")
    assert request["payload"] == {"resource_code": "TRIPS", "unit": "trip", "shortage": 2,
                                  "project_code": "C", "needed_by": "2027-04-01", "territory": "NG"}
    assert process.view("NORTH")["tasks"] == [request["event_id"]]
    with pytest.raises(ProcessError, match="Такого запроса"):
        _reply(process, 10, agency="SOUTH")
    with pytest.raises(ProcessError, match="Проверьте поля"):
        _reply(process, 10, unit="patient")
    assert len(process.runs) == 1
    _reply(process, 10)
    assert process.view("NORTH")["tasks"] == []
    assert _readiness(process) == "allowed"
    assert process.states["TRANSPORT"]["projects"]["C"]["shortage"]["value"] == 0
    assert [r["chosen"] for r in process.runs] == [["A"], ["B", "C"]]
    decision = next(e for e in process.runs[-1]["evidence"]
                    if e["kind"] == "readiness" and e["subject"] == "C")
    by_id = {e["event_id"]: e for e in process.events}
    assert [by_id[i]["type"] for i in decision["chain"]] == [
        "resource.check", "capacity.request", "evidence.recorded", "capacity.response",
        "readiness.decision", "readiness.decision"]
    answer = by_id[decision["chain"][3]]
    assert answer["reply_to"] == request["event_id"]
    assert "TR-10" not in str(process.view("FINANCE"))
    assert not {"required", "confirmed"} & by_id[decision["chain"][-1]]["payload"].keys()
    process.receive(answer)
    assert len(process.runs) == 2 and process.runs[0] == first
    _reply(process, 9)
    assert _readiness(process) == "denied" and process.runs[2]["chosen"] == ["A"]
    assert process.runs[1]["chosen"] == ["B", "C"]


@pytest.mark.parametrize("trips, exchange", [(None, True), (8, False), (10, False)])
def test_m41_no_authorized_confirmation_does_not_grant_or_deny(trips, exchange):
    process = _started(trips=trips, exchange=exchange)
    assert _readiness(process) == "unknown"
    assert process.status == "waiting" and not process.runs[0]["approval_allowed"]
    assert {"kind": "readiness", "subject": "C"} in process.runs[0]["waiting_for"]
    assert not process.view("NORTH")["tasks"]
    assert any("нужно разрешённое подтверждение" in e.get("explanation", "").lower()
               for e in process.view("EDU")["journal"])
    if not exchange:
        assert not any(e["sender"] == "TRANSPORT" for e in process.events)
        assert any(e.get("code") == "no_grant" for e in process.view("TRANSPORT")["journal"])
        assert not any(e.get("code") == "no_grant" for e in process.view("EDU")["journal"])


@pytest.mark.parametrize("material,expected", [(8, "denied"), (None, "unknown"), (10, "allowed")])
def test_m41_transport_cannot_cancel_another_resource_constraint(material, expected):
    config = profile(10)
    setup = config["setup"]
    workshop = next(f for f in setup["facts"] if f["name"] == "workshop")
    workshop["values"]["confirmed"] = material
    process = Process("p41", 41, 1, clock=_clock, **config)
    process.start()
    assert _readiness(process) == expected
    assert ("C" in process.runs[-1]["chosen"]) == (expected == "allowed")
    assert not process.view("NORTH")["tasks"]


def test_m41_profile_does_not_change_default_agencies_or_permissions():
    request = next(e for e in _started().events if e["type"] == "capacity.request")
    plain = Process("p41", 41, 1, clock=_clock)
    plain.start()
    assert "TRANSPORT" not in plain.setup["agencies"]
    plain.receive(request)
    assert plain.journal[-1]["code"] == "no_grant"
    assert plain.view("NORTH")["tasks"] == []


@pytest.mark.skipif(not health(), reason="PostgreSQL недоступна")
def test_m41_postgres_routing_and_saved_history():
    # Обновляем граф только в откатываемой транзакции тестовой базы.
    with connection() as conn, conn.cursor() as cur:
        cur.execute("INSERT INTO agencies VALUES ('TRANSPORT', 'Минтранс') ON CONFLICT DO NOTHING")
        previous = knowledge_dao.latest(conn)
        version = previous + 1
        cur.execute("INSERT INTO kg_versions(number, based_on, basis) VALUES (%s, %s, 'M41')",
                    (version, previous))
        for node in ("goal:ACCESS", "program:DELIVERY", "kpi:TR01", "resource:TRIPS",
                     "agency:TRANSPORT"):
            cur.execute("INSERT INTO kg_nodes(id, kind, title) VALUES (%s, %s, %s) ON CONFLICT (id) DO UPDATE SET actors=ARRAY['ROUTER'], purpose='*'",
                        (node, node.split(":")[0], node))
        for start, relation, end in load("transport")["edges"]:
            cur.execute("INSERT INTO kg_edges(relation, from_id, from_kind, to_id, to_kind, "
                        "since, actors) VALUES (%s,%s,%s,%s,%s,%s,'{ROUTER,TRANSPORT}')",
                        (relation, start, start.split(":")[0], end, end.split(":")[0], version))
        before = Knowledge(knowledge_dao.edges(conn, previous, routed=True))
        assert ("C", "TRIPS", "TRANSPORT") not in before.resources(previous)
        cfg = profile()
        routed = knowledge_dao.edges(conn, version, routed=True)
        assert set(Knowledge(routed).resources(version)) == set(Knowledge(cfg["setup"]["edges"]).resources(1))
        cfg["setup"]["edges"] = routed
        cur.execute("INSERT INTO plans(year,name,kind,revision) "
                    "VALUES (2027,'M41','portfolio',1) RETURNING id")
        plan_id, = cur.fetchone()
        cur.execute("SELECT nextval(pg_get_serial_sequence('processes','id'))")
        number, = cur.fetchone()
        process = Process(f"p{number}", plan_id, 1, clock=_clock, knowledge_version=version, **cfg)
        cur.execute("INSERT INTO plan_revisions(plan_id,revision,profile,inputs) "
                    "VALUES (%s,1,'transport_v1',%s)", (plan_id, Json(process.inputs)))
        cfg["setup"]["facts"] = []
        cur.execute("INSERT INTO processes(id,plan_id,revision,scenario_codes,knowledge_version,"
                    "config,status,cursor) VALUES (%s,%s,1,%s,%s,%s,'created','{}')",
                    (number, plan_id, Json(process.scenario_codes), version, Json(cfg)))
        process.start()
        processes_dao.save(conn, process)
        restored = processes_dao.load(conn, number)
        restored.clock = _clock
        assert _readiness(restored) == "denied"
        _reply(restored, 10)
        processes_dao.save(conn, restored)
        # Возобновить процесс из сохранённого сообщения и обработать его цепочку.
        worker = processes_dao.load(conn, number)
        worker.clock = _clock
        while worker.queue:
            delivery = worker.queue[0]["id"]
            worker.step()
            processes_dao.save(conn, worker, done=delivery)
        saved = processes_dao.load(conn, number)
        assert saved.setup["indicators"]["access"]["code"] == "TR01"
        assert [r["chosen"] for r in saved.runs] == [["A"], ["B", "C"]]
        assert saved.runs[0] == process.runs[0]
        assert _readiness(saved) == "allowed"
        assert saved.view("NORTH")["tasks"] == []
        conn.rollback()
