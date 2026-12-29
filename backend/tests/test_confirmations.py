"""G18. Реальная доставка через правила, с правом и без права второго владельца."""
from copy import deepcopy
import pytest
from app.agents.process import load
from tests.test_agents import _started


@pytest.mark.parametrize("authorized,places,expected",[
    (False,120,"unknown"), (True,119,"denied"), (True,120,"allowed")])
def test_two_independent_resources(authorized,places,expected):
    setup = load("expanded_v2")
    setup["edges"].append(dict(since=1,actors=["ROUTER"],relation="requires",
                                **{"from":"project:C","to":"resource:PLACES"}))
    fact = deepcopy(next(x for x in setup["facts"] if x["name"]=="places"))
    fact["project_code"]="C"
    fact["values"]["confirmed"]=places
    setup["facts"].append(fact)
    policies = load("policies")
    if not authorized:
        policies["grants"] = [x for x in policies["grants"]
            if not (x["sender"]=="LABOUR" and x["type"]=="readiness.decision")]
    p = _started(setup=setup,policies=policies)
    run=p.runs[-1]
    assert run["snapshot"]["projects"]["C"]["admission"]==expected
    keys = [x for x in run["waiting_for"] if x["subject"]=="C"]
    if not authorized:
        assert keys==[dict(kind="readiness",subject="C",resource="PLACES",owner="LABOUR")]
        assert run["preliminary"] and not run["approval_allowed"]
    else:
        assert not keys
        assert {x["owner"] for x in run["evidence"] if x["kind"]=="readiness" and x["subject"]=="C"}=={"EDU","LABOUR"}


def test_notification_is_not_a_vote():
    p = _started(knowledge_version=2)
    assert {c["owner"]:c["mode"] for c in p.confirmations if c["kind"]=="admission"} == {
        "EDU":"notify","HEALTH":"required"}
    assert len([n for n in p.runs[0]["waiting_for"] if n["kind"]=="admission"])==1
