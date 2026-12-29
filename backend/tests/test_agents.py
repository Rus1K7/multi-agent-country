"""Обмен шести ведомств без браузера и БД: M04–M07, M09, M10, M13, M21, M31–M36, M41."""
import copy
import json
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from app.adapters.portfolio_adapter import load_inputs
from app.agents.contract import INTERNAL, PAYLOADS, Rejected, check_event
from app.agents.facts import with_defaults
from app.agents.handler import handle, new_state
from app.agents.knowledge import Knowledge
from app.agents.process import Process, ProcessError, load
from app.agents.rules import RuleError, publish

DOCS = Path(__file__).resolve().parents[2] / "docs"
FLOW = json.loads((DOCS / "contracts" / "flow.json").read_text(encoding="utf-8"))
FORBIDDEN = json.loads((DOCS / "contracts" / "forbidden_event.json").read_text(encoding="utf-8"))
SCHEMA = Draft202012Validator(
    json.loads((DOCS / "contracts" / "event.schema.json").read_text(encoding="utf-8")))
STAGE2 = json.loads((DOCS / "contracts" / "stage2.schema.json").read_text(encoding="utf-8"))
RESERVE_DIALOGUE = {"guarantee.request", "guarantee.response", "guarantee.unknown",
                    "admission.decision"}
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


def _setup(**changes):
    """Профиль с изменёнными сведениями: places={"confirmed": 8}, source_terms__S_EDU={...}."""
    setup = load("expanded_v2")
    for name, values in changes.items():
        name, _, key = name.partition("__")
        for fact in setup["facts"]:
            if fact["name"] == name and key.replace("_", "-") in ("", fact.get("key")):
                fact["values"].update(values)
    return setup


def _rules_fired(process, agency=None):
    return [row["rule"] for row in process.journal
            if row["kind"] == "rule" and agency in (None, row["agency"])]


def _events(process, kind):
    return [e for e in process.events if e["type"] == kind]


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
    assert RESERVE_DIALOGUE <= {e["type"] for e in messages}
    for message in messages:
        if message["type"] in RESERVE_DIALOGUE:
            SCHEMA.validate(message)
        else:
            Draft202012Validator(STAGE2[message["type"]]).validate(message["payload"])


def test_stage2_schema_is_up_to_date():
    # Файл читает напарник, поэтому он не должен расходиться с кодом.
    assert STAGE2 == {name: model.model_json_schema() for name, model in PAYLOADS.items()
                      if name not in INTERNAL | RESERVE_DIALOGUE}


# ----- диалог -----

def test_m04_health_finds_deficit_and_asks_by_itself():
    process = _started()
    assert process.status == "waiting"
    assert process.states["HEALTH"]["projects"]["B"]["deficit"]["value"] == 1000
    assert _request(process)["payload"] == FLOW["events"][0]["payload"]
    assert _rules_fired(process, "HEALTH") == ["H01", "H02", "H05"]
    assert set(_rules_fired(process, "SCIENCE")) == {"S02", "S04"}
    run, = process.runs
    expected = {k: v for k, v in FLOW["runs"][0].items() if k not in ("run_id", "snapshot_id")}
    assert {k: run[k] for k in expected} == expected
    assert run["next_action"] == "wait_for_response"
    assert run["waiting_for"] == [{"kind": "admission", "subject": "B"}]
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
    evidence = next(e for e in process.runs[1]["evidence"] if e["kind"] == "admission")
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
    assert _events(process, "admission.decision")[0]["payload"]["rule_code"] == "H06"


def _respond(process, agency, kind, **fact):
    request = next(e for e in _events(process, kind)
                   if e["event_id"] in process.view(agency)["tasks"])
    return process.respond(agency, {"revision": 7, "reply_to": request["event_id"], "fact": {
        "evidence_code": "DOC-1", "territory": "NG", "valid_until": "2027-12-31T23:59:59Z", **fact}})


# ----- все ведомства -----

