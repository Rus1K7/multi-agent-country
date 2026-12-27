"""Сравнение версий и пороги через API и PostgreSQL."""
import pytest

from tests.test_api_v2 import _answer, _start, _start_plan, pytestmark, seats, sql  # noqa: F401
from tests.test_approval import ORDER, _pass, _plan, _run

RISE = [{"object": "credit:D", "field": "index_pct", "value": "16"}]


@pytest.fixture(scope="module")
def pair(seats):  # noqa: F811
    """План и его версия с подорожавшим кредитом подрядчика."""
    plan_id, _, first = _plan(seats)
    seats["FINANCE"].send(f"/plans/{plan_id}", {"revision": 1, "changes": RISE}, 200, "PATCH")
    return plan_id, first, _run(seats, _start_plan(seats, plan_id, 2))


def _compare(seats, plan_id, name="FINANCE", query="", **options):  # noqa: F811
    return seats[name].get(f"/plans/{plan_id}/comparison{query}", **options)


def test_defence_scenario_through_the_api(seats, pair):  # noqa: F811
    plan_id, first, second = pair
    shown = _compare(seats, plan_id)
    assert (shown["base"], shown["other"], shown["signed"]) == (1, 2, None)
    assert [(v["revision"], v["run_id"], v["run"]["chosen"]) for v in shown["versions"]] == [
        (1, first, ["B", "D"]), (2, second, ["B", "C"])]
    assert shown["changes"] == [{"revision": 2, "agency": "FINANCE", "kind": "edit", **RISE[0]}]
    jobs = next(row for row in shown["goals"] if row["goal"] == "jobs")
    assert (jobs["forecast"]["base"], jobs["forecast"]["other"], jobs["title"]) == ("252", "240", "Работающие 90 дней")
    assert all(row["ok"] for row in shown["balance"])
    assert _compare(seats, plan_id, "CONTROL", "?base=1&other=2")["goals"] == shown["goals"]


def test_thresholds_through_the_api(seats, pair):  # noqa: F811
    _, first, _ = pair
    shown = seats["CONTROL"].get(f"/runs/{first}/sensitivity")
    credit = next(row for row in shown["rows"] if row["code"] == "credit")
    assert (credit["subject"], credit["value"], credit["up"]["changes"]) == ("D", "8", "14.83")


@pytest.mark.parametrize("query, field", [
    ("?base=2&other=1", "other"), ("?base=1&other=1", "other"), ("?base=1&other=9", "other"),
    ("?base=9&other=2", "base")])
def test_wrong_versions_are_refused(seats, pair, query, field):  # noqa: F811
    reply = _compare(seats, pair[0], query=query, status=422)
    assert reply["field"] == field


@pytest.mark.parametrize("name", ["HEALTH", "GOVERNMENT", "PARLIAMENT", "TREASURY", "SOUTH"])
def test_others_do_not_see_the_estimates(seats, pair, name):  # noqa: F811
    assert _compare(seats, pair[0], name, status=403)["code"] == "forbidden"
    assert seats[name].get(f"/runs/{pair[1]}/sensitivity", status=403)["code"] == "forbidden"


def test_single_version_and_missing_objects(seats):  # noqa: F811
    plan_id, process_id = _start(seats)
    shown = _compare(seats, plan_id)
    assert (shown["base"], shown["other"]) == (None, None) and shown["versions"][0]["run"]["preliminary"]
    # Предварительный выбор порогов не имеет.
    assert seats["FINANCE"].get(f"/runs/{_run(seats, process_id)}/sensitivity", status=409)["code"] == "not_ready"
    _compare(seats, 999999, status=404)
    seats["FINANCE"].get("/runs/999999/sensitivity", status=404)


def test_agency_values_stay_private(seats):  # noqa: F811
    """Минфин видит, что ведомство обновило сведения, но не сами значения."""
    plan_id, _, _ = _plan(seats)
    name, fact = next((name, fact) for name in ("LABOUR", "EDU", "COURTS", "SCIENCE")
                      for fact in seats[name].get(f"/plans/{plan_id}")["facts"] if fact["editable"])
    field = next(iter(fact["editable"]))
    seats[name].send(f"/plans/{plan_id}", {"revision": 1, "changes": [
        {"object": fact["object"], "field": field, "value": fact["values"][field]}]}, 200, "PATCH")
    _start_plan(seats, plan_id, 2)
    assert _compare(seats, plan_id)["changes"] == [{"revision": 2, "agency": name, "kind": "facts"}]


def test_signed_version_is_the_default_base(seats):  # noqa: F811
    plan_id, _, run_id = _plan(seats)
    _pass(seats, run_id, *ORDER)
    for revision, value in ((1, "12"), (2, "16")):
        seats["FINANCE"].send(f"/plans/{plan_id}", {"revision": revision, "reason": "Подорожал кредит", "changes": [
            {**RISE[0], "value": value}]}, 200, "PATCH")
        _start_plan(seats, plan_id, revision + 1)
    shown = _compare(seats, plan_id)
    assert (shown["signed"], shown["base"], shown["other"]) == (1, 1, 3)
    assert [row["value"] for row in shown["changes"]] == ["12", "16"]
    # Правки самой ранней версии в сравнение не входят: они уже были в ней.
    assert [row["value"] for row in _compare(seats, plan_id, query="?base=2&other=3")["changes"]] == ["16"]
    assert [row["reason"] for row in shown["versions"]] == [None, "Подорожал кредит", "Подорожал кредит"]
