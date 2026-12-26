"""Первый диалог ведомств без браузера и БД: M04–M06, M09–M10, M13, M31–M36."""
import copy
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from app.adapters.portfolio_adapter import load_inputs
from app.agents.contract import INTERNAL, Rejected, check_event
from app.agents.handler import handle, new_state
from app.agents.knowledge import Knowledge
from app.agents.process import Process, ProcessError, load
from app.agents.rules import RuleError, publish

DOCS = Path(__file__).resolve().parents[2] / "docs"
FLOW = json.loads((DOCS / "contracts" / "flow.json").read_text(encoding="utf-8"))
FORBIDDEN = json.loads((DOCS / "contracts" / "forbidden_event.json").read_text(encoding="utf-8"))
SCHEMA = Draft202012Validator(
    json.loads((DOCS / "contracts" / "event.schema.json").read_text(encoding="utf-8")))
FLOW_EVENTS = [*FLOW["events"], *(e for rows in FLOW["alternative_after_request"].values()
                                  for e in rows)]
SECRET = "TEST-NOT-FOR-DELIVERY"


class Clock:
    def __init__(self):
        self.now = datetime(2027, 1, 3, 10, tzinfo=timezone.utc)

    def __call__(self):
        return self.now


def _process(**options):
    options.setdefault("clock", Clock())
    return Process("p17", 17, 7, **options)


def _started(**options):
    process = _process(**options)
    process.start()
    return process


def _request(process):
    return next(e for e in process.events if e["type"] == "guarantee.request")


def _answer(process, guaranteed=9000, evidence="RES-7", **fact):
    return process.respond("SCIENCE", {
        "revision": 7, "reply_to": _request(process)["event_id"],
        "fact": {"evidence_code": evidence, "guaranteed": guaranteed, "unit": "patient",
                 "territory": "NG", "valid_until": "2027-12-31T23:59:59Z", **fact}})


def _rules_fired(process):
    return [row["rule"] for row in process.journal if row["kind"] == "rule"]


def _kinds(process):
    return [row["kind"] for row in process.journal]


def _summary(run):
    return {key: run.get(key) for key in ("status", "result", "preliminary", "chosen", "effect",
                                          "approval_allowed")}


# ----- контракт -----

@pytest.mark.parametrize("event", FLOW_EVENTS, ids=lambda e: e["event_id"])
def test_contract_examples_are_accepted(event):
    check_event(event)
    SCHEMA.validate(event)


def test_forbidden_example_is_rejected_without_its_value():
    assert not SCHEMA.is_valid(FORBIDDEN)
    with pytest.raises(Rejected) as refusal:
        check_event(FORBIDDEN)
    assert refusal.value.code == "forbidden_field"
    assert SECRET not in repr(refusal.value) and refusal.value.__cause__ is None


def test_all_agency_messages_match_shared_schema():
    process = _started()
    _answer(process)
    messages = [e for e in process.events if e["type"] not in INTERNAL]
    assert [e["type"] for e in messages] == ["guarantee.request", "guarantee.unknown",
                                             "guarantee.response", "admission.decision"]
    for message in messages:
        SCHEMA.validate(message)


# ----- диалог -----

def test_m04_health_finds_deficit_and_asks_by_itself():
    process = _started()
    assert process.status == "waiting"
    assert process.states["HEALTH"]["projects"]["B"]["deficit"]["value"] == 1000
    assert _request(process)["payload"] == FLOW["events"][0]["payload"]
    assert _rules_fired(process) == ["F00", "H01", "H02", "S02", "H05"]
    run, = process.runs
    expected = {k: v for k, v in FLOW["runs"][0].items() if k not in ("run_id", "snapshot_id")}
    assert {k: run[k] for k in expected} == expected
    assert run["next_action"] == "wait_for_response"
    assert process.view("SCIENCE")["tasks"] == [_request(process)["event_id"]]


def test_m05_confirmation_changes_choice_and_keeps_first_run():
    process = _started()
    first = copy.deepcopy(process.runs[0])
    _answer(process)
    assert process.status == "review"
    assert _rules_fired(process)[-3:] == ["S01", "H03", "F01"]
    run = process.runs[1]
    expected = {k: v for k, v in FLOW["runs"][1].items() if k not in ("run_id", "snapshot_id")}
    assert {k: run[k] for k in expected} == expected
    assert process.runs[0] == first and first["snapshot_id"] != run["snapshot_id"]
    text = next(r["explanation"] for r in process.journal if r.get("rule") == "H03")
    assert text == ("Гарантия 9 000 ≥ минимума 9 000, подтверждение RES-7 действует. "
                    "Проект B прошёл медицинскую проверку.")


