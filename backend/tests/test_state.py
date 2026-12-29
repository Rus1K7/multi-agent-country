"""Приёмка расширения 2.1 поверх настоящего FastAPI и отдельной PostgreSQL."""
import uuid
from datetime import timedelta
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.dao import health
from app.dao.state_registry import read, validate
from app.services import auth_service, process_service, state_service
from tests.test_api_v2 import Seat, START, sql

pytestmark=pytest.mark.skipif(not health(),reason="Нужна PostgreSQL")
MARCH="2027-03"
BASE=dict(period=MARCH,territory="NG")
DIGITAL=dict(**BASE,route_id="R061",due_at="2027-04-04T12:00:00Z",profile_version=1)
YES={"verdict":"approved"}


@pytest.fixture(scope="module")
def all_roles():
    pwd=uuid.uuid4().hex
    auth_service.ensure_demo_users(pwd)
    logins=sql("""SELECT u.login,u.agency_code FROM users u
                  JOIN org_profiles p ON u.agency_code=p.code JOIN org_versions v USING(version)
                  WHERE u.active AND p.active AND v.active AND
                   (u.login=p.details->>'demo_login' OR (p.code='FINANCE' AND u.login='ministr'))""")
    assert len(logins)==99
    return {code if login!="ministr" else "HEAD":Seat(login,pwd) for login,code in logins}


def test_directory(all_roles):
    seat=all_roles["DIGITAL"]
    assert seat.get("/directory")["total"]==98
    for name,value in (("kind=ministry",21),("kind=law",7),("section=I",20),("section=II",41),("section=III",8)):
        assert seat.get("/directory?"+name)["total"]==value
    for term,result in (("Служба ЧС","EMERGENCY"),("Миннауки","SCIENCE")):
        assert [x["code"] for x in seat.get("/directory?q="+term)["items"]]==[result]
    assert len(seat.get("/directory/graph")["edges"])==len(read()["structure"])
    assert seat.get("/directory/graph?mode=calculation")["nodes"]
    assert all("DIGITAL" in (x["source"],x["target"]) for x in seat.get("/directory/graph?mode=exchange")["edges"])
    bad=read()
    bad["structure"][0]["target"]="INTERIOR"
    with pytest.raises(ValueError):validate(bad)


def summary(code,period=MARCH,version=0):
    return dict(period=period,territory="NG",topic="STAT-"+code,as_of="2027-03-31T12:00:00Z",
                valid_until="2027-06-30T00:00:00Z",expected_version=version,status="ready",evidence_ref="PRIVATE-REF")


def test_two_roles_and_retries(all_roles):
    a,b=all_roles["DIGITAL"],all_roles["ENERGY"]
    key=uuid.uuid4().hex
    receipt=a.send("/exchange/requests",DIGITAL,202,key=key)
    assert a.send("/exchange/requests",DIGITAL,202,key=key)==receipt
    a.send("/exchange/requests",{**DIGITAL,"period":"2027-01"},409,key=key)
    assert receipt["state"]=="waiting"
    url="/exchange/requests/"+str(receipt["request_id"])
    all_roles["HEALTH"].get(url,404)
    s=b.send("/status-reports",summary("ENERGY"),201)
    payload=dict(decision="confirm",report_id=s["id"],expected_version=receipt["version"])
    b.send(url+"/reply",payload,202)
    b.send(url+"/reply",payload,409)
    done=a.get(url)
    assert done["answer"]["status"]=="ready" and "PRIVATE-REF" not in str(done)
    assert not done["recalculated"] and done["history"][-1]["rule"]=="G05-S"
    first,last=done["history"][0],done["history"][-1]
    assert last["reply_to"]==first["event_id"] and last["created_at"]==last["at"]
    assert last["payload"]==done["answer"]
    assert first["payload"]=={"territory":"NG","topic":"STAT-ENERGY","period":MARCH}
    assert (first["sender"],first["recipient"])==(last["recipient"],last["sender"])
    try:
        sql("UPDATE exchange_grants SET active=false WHERE route_id='R061' AND kind='status.response'")
        a.get(url,404)
        a.send("/exchange/requests",DIGITAL,403)
    finally:
        sql("UPDATE exchange_grants SET active=true WHERE route_id='R061'")
    pending=a.send("/exchange/requests",dict(DIGITAL,period="2027-02"),202)
    path="/exchange/requests/"+str(pending["request_id"])
    when=sql("SELECT created_at FROM status_requests WHERE id=%s",pending["request_id"])[0][0]
    for secs in [30,60,62]:
        state_service.tick(when+timedelta(seconds=secs))
    assert [r["rule"] for r in a.get(path)["history"]][-2:]==["reminded","escalated"]
    state_service.tick(when+timedelta(days=10))
    assert a.get(path)["state"]=="expired"


