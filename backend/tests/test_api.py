"""Интеграционные проверки API с PostgreSQL (нужен запущенный сервис db)."""
import copy
import threading
import uuid

import pytest
from fastapi.testclient import TestClient

from app.dao import health
from app.main import app
from app.services import auth_service, run_service

pytestmark = pytest.mark.skipif(not health(), reason="PostgreSQL недоступна (docker compose up -d db)")

client = TestClient(app)


@pytest.fixture(scope="module", autouse=True)
def signed_in():
    """Старые маршруты открыты только Минфину."""
    password = uuid.uuid4().hex
    auth_service.ensure_demo_users(password)
    reply = client.post("/api/v2/sessions", json={"login": "minfin", "password": password})
    client.headers["Authorization"] = f"Bearer {reply.json()['token']}"


def _create(name, example="budget", year=2027):
    response = client.post("/api/plans", json={"year": year, "example": example, "name": name})
    assert response.status_code == 201, response.text
    return response.json()


def _save(plan, revision=None):
    body = copy.deepcopy(plan)
    body.pop("id", None)
    if revision is not None:
        body["revision"] = revision
    response = client.put(f"/api/plans/{plan['id']}", json=body)
    return response


def _run(plan_id, revision, codes):
    return client.post(f"/api/plans/{plan_id}/runs",
                       json={"revision": revision, "scenario_codes": codes})


def test_rate_history_flow():
    plan = _create("rate-flow")
    plan["selectedScenarios"] = ["S1"]
    response = _save(plan)
    assert response.status_code == 200
    revision = response.json()["revision"]

    response = _run(plan["id"], revision, ["S1"])
    assert response.status_code == 201, response.text
    run_8 = response.json()
    assert run_8["limits"] == {"S1": "150"}
    assert run_8["alpha"]["S1"]["interest"] == "10"
    assert run_8["alpha"]["S1"]["obligations"] == "9800"

    stored = client.get(f"/api/plans/{plan['id']}").json()
    for scenario in stored["scenarios"]:
        if scenario["code"] == "S1":
            scenario["ratePct"] = "10"
    response = _save(stored)
    assert response.status_code == 200
    revision_10 = response.json()["revision"]
    assert revision_10 == revision + 1

    response = _run(plan["id"], revision_10, ["S1"])
    assert response.status_code == 201
    run_10 = response.json()
    assert run_10["limits"] == {"S1": "148"}
    assert run_10["alpha"]["S1"]["interest"] == "12"
    assert run_10["alpha"]["S1"]["obligations"] == "9802"

    stale = _run(plan["id"], revision, ["S1"])
    assert stale.status_code == 409

    old = client.get(f"/api/runs/{run_8['run_id']}").json()
    assert old["snapshot"]["scenarios"][0]["ratePct"] == "8"
    assert old["limits"] == {"S1": "150"}

    history = client.get(f"/api/plans/{plan['id']}/runs").json()
    assert len(history["items"]) == 2


def test_budget_copy_and_switch_b():
    plan = _create("budget-flow")
    response = _save(plan)
    revision = response.json()["revision"]
    response = _run(plan["id"], revision, ["S1", "S2", "S3", "S4"])
    assert response.status_code == 201, response.text
    result = response.json()
    assert result["limits"] == {"S1": "150", "S2": "148", "S3": "129", "S4": "109"}
    assert result["commonLimit"] == "109"
    assert result["selected"] == ["A"]
    assert result["worstEffect"] == "8"
    assert result["worstScenario"] == "S4"
    assert result["balances"]["S1"] == "80"
    assert result["balances"]["S4"] == "39"

    response = client.post(f"/api/runs/{result['run_id']}/copy", json={})
    assert response.status_code == 201
    copy_plan = response.json()
    assert copy_plan["id"] != plan["id"]
    assert copy_plan["revision"] == 1

    for project in copy_plan["projects"]:
        if project["code"] == "B":
            project["forecasts"]["S4"]["grossBenefit"] = "70"
    response = _save(copy_plan)
    assert response.status_code == 200
    response = _run(copy_plan["id"], response.json()["revision"], ["S1", "S2", "S3", "S4"])
    assert response.status_code == 201, response.text
    updated = response.json()
    assert updated["selected"] == ["B"]
    assert updated["worstEffect"] == "10"

    original = client.get(f"/api/runs/{result['run_id']}").json()
    assert original["selected"] == ["A"]


def test_minimum_103_and_hours_5():
    plan = _create("minimum-103")
    plan["service"]["minimum"] = "103"
    revision = _save(plan).json()["revision"]
    result = _run(plan["id"], revision, ["S1", "S2", "S3", "S4"]).json()
    assert result["status"] == "no_feasible_plan"
    assert result["selected"] == []

    plan = _create("hours-5")
    plan["resource"]["total"] = "5"
    revision = _save(plan).json()["revision"]
    result = _run(plan["id"], revision, ["S1", "S2", "S3", "S4"]).json()
    assert result["status"] == "ok"
    assert result["selected"] == ["B"]
    assert result["worstEffect"] == "5"


def test_cash_ok_and_gap():
    plan = _create("cash-flow", example="cash")
    revision = _save(plan).json()["revision"]
    result = _run(plan["id"], revision, ["S1"]).json()
    assert result["status"] == "ok"
    assert result["cash"]["flexibleApproved"] == ["0", "30", "30"]
    assert result["cash"]["cumulativePayments"] == ["30", "90", "190"]

    plan = _create("cash-gap", example="cash")
    plan["cash"]["cumulativeAvailable"][1] = "55"
    revision = _save(plan).json()["revision"]
    result = _run(plan["id"], revision, ["S1"])
    assert result.status_code == 201
    result = result.json()
    assert result["status"] == "cash_gap"
    assert result["gap"]["date"] == "2027-06-30"
    assert result["gap"]["required"] == "60"
    assert result["gap"]["available"] == "55"
    assert result["gap"]["gap"] == "5"