def test_run_shows_what_led_to_admission():
    process = _started()
    _answer(process)
    evidence, = process.runs[1]["evidence"]
    kinds = {e["event_id"]: e["type"] for e in process.events}
    assert evidence["decided_by"] == "H03"
    assert [kinds[e] for e in evidence["chain"]] == [
        "risk.detected", "guarantee.request", "evidence.recorded", "guarantee.response",
        "admission.decision"]


def test_m06_one_patient_short_excludes_b():
    process = _started()
    _answer(process, 8999, "RES-8")
    assert process.states["HEALTH"]["projects"]["B"]["shortage"]["value"] == 1
    decision = process.events[-1]["payload"]
    assert (decision["decision"], decision["rule_code"]) == ("denied", "H04")
    assert _summary(process.runs[-1]) == {
        "status": "review", "result": "ok", "preliminary": False, "chosen": ["A"],
        "effect": "10.00", "approval_allowed": False}


def test_known_confirmation_is_sent_without_a_person():
    setup = load("expanded_v2")
    setup["facts"].append({
        "owner": "SCIENCE", "name": "reserve", "project_code": "B", "version": 1,
        "source": "RES-7", "valid_until": "2027-06-01T00:00:00Z",
        "values": {"guaranteed": 9000, "evidence_code": "RES-7", "confirmation": "confirmed",
                   "evidence_valid_until": "2027-06-01T00:00:00Z"}})
    process = _started(setup=setup)
    assert (process.status, len(process.runs)) == ("review", 1)
    assert process.runs[0]["chosen"] == ["B", "D"]
    assert process.events[-1]["valid_until"] == "2027-06-01T00:00:00Z"

    late = Clock()
    late.now = datetime(2027, 7, 1, tzinfo=timezone.utc)
    expired = _started(setup=setup, clock=late)
    assert (expired.status, expired.runs[0]["chosen"]) == ("waiting", ["A"])
    # Просроченный факт не попадает к агенту: он сообщает, что подтверждения нет.
    assert "S02" in _rules_fired(expired) and "S01" not in _rules_fired(expired)


def test_corrected_fact_cancels_earlier_conclusion():
    process = _started()
    _answer(process, 8999, "RES-8")
    _answer(process, 9000, "RES-9")
    assert [run["chosen"] for run in process.runs] == [["A"], ["A"], ["B", "D"]]
    assert "shortage" not in process.states["HEALTH"]["projects"]["B"]
    _answer(process, 8000, "RES-10")
    assert process.runs[-1]["chosen"] == ["A"]


def test_no_reserve_needed_when_minimum_is_already_met():
    setup = load("expanded_v2")
    setup["facts"][0]["values"]["base"] = 9000
    inputs = load_inputs()
    inputs["services"]["health"]["base"] = 90
    process = _started(setup=setup, inputs=inputs)
    assert process.status == "review"
    assert process.events[-1]["payload"]["rule_code"] == "H06"


def test_m10_forbidden_and_unknown_source():
    inputs = load_inputs()
    inputs["projects"]["D"]["source_allowed"] = False
    process = _started(inputs=inputs)
    _answer(process)
    assert (process.status, process.runs[-1]["chosen"], process.runs[-1]["effect"]) == (
        "review", ["B", "C"], "15.00")
    inputs["projects"]["D"]["source_allowed"] = None
    process = _started(inputs=inputs)
    _answer(process)
    assert (process.status, process.runs[-1]["next_action"]) == ("waiting", "resolve_manually")


# ----- права -----

@pytest.mark.parametrize("payload", [
    {"private_record": SECRET}, {"evidence_code": {"code": "RES-7", "record": SECRET}}],
    ids=["extra", "nested"])
def test_m09_forbidden_value_never_leaves_sender(payload):
    process = _started()
    message = {**copy.deepcopy(FLOW["events"][1]), "reply_to": _request(process)["event_id"]}
    message["payload"].update(payload)
    process.receive(message)
    assert process.status == "waiting" and len(process.runs) == 1
    assert process.journal[-1]["kind"] == "rejected"
    dump = json.dumps([process.journal, process.events, process.states, process.runs,
                       *map(process.view, ("HEALTH", "SCIENCE", "FINANCE"))], ensure_ascii=False)
    assert SECRET not in dump


def test_private_facts_stay_with_owner():
    setup = load("expanded_v2")
    setup["facts"].append({"owner": "SCIENCE", "name": "incidents", "project_code": "B",
                           "version": 1, "source": "журнал", "values": {"private_record": SECRET}})
    process = _started(setup=setup)
    _answer(process)
    dump = json.dumps([process.view(a) for a in ("HEALTH", "SCIENCE", "FINANCE")])
    assert process.runs[-1]["chosen"] == ["B", "D"] and SECRET not in dump