def test_all_routes(all_roles):
    before=sql("SELECT count(*) FROM process_runs")
    data=read()
    assert len(data["routes"])==197
    for org in data["organizations"]:
        c=org["code"]
        all_roles[c].send("/status-reports",summary(c,"2027-01"),201)
    for r in data["routes"]:
        seat=all_roles[r["requester"]]
        body=dict(DIGITAL,period="2027-01",route_id=r["id"])
        receipt=seat.send("/exchange/requests",body,202)
        assert receipt["state"]=="answered",r
        view=seat.get("/exchange/requests/"+str(receipt["request_id"]))
        assert view["answer"]["topic"]==r["topic"] and "PRIVATE-REF" not in str(view)
        all_roles[r["provider"]].send("/exchange/requests",body,403)
        for k in ("topic","sender","purpose","raw"):
            assert "PRIVATE-REF" not in str(seat.send("/exchange/requests",{**body,k:"PRIVATE-REF"},422))
    assert before==sql("SELECT count(*) FROM process_runs")


def test_21_profiles(all_roles):
    extra=set()
    for m in read()["ministries"]:
        a=all_roles[m["owner"]]
        desk=a.get("/state")
        assert desk["routes"] and desk["metric"]["code"]==m["kpi_code"]
        if m["binding"]=="existing":
            assert desk["metric"]["period"]=="2027"
        else:
            extra.add(m["kpi_code"])
            a.send("/catalogs/indicators/"+m["kpi_code"]+"/values",
                   dict(period=MARCH,kind="fact",parts={"value":"12"},evidence_code="S1"),201)
            assert a.get("/state?period=2027-Q1")["metric"]["fact"]["value"]=="12"
        risk=dict(period=MARCH,action="act",auto_request=True)
        a.send("/state/risks",risk,201)
        a.send("/state/risks",risk,409)
        assert a.get("/state")["tasks"][0]["content"]["route"]==m["monitor_route"]
    assert len(extra)==17
    all_roles["HEAD"].send("/state/risks",risk,403)
    assert all_roles["HEAD"].get("/state")["tasks"]==[]


def test_quarter(all_roles):
    a=all_roles["DIGITAL"]
    url="/catalogs/indicators/GOV19/values"
    for month in ("04","05","06"):
        for kind,num in (("plan","20"),("fact","15")):
            item=a.send(url,dict(period="2027-"+month,kind=kind,parts={"value":num},evidence_code="Z"),201)
    def tasks():
        return [r for r in a.get("/state")["tasks"] if r["period"]=="2027-Q2"]
    assert len(tasks())==1 and tasks()[0]["content"]["plan"]=="60"
    a.send(url,dict(period="2027-06",kind="fact",parts={"value":"30"},corrects=item["id"],evidence_code="Z2"),201)
    assert len(tasks())==1 and tasks()[0]["content"]["status"]=="resolved"


def run(all_roles,profile):
    finance=all_roles["FINANCE"]
    p=finance.send("/plans",{"profile":profile},201)
    pid=finance.send(f"/plans/{p['id']}/processes",dict(START,profile=profile),202)["process_id"]
    process_service.run_pending()
    return "/processes/"+pid


def test_transport(all_roles):
    f,n=all_roles["FINANCE"],all_roles["NORTH"]
    path=run(all_roles,"transport_v1")
    req=n.get(path)["tasks"][0]
    assert req["sender"]=="TRANSPORT" and req["shortage"]==2
    body=dict(revision=1,reply_to=req["request_id"],fact=dict(territory="NG",unit="trip",
              confirmed_total=10,evidence_code="TR-10",valid_until="2027-04-01T00:00:00Z"))
    n.send(path+"/responses",body,202,key="transport-repeat")
    process_service.run_pending()
    n.send(path+"/responses",body,202,key="transport-repeat")
    data=f.get(path)
    assert [r["chosen"] for r in data["runs"]]==[["A"],["B","C"]]
    assert "TR-10" not in str(data)
    body["fact"]["confirmed_total"]=9
    n.send(path+"/responses",body,202)
    process_service.run_pending()
    assert [r["chosen"] for r in f.get(path)["runs"]]==[["A"],["B","C"],["A"]]


@pytest.mark.parametrize("returned",[True,False])
def test_chambers(all_roles,returned):
    f,n=all_roles["FINANCE"],all_roles["SCIENCE"]
    path=run(all_roles,"state_v1")
    task=n.get(path)["tasks"][0]
    n.send(path+"/responses",dict(revision=1,reply_to=task["request_id"],fact=dict(territory="NG",unit="patient",
           guaranteed=9000,evidence_code="RES-7",valid_until="2027-12-31T23:59:59Z")),202)
    process_service.run_pending()
    data=f.get(path)
    assert [r["chosen"] for r in data["runs"]]==[["A"],["B","D"]]
    url=f"/runs/{data['approval']['run_id']}"
    act=url+"/decisions"
    for seat in ["CONTROL","GOVERNMENT"]: all_roles[seat].send(act,YES,201)
    all_roles["PARLIAMENT"].send(act,YES,403)
    vote=url+"/chambers"
    payload=dict(YES,revision=1)
    before = all_roles["SENATE"]
    before.get(vote,404)
    assert data["approval"]["run_id"] not in [r["run_id"] for r in before.get("/chambers")["items"]]
    all_roles["SENATE"].send(vote,payload,409)
    all_roles["DUMA"].send(vote,payload,201)
    assert all_roles["SENATE"].get(vote)["can_decide"]
    if returned:
        all_roles["SENATE"].send(vote,dict(verdict="returned",reason="Уточнить прогноз",revision=1),201)
        assert f.get(path)["status"]=="returned"
        return
    all_roles["SENATE"].send(vote,payload,201)
    assert f.get(path)["status"]=="limits_approved"
    for seat in ["HEAD","TREASURY"]:all_roles[seat].send(act,YES,201)
    assert f.get(path)["status"]=="execution"