def test_every_agency_makes_its_own_decision():
    process = _started()
    _answer(process)
    decided = {(e["kind"], e["subject"]): e["decided_by"] for e in process.runs[-1]["evidence"]}
    assert decided == {
        ("source", "A"): "K02", ("source", "B"): "K02", ("source", "C"): "K02",
        ("source", "D"): "K02", ("admission", "B"): "H03", ("readiness", "C"): "C01",
        ("readiness", "D"): "C01", ("joint_choice", "C+D"): "L01", ("supply", "C"): "E06",
        ("fund", "FUND"): "I02", ("reserve", "RESERVE"): "N01", ("rate", "RATE"): "V01",
        **{("cash", f"CASH-2027-{day}"): "K09" for day in ("03-31", "06-30", "12-31")}}


def test_m07_shared_group_forbids_only_joint_choice():
    process = _started()
    request, = _events(process, "overlap.request")
    assert (request["sender"], request["recipient"], request["payload"]["seats"]) == (
        "EDU", "LABOUR", 120)
    _answer(process)
    variants = {"".join(v["projects"]): v for v in process.runs[-1]["details"]["variants"]}
    assert variants["BC"]["feasible"] and variants["BD"]["feasible"]
    assert "incompatible" in [v["code"] for v in variants["BCD"]["violations"]]
    # В обмене только код группы и число людей.
    assert set(_events(process, "overlap.response")[0]["payload"]) == {
        "project_code", "other_project", "territory", "group_code", "overlap", "people",
        "evidence_code"}


def test_ban_comes_from_labour_and_not_from_inputs():
    inputs = load_inputs()
    inputs["incompatible"] = []
    process = _started(inputs=inputs)
    assert process.runs[0]["snapshot"]["incompatible"] == [["C", "D"]]
    free = _started(setup=_setup(group_check={"overlap": False}))
    assert free.runs[0]["snapshot"]["incompatible"] == []
    assert _rules_fired(free, "EDU")[-1] == "E03"


def test_unchecked_group_waits_for_labour():
    process = _started(setup=_setup(group_check={"overlap": None}))
    _answer(process)
    run = process.runs[-1]
    assert (process.status, run["waiting_for"]) == (
        "waiting", [{"kind": "joint_choice", "subject": "C+D"}])
    assert run["next_action"] == "wait_for_response"
    _respond(process, "LABOUR", "overlap.request", overlap=True, people=120)
    assert (process.status, process.runs[-1]["chosen"]) == ("review", ["B", "D"])


def test_m10_source_not_in_the_list():
    process = _started(setup=_setup(source_terms__S_EDU={"allowed_purposes": ["обучение"]}))
    _answer(process)
    assert (process.status, process.runs[-1]["chosen"], process.runs[-1]["effect"]) == (
        "review", ["B", "C"], "15.00")
    text = next(r["explanation"] for r in process.journal if r.get("rule") == "K01")
    assert "не разрешает цель «стажировки»" in text and "обучение" in text


def test_m10_missing_list_is_not_a_permission():
    process = _started(setup=_setup(source_terms__S_EDU={"allowed_purposes": None}))
    _answer(process)
    run = process.runs[-1]
    assert (process.status, run["waiting_for"], run["approval_allowed"]) == (
        "waiting", [{"kind": "source", "subject": "C"}, {"kind": "source", "subject": "D"}], False)
    for _ in "CD":  # перечня нет у источника, поэтому спрашивают по обоим проектам
        assert process.status == "waiting"
        _respond(process, "TREASURY", "source.request", allowed_purposes=["обучение", "стажировки"])
    assert (process.status, process.runs[-1]["chosen"]) == ("review", ["B", "D"])


@pytest.mark.parametrize("supplied, chosen, effect", [(8, ["A"], "10.00"), (10, ["B", "C"], "15.00")])
def test_m21_supply_between_regions(supplied, chosen, effect):
    process = _started(setup=_setup(workshop={"confirmed": supplied},
                                    source_terms__S_EDU={"allowed_purposes": ["обучение"]}))
    _answer(process)
    assert (process.runs[-1]["chosen"], process.runs[-1]["effect"]) == (chosen, effect)
    if supplied == 8:
        assert process.states["EDU"]["projects"]["C"]["shortage"]["value"] == 2
        text = next(r["explanation"] for r in process.journal if r.get("rule") == "C02")
        assert "Север — Юг" in text and "Не хватает 2" in text