def test_m13_closed_exchange_leaves_b_unconfirmed():
    policies = load("policies")
    policies["grants"] = [g for g in policies["grants"] if g["type"] != "guarantee.response"]
    process = _started(policies=policies)
    _answer(process)
    refusal = next(r for r in process.journal if r["kind"] == "rejected")
    assert (refusal["code"], refusal["sender"]) == ("no_grant", "SCIENCE")
    assert process.status == "waiting" and "admission" not in str(process.states["FINANCE"])
    assert refusal not in process.view("HEALTH")["journal"]


def test_each_agency_sees_only_its_own_part():
    process = _started()
    _answer(process)
    science, finance = process.view("SCIENCE"), process.view("FINANCE")
    assert "runs" not in science and len(finance["runs"]) == 2
    assert not [e for e in science["events"] if e["type"] == "admission.decision"]
    assert not [e for e in finance["events"] if e["type"].startswith("guarantee.")]
    assert {r["agency"] for r in finance["journal"] if r["kind"] == "rule"} == {"FINANCE"}
    assert process.view("EDU")["events"] == [] and process.view("EDU")["journal"] == []


@pytest.mark.parametrize("agency, change, code", [
    ("HEALTH", {}, "unknown_request"),
    ("SCIENCE", {"reply_to": "нет такого"}, "unknown_request"),
    ("SCIENCE", {"revision": 6}, "revision_conflict"),
    ("SCIENCE", {"winner": "B"}, "invalid_fact"),
    ("SCIENCE", {"fact": {"guaranteed": "9000"}}, "invalid_fact"),
    ("SCIENCE", {"fact": {"territory": "RU"}}, "invalid_fact"),
    ("SCIENCE", {"fact": {"valid_until": "2027-01-01T00:00:00Z"}}, "invalid_fact"),
])
def test_wrong_answers_change_nothing(agency, change, code):
    process = _started()
    body = {**copy.deepcopy(FLOW["example_user_response"]),
            "reply_to": _request(process)["event_id"]}
    body["fact"].update(change.pop("fact", {}))
    with pytest.raises(ProcessError) as refusal:
        process.respond(agency, {**body, **change})
    assert refusal.value.code == code
    assert process.status == "waiting" and len(process.runs) == 1


# ----- повторы, версии, ожидание -----

def test_m35_repeated_message_is_applied_once():
    process = _started()
    _answer(process)
    before = copy.deepcopy((process.states, process.runs, process.events))
    for event in list(process.events):
        process.receive(event)
    assert (process.states, process.runs, process.events) == before
    assert _kinds(process).count("duplicate") == len(process.events)
    assert process.start() == "review" and len(process.runs) == 2


def test_m36_late_answer_is_logged_without_effect():
    process = _started()
    process.supersede()
    with pytest.raises(ProcessError) as refusal:
        _answer(process)
    assert refusal.value.code == "revision_conflict"
    late = {**copy.deepcopy(FLOW["events"][1]), "reply_to": _request(process)["event_id"]}
    process.receive(late)
    assert _kinds(process)[-2:] == ["stale", "stale"]
    assert (process.status, len(process.runs)) == ("superseded", 1)


@pytest.mark.parametrize("change, kind", [
    ({"revision": 6}, "stale"),
    ({"valid_until": "2027-01-02T00:00:00Z"}, "expired"),
    ({"reply_to": "другой запрос"}, "unlinked"),
    ({"fact_version": 1}, "old_fact"),
])
def test_untimely_message_does_not_change_decision(change, kind):
    process = _started()
    message = {**copy.deepcopy(FLOW["events"][1]), "reply_to": _request(process)["event_id"],
               **change}
    process.receive(message)
    assert _kinds(process)[-1] == kind and len(process.runs) == 1


@pytest.mark.parametrize("change", [
    {"correlation_id": "чужой диалог"}, {"payload": {"territory": "NG2"}},
    {"payload": {"project_code": "A"}}])
def test_reply_must_match_its_request(change):
    policies = load("policies")
    policies["grants"][1]["territories"].append("NG2")
    process = _started(policies=policies)
    request = _request(process)
    message = {**copy.deepcopy(FLOW["events"][1]), "reply_to": request["event_id"],
               "correlation_id": request["correlation_id"]}
    message["payload"].update(change.get("payload", {}))
    process.receive({**message, **{k: v for k, v in change.items() if k != "payload"}})
    assert "rule_skipped" in _kinds(process) and len(process.runs) == 1
    assert process.status == "waiting" and process.waits
    _answer(process)  # верный ответ всё ещё принимается
    assert process.runs[-1]["chosen"] == ["B", "D"]