def test_missing_value_and_404():
    plan = _create("missing-value")
    plan["projects"][0]["forecasts"]["S4"]["grossBenefit"] = ""
    response = _save(plan)
    assert response.status_code == 422
    errors = response.json()["errors"]
    assert errors[0]["path"] == "projects.0.gross_benefit.S4"
    stored = client.get(f"/api/plans/{plan['id']}").json()
    assert stored["revision"] == plan["revision"]
    assert stored["projects"][0]["forecasts"]["S4"]["grossBenefit"] == "78"
    revision = stored["revision"]
    assert _run(plan["id"], revision, ["S1", "S2", "S3", "S4"]).status_code == 201
    history = client.get(f"/api/plans/{plan['id']}/runs").json()
    assert len(history["items"]) == 1

    assert client.get("/api/plans/99999999").status_code == 404
    assert client.get("/api/runs/99999999").status_code == 404


def test_fact_forecast_and_deviation():
    plan = _create("fact-flow")
    revision = _save(plan).json()["revision"]
    result = _run(plan["id"], revision, ["S1", "S2", "S3", "S4"]).json()
    run_id = result["run_id"]

    response = client.post(f"/api/runs/{run_id}/facts", json={
        "indicator": "service",
        "scenario": "S1",
        "territory": "Северная провинция",
        "date": "2028-06-30",
        "value": "99",
        "source": "Реестр медицинских наблюдений",
    })
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["forecast"] == "102"
    assert body["fact"] == "99"
    assert body["deviation"] == "-3"

    stored = client.get(f"/api/runs/{run_id}").json()
    assert len(stored["facts"]) == 1
    fact = stored["facts"][0]
    assert fact["forecast"] == "102"
    assert fact["value"] == "99"
    assert fact["deviation"] == "-3"
    assert stored["selected"] == ["A"]


def test_concurrent_edit_returns_409_and_model_failure_rolls_back():
    plan = _create("concurrency")
    body = copy.deepcopy(plan)
    body.pop("id")
    results = []

    def edit(marker):
        payload = copy.deepcopy(body)
        payload["name"] = f"edit-{marker}"
        response = client.put(f"/api/plans/{plan['id']}", json=payload)
        results.append(response.status_code)

    threads = [threading.Thread(target=edit, args=(index,)) for index in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(results) == [200, 409]

    stored = client.get(f"/api/plans/{plan['id']}").json()
    revision = stored["revision"]
    original = run_service.calculate
    run_service.calculate = lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError("boom"))
    try:
        response = _run(plan["id"], revision, ["S1"])
        assert response.status_code == 500
    finally:
        run_service.calculate = original
    assert client.get(f"/api/plans/{plan['id']}/runs").json()["items"] == []
    retry = _run(plan["id"], revision, ["S1"])
    assert retry.status_code == 201


def test_repeated_obligation_code_returns_422_and_keeps_plan():
    plan = _create("duplicate-obligation")
    broken = copy.deepcopy(plan)
    broken["obligations"].append(copy.deepcopy(broken["obligations"][0]))
    response = _save(broken)
    assert response.status_code == 422, response.text
    assert response.json()["errors"][0]["path"] == f"obligations.{len(plan['obligations'])}.id"
    assert client.get(f"/api/plans/{plan['id']}").json()["revision"] == plan["revision"]


def test_lost_payment_does_not_create_run():
    plan = _create("lost-payment", example="cash")
    plan["obligations"][0]["schedule"][1]["date"] = "2027-06-29"
    revision = _save(plan).json()["revision"]
    response = _run(plan["id"], revision, ["S1"])
    assert response.status_code == 422, response.text
    assert response.json()["errors"][0]["path"] == "obligations.0.schedule.1.date"
    assert client.get(f"/api/plans/{plan['id']}/runs").json()["items"] == []


def test_legacy_scenario_terms_survive_save_calculation_and_copy():
    plan = _create("separate-terms")
    plan["discountRate"] = "0.04"
    plan["resource"]["emergencyUsed"] = "3"
    s2 = plan["scenarios"][1]
    s2["incomes"][0]["amount"] = "6815"
    s2["incomes"][1]["collectionPct"] = "90"
    s2["newLoans"] = "81"
    response = _save(plan)
    assert response.status_code == 200, response.text
    result = _run(plan["id"], response.json()["revision"], ["S2", "S1", "S3", "S4"])
    assert result.status_code == 201, result.text
    run = result.json()
    assert run["limits"] == {"S1": "150", "S2": "144", "S3": "129", "S4": "109"}
    assert run["selected"] == ["B"]
    assert run["worstEffect"] == run["effectByScenario"]["S4"] == "2.5"
    new = client.post(f"/api/runs/{run['run_id']}/copy", json={}).json()
    assert new["discountRate"] == "0.04"
    assert new["resource"]["emergencyUsed"] == "3"


def test_reopen_saved_draft_by_revision_without_running_it():
    plan = _create("draft-history")
    endpoint = f"/api/plans/{plan['id']}"
    assert _save({**plan, "name": "new-draft", "discountRate": "0.05"}).status_code == 200
    assert client.get(endpoint + "?revision=1").json() == plan
    current = client.get(endpoint).json()
    assert current == client.get(endpoint + "?revision=2").json()
    assert current["name"] == "new-draft" and current["discountRate"] == "0.05"
    assert [p["id"] for p in current["projects"]] == [p["id"] for p in plan["projects"]]
    assert client.get(endpoint + "?revision=3").status_code == 404
