"""A1/B1. Один набор примеров для обработчика, API и клиента React."""
import json
from datetime import datetime, timezone
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from app.agents.contract import SCHEMA_VERSION, check_event
from app.agents.facts import own_facts
from app.agents.process import Process
from app.dao import health, knowledge_dao
from app.dao.database import connection
from app.routers.v2 import Answer, NewProcess
from app.services import process_service
from tests.test_api_v2 import seats  # noqa: F401

DIR = Path(__file__).resolve().parents[2] / "docs" / "contracts"


def _read(name):
    return json.loads((DIR / name).read_text(encoding="utf-8"))


CASE = _read("exchange.v1.json")
REFS = CASE["messages"]
FLOW = _read(REFS["flow"])
FORBIDDEN = _read(REFS["forbidden"])
EVENTS = {e["event_id"]: e for e in [
    *FLOW["events"], *(e for branch in FLOW["alternative_after_request"].values() for e in branch)]}


def _sample(name):
    return EVENTS[REFS[name]]


def test_shared_json_schema_and_types():
    schema = _read(CASE["$schema"])
    Draft202012Validator.check_schema(schema)
    check = Draft202012Validator(schema)
    check.validate(CASE)
    assert CASE["version"] == SCHEMA_VERSION
    assert not check.is_valid({**CASE, "version": "0.9"})
    assert not check.is_valid({**CASE, "results": [{**r, "effect": 1.0} for r in CASE["results"]]})
    assert NewProcess.model_validate(FLOW["start_body"]).model_dump() == FLOW["start_body"]
    assert Answer.model_validate(FLOW["example_user_response"]).model_dump() == FLOW["example_user_response"]
    messages = Draft202012Validator(_read(REFS["envelope"]))
    for event in EVENTS.values():
        messages.validate(event)
        check_event(event)
    assert not messages.is_valid(FORBIDDEN)


def _validate_run(actual, expected, event_ids=None):
    for key in expected.keys() - {"number", "run_id", "evidence"}:
        assert actual[key] == expected[key], key
    assert actual.get("number", actual["run_id"]) == expected["number"]
    admission = [row for row in actual["evidence"] if row["kind"] == "admission" and row["subject"] == "B"]
    assert len(admission) == len(expected["evidence"])
    for row, sample in zip(admission, expected["evidence"]):
        # На сервере цепочка содержит ещё и внутренние события диспетчера.
        assert row["chain"]
        if event_ids is not None:
            assert [event_ids[e] for e in row["chain"] if e in event_ids] == sample["chain"]
        assert {k: row[k] for k in sample if k != "chain"} == {k: v for k, v in sample.items() if k != "chain"}


@pytest.mark.parametrize("reply, verdict", [("response", "allowed"), ("insufficient", "denied")])
def test_shared_dialogue_replays_through_actual_agents(reply, verdict):
    request = _sample("request")
    process = Process(request["process_id"], request["plan_id"], request["revision"],
                      clock=lambda: datetime(2027, 1, 3, 10, tzinfo=timezone.utc))
    process.start()
    _validate_run(process.runs[0], CASE["results"][0])
    graph = CASE["graph"]
    path = [graph["root"], *(edge["to"] for edge in graph["edges"])]
    assert path == [node["id"] for node in graph["nodes"]]
    assert process.knowledge.affected("OUTAGE", graph["version"]) == [path]
    def key(edge):
        return edge["from"], edge["to"], edge["relation"], edge["since"]

    assert set(map(key, graph["edges"])) <= set(map(key, process.knowledge.edges))
    state = process.states[CASE["state"]["agency"]]
    ids = {e["event_id"]: e for e in process.events}
    for name in ("sent", "received"):
        assert [ids[key]["payload"] for key in state[name]] == [
            EVENTS[key]["payload"] for key in CASE["state"][name]]
    assert state["step"] == CASE["state"]["step"]
    for project, fields in CASE["state"]["projects"].items():
        for field, expected in fields.items():
            assert expected.items() <= state["projects"][project][field].items()
    process.receive(FORBIDDEN)
    assert CASE["rejected"].items() <= process.journal[-1].items()
    assert FORBIDDEN["payload"]["private_record"] not in str(process.view("SCIENCE"))
    assert len(process.runs) == 1
    fact = FLOW["example_user_response"]["fact"]
    process.respond("SCIENCE", {**FLOW["example_user_response"], "reply_to": next(iter(state["received"])),
                                "fact": {**fact, **{k: _sample(reply)["payload"][k]
                                                   for k in ("guaranteed", "evidence_code")}}})
    event_ids = {}
    for name in ("request", "waiting", reply, verdict):
        sample = _sample(name)
        actual, = [e for e in process.events if e["type"] == sample["type"]]
        event_ids[actual["event_id"]] = sample["event_id"]
        for field in ("sender", "recipient", "purpose", "payload", "revision", "fact_version"):
            assert actual[field] == sample[field], (name, field)
    if verdict == "allowed":
        assert CASE["fact"] in own_facts(process.facts, state["agency"])
        _validate_run(process.runs[1], CASE["results"][1], event_ids)
        actual = [v for row in process.runs[1]["details"]["variants"] for v in row["violations"]]
        assert all(constraint in actual for constraint in CASE["constraints"])
    else:
        assert process.runs[-1]["chosen"] == ["A"] and not process.runs[-1]["preliminary"]


@pytest.mark.skipif(not health(), reason="PostgreSQL недоступна")
def test_shared_request_bodies_through_fastapi(seats):  # noqa: F811
    finance, science = seats["FINANCE"], seats["SCIENCE"]
    plan = finance.send("/plans", {}, 201)
    with connection() as conn:
        version = knowledge_dao.latest(conn)
    start = {**FLOW["start_body"], "revision": plan["revision"], "knowledge_version": version}
    opened = finance.send(f"/plans/{plan['id']}/processes", start, 202)
    assert opened["status"] == FLOW["start_response"]["status"]
    process_service.run_pending()
    url = f"/processes/{opened['process_id']}"
    task, = science.get(url)["tasks"]
    assert _sample("request")["payload"].items() <= task.items()
    answer = {**FLOW["example_user_response"], "reply_to": task["request_id"], "revision": plan["revision"]}
    hidden = FORBIDDEN["payload"]["private_record"]
    bad = {**answer, "fact": {**answer["fact"], "private_record": hidden}}
    error = science.send(url + "/responses", bad, 422)
    assert hidden not in str(error) and error["code"] == "invalid_fact"
    assert len(finance.get(url)["runs"]) == 1
    science.send(url + "/responses", answer, 202)
    process_service.run_pending()
    runs = finance.get(url)["runs"]
    assert len(runs) == 2 and runs[0]["run_id"] != runs[1]["run_id"]
    for run, expected in zip(runs, CASE["results"]):
        _validate_run(run, expected)