def test_waiting_repeats_once_then_goes_to_a_person():
    clock = Clock()
    process = _started(clock=clock)
    events = len(process.events)
    process.tick()
    assert "retry" not in _kinds(process)
    for _ in range(3):
        clock.now += timedelta(seconds=30)
        process.tick()
    assert _kinds(process).count("retry") == 1 and _kinds(process).count("escalated") == 1
    assert next(r for r in process.journal if r["kind"] == "escalated")["to"] == "SCIENCE"
    assert len(process.events) == events and process.status == "waiting"
    _answer(process)
    assert process.status == "review" and not process.waits


# ----- граф и правила -----

def test_m31_graph_gives_same_recipients_as_sql():
    graph = Knowledge(load("expanded_v2")["edges"])
    found = {(actor, version): sorted(p[-1] for p in graph.affected("OUTAGE", version, actor))
             for actor in ("ROUTER", "LIMITED") for version in (1, 2)}
    assert found == {("ROUTER", 1): ["agency:HEALTH"], ("LIMITED", 1): ["agency:HEALTH"],
                     ("ROUTER", 2): ["agency:EDU", "agency:HEALTH"],
                     ("LIMITED", 2): ["agency:HEALTH"]}


def test_m32_new_edge_changes_recipients_without_code():
    def notified(version):
        process = _started(knowledge_version=version)
        return {e["recipient"] for e in process.events if e["type"] == "risk.detected"}
    assert notified(1) == {"HEALTH"} and notified(2) == {"HEALTH", "EDU"}


def test_m33_endless_exchange_is_stopped():
    rules = load("rules")
    ask = next(r for r in rules["rules"] if r["code"] == "H02")
    rules["rules"].append({**ask, "code": "H99", "trigger": "guarantee.unknown", "all": [],
                           "explain": "", "then": [ask["then"][1]]})
    process = _started(rules=rules)
    assert (process.status, process.reason) == ("failed", "delivery_limit")


def test_m34_conflicting_obligations_go_to_controller():
    rules = load("rules")
    rule = next(r for r in rules["rules"] if r["code"] == "H03")
    rules["rules"].append({**rule, "code": "H98",
                           "then": [{"action": "derive", "field": "health_admission",
                                     "value": "denied"}]})
    process = _started(rules=rules)
    _answer(process)
    row = next(r for r in process.journal if r["kind"] == "escalated")
    assert (row["to"], row["field"], row["rules"]) == ("CONTROL", "health_admission",
                                                       ["H03", "H98"])
    assert process.status == "waiting" and len(process.runs) == 1


@pytest.mark.parametrize("change, reason", [
    ({"all": [{"op": "exec", "field": "minimum"}]}, "оператор"),
    ({"then": [{"action": "call", "field": "x"}]}, "действие"),
    ({"requires": ["trust_me"]}, "проверка"),
    ({"trigger": "winner.selected"}, "событие"),
    ({"basis": ""}, "основания"),
    ({"explain": "Цена $"}, "шаблоне"),
])
def test_m34_unknown_operation_blocks_publication(change, reason):
    rules = load("rules")
    rules["rules"][0].update(change)
    with pytest.raises(RuleError, match=reason):
        publish(rules)


def test_published_h03_matches_agreed_draft():
    draft = json.loads((DOCS / "architecture" / "rule_H03.json").read_text(encoding="utf-8"))
    publish({"rules": [draft]})
    rule = next(r for r in load("rules")["rules"] if r["code"] == "H03")
    for key in ("version", "owner", "applies_to", "trigger", "requires", "all"):
        assert rule[key] == draft[key], key


def test_handler_is_pure_and_repeatable():
    request, now = FLOW["events"][0], Clock()()
    state, facts = new_state("SCIENCE"), {"now": now}
    rules = load("rules")["rules"]
    first = handle(state, request, facts, rules)
    assert first == handle(state, request, facts, rules)
    assert state == new_state("SCIENCE") and facts == {"now": now}
    assert first["outgoing"][0]["reply_to"] == request["event_id"]


def test_units_agree_between_agent_and_model():
    # M03: перевод людей в сотни выполняется один раз, числа ведомства и модели сходятся.
    setup, health = load("expanded_v2"), load_inputs()["services"]["health"]
    values, scale = setup["facts"][0]["values"], setup["guarantee"]["scale"]
    assert (values["base"], values["minimum"]) == (health["base"] * scale, health["minimum"] * scale)
    increment = load_inputs()["projects"]["B"]["service_increment"]["health"]
    assert setup["facts"][1]["values"]["forecast"] == (health["base"] + increment) * scale