@pytest.mark.parametrize("trips, decision, rule", [(8, "denied", "C02"), (10, "allowed", "C01"),
                                                   (None, "unknown", "C03")])
def test_m41_new_agency_is_only_data(trips, decision, rule):
    setup, policies = load("expanded_v2"), load("policies")
    setup["facts"].append({"owner": "TRANSPORT", "name": "trips", "project_code": "C",
                           "version": 1, "source": "TR01", "values": {
                               "resource_name": "рейсы", "required": 10, "confirmed": trips,
                               "territory": "NG"}})
    setup["edges"] += [
        {"from": "project:C", "relation": "requires", "to": "resource:TRIPS", "since": 1,
         "actors": ["ROUTER"]},
        {"from": "resource:TRIPS", "relation": "managed_by", "to": "agency:TRANSPORT", "since": 1,
         "actors": ["ROUTER"]}]
    grant = next(g for g in policies["grants"] if g["type"] == "readiness.decision")
    policies["grants"].append({**grant, "sender": "TRANSPORT"})
    process = _started(setup=setup, policies=policies)
    message = next(e for e in _events(process, "readiness.decision") if e["sender"] == "TRANSPORT")
    assert (message["payload"]["decision"], message["payload"]["rule_code"]) == (decision, rule)
    _answer(process)
    pair = next(v for v in process.runs[-1]["details"]["variants"] if v["projects"] == ["B", "C"])
    assert pair["feasible"] == (decision == "allowed")
    assert process.status == ("waiting" if trips is None else "review")
    if trips is None:
        assert process.runs[-1]["next_action"] == "resolve_manually"


def _service(process, goal):
    return process.runs[-1]["details"]["service"][goal]


def test_m08_fifth_installation_counts_only_after_acceptance():
    before, after = _started(), _started(setup=_setup(acceptance={"accepted": True}))
    for process in (before, after):
        _answer(process)
    assert (_service(before, "science")["forecast"], _service(after, "science")["forecast"]) == ("4", "5")
    assert _rules_fired(before, "SCIENCE")[0] == "S04" and _rules_fired(after, "SCIENCE")[0] == "S03"
    # Принятый результат подтверждён, поэтому меняется и гарантия. До приёмки она 4.
    assert (_service(before, "science")["guaranteed"], _service(after, "science")["guaranteed"]) == ("4", "5")
    for process in (before, after):  # ожидание охвата не подменяет гарантию
        assert _service(process, "health") == {"forecast": "96", "guaranteed": "90"}
        assert process.runs[-1]["chosen"] == ["B", "D"]
    missing = _started(setup=_setup(acceptance={"accepted": None}))
    assert _rules_fired(missing, "SCIENCE")[0] == "S04"  # нет сведений — не засчитано


def test_m08_expected_values_follow_from_probability():
    project = load_inputs()["projects"]["B"]
    chance = Decimal(project["success_probability"])

    def expected(success, failure):
        return chance * Decimal(project[success]) + (1 - chance) * Decimal(project[failure])
    assert expected("savings_if_success", "savings_if_failure") == Decimal(project["savings"]) == 40
    assert expected("health_increment_if_success", "health_increment_if_failure") == Decimal(
        project["service_increment"]["health"]) == 16


@pytest.mark.parametrize("disputes, cases, asked", [
    (12, 100, True), (10, 100, False), (101, 1000, True), (100, 1000, False), (1, 9, True)])
def test_m20_threshold_is_compared_exactly(disputes, cases, asked):
    process = _started(setup=_setup(disputes={"disputes": disputes, "cases": cases}))
    assert bool(_events(process, "supply.request")) == asked
    # Молчание не считается согласием: решение должно быть принято явным правилом.
    fired = [code for code in _rules_fired(process, "EDU") if code in ("E05", "E06")]
    assert fired == ["E05" if asked else "E06"]


