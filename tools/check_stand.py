"""Приёмка на чистом стенде. Создаёт учебные данные только в специально поднятом тестовом проекте."""
import json
from contextlib import closing
import math
import os
import platform
import statistics
import time
import uuid
from datetime import datetime, timedelta

import httpx

PASSWORD = os.environ.get("DEMO_PASSWORD", "nordgard")
BASE = os.environ.get("TEST_API", "http://frontend/api/v2/")


def post(client, route, data):
    return client.post(route, json=data, headers={"Idempotency-Key": uuid.uuid4().hex}).raise_for_status().json()


def get(client, route):
    return client.get(route).raise_for_status().json()


def seat(name):
    client = httpx.Client(base_url=BASE, trust_env=False, timeout=30)
    token = post(client, "sessions", {"login": name, "password": PASSWORD})["token"]
    client.headers["Authorization"] = "Bearer " + token
    return closing(client)


def wait_for(client, route, count):
    end = time.monotonic() + 35
    while time.monotonic() < end:
        state = get(client, route)
        if not state["busy"] and len(state["runs"]) >= count:
            return state
        time.sleep(0.055)
    raise RuntimeError("Превышено время ожидания расчёта " + route)


def smoke():
    with seat("org_digital") as a, seat("org_energy") as b:
        roster = get(a,"directory?limit=500")["items"]
        assert len(roster)==98 and sum(o["kind"]=="ministry" for o in roster)==21
        assert len(get(a,"seats")["items"])==99
        desk = get(a, "state")
        due = datetime.fromisoformat(desk["now"]) + timedelta(days=1)
        ticket = post(a,"exchange/requests",dict(period="2027-03",route_id="R061",territory="NG",
                      due_at=due.isoformat(),profile_version=desk["version"]))
        path = "exchange/requests/" + str(ticket["request_id"])
        assert get(b,path)["state"]=="waiting"
        now = datetime.fromisoformat(get(b,"state")["now"])
        report = post(b,"status-reports",dict(period="2027-03",territory="NG",topic="STAT-ENERGY",
                      status="ready",as_of=now.isoformat(),valid_until=(now+timedelta(days=2)).isoformat(),
                      expected_version=0,evidence_ref="PRIVATE-REF"))
        post(b,path+"/reply",dict(decision="confirm",report_id=report["id"],expected_version=ticket["version"]))
        response = get(a,path)
        assert response["answer"]["status"]=="ready" and "PRIVATE-REF" not in str(response)
        assert response["history"][-1]["reply_to"]==response["history"][0]["event_id"]
        print("98 организаций, 99 входов, 21 министерство, обмен R061 в двух сеансах пройден.")


def benchmark(finance, mode, owner, fact, winner):
    samples = []
    with seat(owner) as agency:
        for i in range(30):
            plan=post(finance,"plans",dict(profile=mode))["id"]
            start=time.perf_counter()
            pid=post(finance,f"plans/{plan}/processes",dict(profile=mode,revision=1,
                     scenario_codes=["S0","S1","S2","S3"],knowledge_version=5))["process_id"]
            url="processes/"+pid
            wait_for(finance,url,1)
            first=time.perf_counter()-start
            task=get(agency,url)["tasks"][0]
            start=time.perf_counter()
            post(agency,url+"/responses",dict(revision=1,reply_to=task["request_id"],
                 fact=dict(fact,evidence_code="DEMO-CHK",territory="NG")))
            res=wait_for(finance,url,2)
            second=time.perf_counter()-start
            assert [x["chosen"] for x in res["runs"]]==[["A"],winner]
            samples.append([first,second,first+second])
            print(json.dumps(dict(profile=mode,run=i+1,process_id=pid,seconds=samples[-1])))
    for label,seq in zip(("Первый расчёт","Повторный расчёт","Сумма"),zip(*samples)):
        print(f"{mode} / {label} / медиана {statistics.median(seq):.3f} с / "
              f"P95 {sorted(seq)[math.ceil(len(seq)*.95)-1]:.3f} с / максимум {max(seq):.3f} с")


if __name__=="__main__":
    print(platform.platform(),platform.machine(),platform.python_version())
    smoke()
    with seat("minfin") as finance:
        benchmark(finance,"state_v1","minnauki",dict(guaranteed=9000,unit="patient",
                  valid_until="2027-12-31T23:59:59Z"),["B","D"])
        benchmark(finance,"transport_v1","sever",dict(confirmed_total=10,unit="trip",
                  valid_until="2027-04-01T00:00:00Z"),["B","C"])