def test_parallel_and_denied(all_roles):
    a,b=all_roles["DIGITAL"],all_roles["ENERGY"]
    rec=a.send("/exchange/requests",{**DIGITAL,"period":"2027-12"},202)
    url="/exchange/requests/"+str(rec["request_id"])+"/reply"
    from tests.test_api_v2 import client, API
    def reply(reason):
        return client.post(API+url,headers={**b.headers,"Idempotency-Key":uuid.uuid4().hex},
             json={"decision":"refuse","expected_version":rec["version"],"reason_code":reason}).status_code
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(reply,["restricted","wrong_period"]))==[202,409]


def test_priority_and_threshold(all_roles):
    finance,n=all_roles["FINANCE"],all_roles["SCIENCE"]
    p={"title":"Сохранить гарантии по здоровью","effective":"2027-01-03"}
    finance.send("/state/priorities",p,403)
    all_roles["PRESIDENT"].send("/state/priorities",p,201)
    path=run(all_roles,"state_v1")
    task=n.get(path)["tasks"][0]
    n.send(path+"/responses",dict(revision=1,reply_to=task["request_id"],fact=dict(territory="NG",unit="patient",
           guaranteed=8999,evidence_code="RES-8",valid_until="2027-12-31T23:59:59Z")),202)
    process_service.run_pending()
    view=finance.get(path)
    assert view["runs"][-1]["chosen"]==["A"]
    priority=finance.get("/plans/"+str(view["plan_id"]))["inputs"]["country_priority"]
    assert priority["title"]==p["title"] and priority["author"]
    assert view["registry_version"]==1


def test_monthly_operational_and_annual_ministry_values(all_roles):
    # Один и тот же человек не становится тремя при сложении трёх месяцев.
    for agency in ("HEALTH","SCIENCE","EDU","LABOUR"):
        a = all_roles[agency]
        m = a.get("/state?period=2027-10")["metric"]
        assert m["period"]=="2027-10" and m["supports_month"]
        url = "/catalogs/indicators/"+m["code"]+"/values"
        for period,quantity in [("2027-10",12),("2027-11",14),("2027-12",15)]:
            parts = ({"groups":[{"code":"GR-01","count":quantity}]} if m["method"]=="unique"
                     else {"value":str(quantity)})
            a.send(url,dict(period=period,kind="fact",parts=parts,evidence_code="TEST-M"),201)
        quarter = a.get("/state?period=2027-Q4")["metric"]
        assert quarter["fact"]==dict(value="15",complete=True,expected=3,present=3)
        assert a.get("/state?period=2027-10")["metric"]["fact"]["value"]=="12"
        a.send(url,dict(period="2027-Q4",kind="fact",parts=parts,evidence_code="TEST-Q"),422)
        annual = a.get("/state?period=2027")["metric"]
        if annual["source_sizes"]["fact"]=="month":
            assert not annual["fact"]["complete"]
            a.send(url,dict(period="2027",kind="fact",parts=parts,evidence_code="TEST-Y"),201)
        assert a.get("/state?period=2027")["metric"]["source_sizes"]["fact"]=="year"


def test_history_and_selection_roles(all_roles):
    seat=all_roles["DIGITAL"]
    assert seat.get("/directory?territory=NORTH")["total"]==3
    assert seat.get("/directory?process_role=selection")["total"]==5
    assert seat.get("/directory/BUILD")["examples"]==["obl-contracts"]
    all_roles["HEAD"].get("/state/decisions",403)
    all_roles["DUMA"].get("/state/decisions",403)
    task=seat.send("/state/risks",dict(period="2027-11",action="observe",auto_request=False),201)
    seat.send("/state/tasks/"+str(task["id"]),dict(explanation="Проверены сроки передачи сведений."),201)
    history=seat.get("/state/decisions")["items"]
    selected=[h for h in history if h["task_id"]==task["id"]]
    assert [h["content"]["status"] for h in selected]==["explained","open"]
    assert selected[0]["previous_status"]=="open"
    assert not any(h["task_id"]==task["id"] for h in all_roles["ENERGY"].get("/state/decisions")["items"])