def test_m20_many_disputes_lead_to_a_question_not_a_penalty():
    base = _started()
    process = _started(setup=_setup(disputes={"disputes": 12}))
    _answer(process)
    run = process.runs[-1]
    assert run["waiting_for"] == [{"kind": "supply", "subject": "C"}]
    assert process.view("NORTH")["tasks"] and run["next_action"] == "wait_for_response"
    # Смета, часы и прочие условия проекта В прежние.
    same = ("cost", "hours", "income", "savings", "expected")
    projects = [p.runs[0]["snapshot"]["projects"]["C"] for p in (base, process)]
    assert [{k: p[k] for k in same} for p in projects] == [{k: projects[0][k] for k in same}] * 2
    # Суды передали только сводку.
    summary, = _events(process, "dispute.statistics")
    assert set(summary["payload"]) == {"project_code", "territory", "resource_code", "supplier",
                                       "disputes", "cases", "period"}

    _respond(process, "NORTH", "supply.request", delivery_date="2027-04-01")
    assert (process.status, process.runs[-1]["chosen"]) == ("review", ["B", "D"])
    assert process.runs[-1]["snapshot"]["projects"]["C"]["admission"] == "allowed"


def test_m20_confirmed_delay_repeats_admission():
    setup = _setup(disputes={"disputes": 12}, source_terms__S_EDU={"allowed_purposes": ["обучение"]})
    process = _started(setup=setup)  # Г исключён, поэтому решает судьба В
    _answer(process)
    request = _events(process, "supply.request")[0]["event_id"]
    body = {"revision": 7, "reply_to": request, "fact": {
        "evidence_code": "S-1", "territory": "NG", "valid_until": "2027-12-31T23:59:59Z",
        "delivery_date": "2027-04-02"}}
    process.respond("NORTH", body)
    assert (process.status, process.runs[-1]["chosen"]) == ("review", ["A"])
    text = next(r["explanation"] for r in process.journal if r.get("rule") == "E08")
    assert "до 02.04.2027" in text and "к 01.04.2027" in text
    # Поставщик исправил срок: решение повторяется.
    process.respond("NORTH", {**body, "fact": {**body["fact"], "delivery_date": "2027-03-20"}})
    assert process.runs[-1]["chosen"] == ["B", "C"]


SUBSIDY = {"SUB-1": {"full_cost": "10", "share_pct": 20, "region": "SOUTH", "source_code": "S-EDU"}}


def _with_subsidy(**terms):
    inputs = load_inputs()
    inputs["subsidies"] = {"SUB-1": {**SUBSIDY["SUB-1"], **terms}}
    process = _started(inputs=inputs)
    _answer(process)
    return process


def _confirm(process, regional):
    return process.respond("SOUTH", {
        "revision": 7, "reply_to": _events(process, "cofinancing.request")[0]["event_id"], "fact": {
            "evidence_code": "Ю-1", "territory": "NG", "valid_until": "2027-12-31T23:59:59Z",
            "regional": regional}})


def test_m22_region_confirms_one_then_two():
    process = _with_subsidy()
    run = process.runs[-1]
    assert (process.status, run["preliminary"]) == ("waiting", True)
    assert run["waiting_for"] == [{"kind": "cofinancing", "subject": "SUB-1"}]
    assert _events(process, "cofinancing.request")[0]["payload"]["required_regional"] == "2"

    _confirm(process, "1")
    refusal = _events(process, "subsidy.decision")[-1]["payload"]
    assert (refusal["decision"], refusal["shortage"]) == ("denied", "1")
    assert process.runs[-1]["subsidies"][0]["shortage"] == "1"
    assert process.runs[-1]["snapshot"]["scenarios"]["S3"]["limit"] == "109"  # отказ ничего не стоит

    _confirm(process, "2")
    subsidy, = process.runs[-1]["subsidies"]
    assert (subsidy["decision"], subsidy["regional"], subsidy["federal"]) == ("allowed", "2", "8")
    # Федеральные 8 вычтены один раз: при 101 млн Б + Г (102,90) уже не проходит.
    assert process.runs[-1]["snapshot"]["scenarios"]["S3"]["limit"] == "101"
    assert (process.status, process.runs[-1]["chosen"]) == ("review", ["B", "C"])


