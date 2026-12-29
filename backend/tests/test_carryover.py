"""M29. Проект следующего бюджета и его версии в PostgreSQL."""
import uuid

import psycopg2
import pytest

from tests.test_api_v2 import pytestmark, seats, sql  # noqa: F401
from tests.test_execution import _pay, plan  # noqa: F401

ROW = {"project": "B", "article": "T04", "expected": "8", "included": "5"}


def _preview(finance, path, rows=None):
    body = {"increments": [ROW] if rows is None else rows}
    shown = finance.send(path, body, 200)
    return dict(body, preview_id=shown["preview_id"], based_on=shown["based_on"])


def test_transfer_builds_one_draft_and_preserves_history(seats, plan):
    plan_id, _, run_id = plan
    finance = seats["FINANCE"]
    path = f"/plans/{plan_id}/next-year"
    url = path + "/draft"
    _pay(seats, run_id, "B", "28.35")
    assert finance.get(url) == {"draft": None}
    first = _preview(finance, path)
    assert finance.get(url) == {"draft": None}
    key = uuid.uuid4().hex
    budget = finance.send(url, first, 201, key=key)
    assert finance.send(url, first, 201, key=key) == budget
    assert finance.send(url, first, 200) == budget
    assert finance.get(url)["draft"] == budget
    assert (budget["version"], budget["source_run_id"], budget["status"]) == (1, run_id, "draft")
    inputs = budget["inputs"]
    assert inputs["year"] == 2028 and inputs["income"]["total"] == "9853"
    assert inputs["obligations"]["B"]["amount"] == "28.35"
    assert inputs["obligations"]["D"]["amount"] == "46.2"
    assert inputs["excluded_projects"] == ["B", "D"] and inputs["projects"] == {}
    assert inputs["opening_balance"] is None and len(budget["balance"]["missing"]) == 4
    assert finance.get(f"/plans/{plan_id}")["year"] == 2027
    # Завершили договор и внесли все движения по счетам.
    _pay(seats, run_id, "B", "28.35", due="2027-12-31")
    for code, amount in (("INCOME", "9850"), ("FUND", "20"), ("BORROWING", "80"), ("CONTRIBUTION", "30")):
        _pay(seats, run_id, code, amount, due="2027-12-31", kind="flow")
    assert finance.send(url, first, 409)["code"] == "stale_preview"
    second = _preview(finance, path)
    other_tab = _preview(finance, path, [])
    updated = finance.send(url, second, 201)
    assert updated["version"] == 2 and updated["inputs"]["opening_balance"] == "9943.3"
    assert "B" not in updated["inputs"]["obligations"]
    assert "B" in updated["inputs"]["excluded_projects"]
    assert finance.send(url, other_tab, 409)["code"] == "revision_conflict"
    assert finance.get(url)["draft"] == updated
    assert finance.get(url + "?version=1")["draft"] == budget
    finance.get(url + "?version=3", 404)
    with pytest.raises(psycopg2.errors.RaiseException):
        sql("DELETE FROM carryover_versions WHERE source_plan_id = %s", plan_id)


def test_no_made_up_projects_and_no_double_increment(seats, plan):
    path, finance = f"/plans/{plan[0]}/next-year", seats["FINANCE"]
    finance.send(path, {"increments": [dict(ROW, project="A")]}, 422)
    finance.send(path, {"increments": [ROW, dict(ROW, project=" b ", article=" t04")]}, 422)
    body = _preview(finance, path)
    for agency in ("CONTROL", "TREASURY", "SCIENCE"):
        seats[agency].get(path + "/draft", 403)
        seats[agency].send(path + "/draft", body, 403)
    seats["HEAD"].send(path + "/draft", body, 403)
    finance.send(path + "/draft", dict(body, obligations=[]), 422)
    assert finance.get(path + "/draft") == {"draft": None}


def test_unsigned_plan_has_no_carryover(seats):
    finance = seats["FINANCE"]
    pending = finance.send("/plans", {}, 201)["id"]
    path = f"/plans/{pending}/next-year"
    finance.send(path, {}, 409)
    finance.send(path + "/draft", {"based_on": 0, "preview_id": "0" * 64}, 409)