def test_m22_direct_spending_needs_no_region():
    process = _started()
    assert not _events(process, "cofinancing.request") and process.runs[0]["subsidies"] == []


@pytest.mark.parametrize("regional, rule", [("1.999999", "K06"), ("2", "K05"), ("2.5", "K05"),
                                            ("10", "K05"), ("10.01", "K08")])
def test_m22_share_borders(regional, rule):
    process = _with_subsidy()
    _confirm(process, regional)
    assert _rules_fired(process, "TREASURY")[-1] == rule
    assert process.status == ("waiting" if rule == "K08" else "review")


def test_subsidy_goes_to_the_named_region():
    process = _with_subsidy(region="NORTH")
    assert _events(process, "cofinancing.request")[0]["recipient"] == "NORTH"
    assert not process.view("SOUTH")["events"]
    south = _with_subsidy()
    _confirm(south, "2")
    evidence, = [e for e in south.runs[-1]["evidence"] if e["kind"] == "cofinancing"]
    assert [path[-1] for path in evidence["paths"]] == ["agency:SOUTH"]  # «почему спросили»


def test_old_plan_gets_new_facts_without_losing_its_own():
    profile = load("expanded_v2")["facts"]
    old = [copy.deepcopy(f) for f in profile if f["owner"] not in ("COURTS",) and f["name"] != "acceptance"]
    workshop = next(f for f in old if f["name"] == "workshop")
    workshop["values"] = {"required": 10, "confirmed": 8}
    merged = {(f["owner"], f["name"], f.get("key")): f for f in with_defaults(old, profile)}
    assert merged[("COURTS", "disputes", "NORTH")]["values"]["disputes"] == 8
    values = merged[("EDU", "workshop", None)]["values"]
    assert (values["confirmed"], values["needed_by"]) == (8, "2027-04-01")
    assert len(merged) == len({(f["owner"], f["name"], f.get("key")) for f in profile})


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


@pytest.mark.parametrize("permission", [True, False])
def test_m09_request_only_the_permitted_aggregate_after_refusal(permission):
    policies = load("policies")
    if not permission:
        policies["grants"][1].pop("request_aggregate")
    process = _started(policies=policies)
    request = _request(process)
    message = {**copy.deepcopy(FLOW["events"][1]), "reply_to": request["event_id"],
               "correlation_id": request["correlation_id"], "policy_version": request["policy_version"],
               "rules_version": request["rules_version"]}
    message["payload"]["private_record"] = SECRET
    process.receive(message)
    process.tick()
    assert _kinds(process).count("retry") == int(permission)
    assert _events(process, "guarantee.request") == [request] and len(process.runs) == 1
    assert SECRET not in json.dumps([process.events, process.journal, process.states])
    assert process.status == "waiting"
    _answer(process)
    assert process.status == "review"


def test_m13_closed_exchange_leaves_b_unconfirmed():
    policies = load("policies")
    policies["grants"] = [g for g in policies["grants"] if g["type"] != "guarantee.response"]
    process = _started(policies=policies)
    _answer(process)
    refusal = next(r for r in process.journal if r["kind"] == "rejected")
    assert (refusal["code"], refusal["sender"]) == ("no_grant", "SCIENCE")
    assert process.status == "waiting"
    assert "admission" not in process.states["FINANCE"]["projects"]["B"]
    assert refusal not in process.view("HEALTH")["journal"]


def test_each_agency_sees_only_its_own_part():
    process = _started()
    _answer(process)
    science, finance = process.view("SCIENCE"), process.view("FINANCE")
    assert "runs" not in science and len(finance["runs"]) == 2
    assert not [e for e in science["events"] if e["type"] == "admission.decision"]
    assert not [e for e in finance["events"] if e["type"].startswith("guarantee.")]
    assert {r["agency"] for r in finance["journal"] if r["kind"] == "rule"} == {"FINANCE"}
    assert not [e for e in process.view("EDU")["events"] if "guarantee" in e["type"]]
    outsider = process.view("TRANSPORT")
    assert outsider["events"] == [] and outsider["journal"] == []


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


@pytest.mark.parametrize("retries", [0, 2])
def test_wait_limit_comes_from_process_snapshot(retries):
    profile, clock = load("expanded_v2"), Clock()
    profile.update(wait_seconds=3, retries=retries)
    process = _started(setup=profile, clock=clock)
    profile["wait_seconds"] = 20  # уже запущенное согласование не меняется
    for step in range(retries + 1):
        clock.now += timedelta(seconds=2)
        process.tick()
        assert _kinds(process).count("retry") == step and "escalated" not in _kinds(process)
        clock.now += timedelta(seconds=1)
        process.tick()
    assert _kinds(process).count("retry") == retries and _kinds(process).count("escalated") == 1
    assert len(process.runs) == 1 and process.status == "waiting"


def test_m09_grant_expires_while_queued():
    policies, clock = load("policies"), Clock()
    grant = next(g for g in policies["grants"] if g["type"] == "guarantee.request")
    grant["valid_until"] = "2027-01-03T10:00:02Z"
    process = _started(policies=policies, clock=clock, auto=False)
    while not any(i["event"]["type"] == "guarantee.request" for i in process.queue):
        process.step()
    clock.now += timedelta(seconds=2)
    while process.queue:
        process.step()
    assert not _events(process, "guarantee.request") and process.status == "waiting"
    assert any(r["kind"] == "rejected" and r["code"] == "no_grant" for r in process.view("HEALTH")["journal"])
    assert not any(r["kind"] == "rejected" for r in process.view("SCIENCE")["journal"])


@pytest.mark.parametrize("change, expected", [
    ({"plan_id": 88}, "rejected"), ({"rules_version": 1}, "stale"),
    ({"knowledge_version": 2}, "stale"), ({"policy_version": 1}, "stale"),
    ({"payload": {"source_code": "S-EDU"}}, "rule_skipped"),
    ({"correlation_id": "wrong"}, "rule_skipped"),
])
def test_m36_decision_must_correspond_to_exact_source_and_version(change, expected):
    process = _started()
    original = next(e for e in _events(process, "source.decision") if e["payload"]["project_code"] == "A")
    event = {**copy.deepcopy(original), **change, "event_id": "corrected", "fact_version": 8}
    event["payload"] = {**original["payload"], "decision": "denied", **change.get("payload", {})}
    before = copy.deepcopy((process.states, process.runs, process.events))
    process.receive(event)
    assert (process.states, process.runs, process.events) == before
    assert _kinds(process)[-1] == expected


def test_m34_range_and_manual_review():
    rule = {"code": "S99", "version": 1, "owner": "SCIENCE", "trigger": "guarantee.request",
            "basis": "Проверка диапазона при спорном пороге",
            "all": [{"op": "between", "field": "minimum", "minimum": 8500, "maximum": 9000}],
            "then": [{"action": "escalate"}]}
    state, event = new_state("SCIENCE"), FLOW["events"][0]
    rules = publish({"rules": [rule]})["rules"]
    result = handle(state, event, {"now": Clock()()}, rules)
    assert result["escalation"] == {"to": "CONTROL", "reason": "rule_review", "rules": ["S99"]}
    assert not result["outgoing"] and not result["derived"]
    assert not handle(state, event, {"now": Clock()(), "minimum": 9001}, rules)["escalation"]
    rule["all"][0]["maximum"] = 7000
    with pytest.raises(RuleError, match="диапазона"):
        publish({"rules": [rule]})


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


def test_m34_conflict_on_correction_blocks_earlier_approval():
    rules = load("rules")
    rule = next(r for r in rules["rules"] if r["code"] == "H03")
    rules["rules"].append({**rule, "code": "H98",
                           "all": [{"op": "eq", "field": "guaranteed", "value": 9001}],
                           "then": [{"action": "derive", "field": "health_admission", "value": "denied"}]})
    process = _started(rules=rules)
    _answer(process, 9000)
    assert process.status == "review"
    _answer(process, 9001)
    assert process.status == "waiting" and len(process.runs) == 2
    _answer(process, 8999)
    assert process.status == "review" and process.runs[-1]["chosen"] == ["A"]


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
