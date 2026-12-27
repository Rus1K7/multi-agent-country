"""Помощь при ЧС: требование, разрешение, выплата (A07) и следующий год."""
from fractions import Fraction as F

import psycopg2
import pytest

from app.model.alpha import commitments
from tests.test_api_v2 import _start_plan, pytestmark, seats, sql  # noqa: F401
from tests.test_approval import ORDER, _no, _pass, _plan, _run

JUNE = "2027-06-30"
CLAIM = {"event": "Паводок на Севере", "due": JUNE, "evidence_code": "Акт 3"}
EXTRA = {"object": "reserve:RESERVE", "field": "extra", "value": {"amount": "6", "basis": "Решение 7", "from": JUNE}}


@pytest.fixture()
def plan(seats):  # noqa: F811
    plan_id, process_id, run_id = _plan(seats)
    _pass(seats, run_id, *ORDER)
    return plan_id, process_id, run_id


def _claim(seats, run_id, amount, status=201, **extra):  # noqa: F811
    return seats["EMERGENCY"].send(f"/runs/{run_id}/claims", {**CLAIM, "amount": amount, **extra}, status)


def _allow(seats, run_id, number, amount, status=201):  # noqa: F811
    return seats["GOVERNMENT"].send(f"/runs/{run_id}/claims/{number}/authority",
                                    {"amount": amount, "basis": "Распоряжение 5"}, status)


def _pay(seats, run_id, number, amount, cash="100", status=201, **extra):  # noqa: F811
    return seats["TREASURY"].send(f"/runs/{run_id}/claims/{number}/payments", {
        "amount": amount, "cash": cash, "paid_on": "2027-06-20", "evidence_code": "ПП-9", **extra}, status)


def _aid(seats, process_id, name="TREASURY"):  # noqa: F811
    return seats[name].get(f"/processes/{process_id}/aid")


def test_sources_accept_claims_in_order():
    assert commitments(F(50), [(F(10), F(0)), (F(20), F(12)), (F(25), F(0))]) == [10, 20, 20]
    # Предел снизили: оплаченное не отбирают, следующему ничего не остаётся.
    assert commitments(F(15), [(F(10), F(0)), (F(20), F(12)), (F(25), F(0))]) == [10, 12, 0]


def test_a07_whole_way(seats, plan):  # noqa: F811
    """Резерв 50, принято 30, оплачено 12, новая заявка 25, касса 15, разрешено 22: выплатить 15, не покрыто 10."""
    _, process_id, run_id = plan
    old, = _aid(seats, process_id)["claims"]
    assert (old["number"], old["amount"], old["authority"], old["state"]) == (0, "10", "10", "ready")
    assert _claim(seats, run_id, "20", event="Пожар на складе")["number"] == 1
    _allow(seats, run_id, 1, "20")
    _pay(seats, run_id, 1, "12")
    assert _claim(seats, run_id, "25")["number"] == 2
    assert _aid(seats, process_id)["claims"][2]["state"] == "waiting"
    assert _pay(seats, run_id, 2, "1", status=409)["message"].startswith("Сейчас можно выплатить 0 млн: столько разрешило")
    _allow(seats, run_id, 2, "22")
    shown = seats["TREASURY"].get(f"/runs/{run_id}/claims/2/payable?cash=15")
    assert shown == {"left": "38", "free": "20", "authority": "22", "payable": "15", "uncovered": "10",
                     "reason": "столько свободно на счёте"}
    refusal = _pay(seats, run_id, 2, "15.01", cash="15", status=409)
    assert refusal["code"] == "over_limit" and "15 млн" in refusal["message"] and "Не покрыто 10 млн" in refusal["message"]
    _pay(seats, run_id, 2, "15", cash="15")
    # Деньги появились, но резерв уже почти обещан: осталось 5, а не 7 по разрешению.
    assert seats["TREASURY"].get(f"/runs/{run_id}/claims/2/payable?cash=100")["payable"] == "5"
    view = _aid(seats, process_id, "EMERGENCY")
    assert view["sources"] == [{"code": "RESERVE", "title": "Чрезвычайный фонд", "limit": "50", "accepted": "50",
                                "paid": "27", "free": "0"}]
    assert [(c["accepted"], c["paid"], c["uncovered"]) for c in view["claims"]] == [
        ("10", "0", "0"), ("20", "12", "0"), ("20", "15", "5")]
    # Прежние требования и чужая оставшаяся часть новой заявкой не заняты.
    _pay(seats, run_id, 0, "10")
    _pay(seats, run_id, 1, "8")


def test_insurer_paid_part_of_the_claim(seats, plan):  # noqa: F811
    """Страховщик заплатил пострадавшему сам: требование уменьшают, доход казны не появляется."""
    _, process_id, run_id = plan
    _claim(seats, run_id, "25")
    _allow(seats, run_id, 1, "25")
    _pay(seats, run_id, 1, "9")
    first = _aid(seats, process_id)["claims"][1]["id"]
    assert _claim(seats, run_id, "8", corrects=first, status=409)["code"] == "already_paid"
    assert _claim(seats, run_id, "15", corrects=first)["number"] == 1
    assert _claim(seats, run_id, "14", corrects=first, status=409)["code"] == "already_corrected"
    claim = _aid(seats, process_id)["claims"][1]
    assert (claim["amount"], claim["paid"], claim["payable"], claim["authority"]) == ("15", "9", "6", "25")


def test_wrong_payment_is_corrected(seats, plan):  # noqa: F811
    _, process_id, run_id = plan
    _claim(seats, run_id, "25")
    _allow(seats, run_id, 1, "20")
    _pay(seats, run_id, 1, "20")
    first = _aid(seats, process_id)["payments"][0]["id"]
    assert _pay(seats, run_id, 1, "21", corrects=first, status=409)["code"] == "over_limit"
    _pay(seats, run_id, 1, "12", corrects=first)
    _pay(seats, run_id, 0, "1", corrects=first, status=422)  # другое требование
    view = _aid(seats, process_id)
    assert view["claims"][1]["paid"] == "12"
    assert [(p["amount"], p["effective"]) for p in view["payments"]] == [("12", True), ("20", False)]


def test_authority_is_cumulative(seats, plan):  # noqa: F811
    """Разрешено 10 всего. После выплаты 6 остаётся 4, новое решение поднимает общий предел."""
    _, _, run_id = plan
    _claim(seats, run_id, "25")
    _allow(seats, run_id, 1, "10")
    _pay(seats, run_id, 1, "6")
    shown = seats["TREASURY"].get(f"/runs/{run_id}/claims/1/payable?cash=100")
    assert (shown["authority"], shown["payable"], shown["reason"]) == ("4", "4", "столько разрешило Правительство")
    _allow(seats, run_id, 1, "5", 422)  # меньше уже выплаченного
    _allow(seats, run_id, 1, "15")
    assert _pay(seats, run_id, 1, "9.01", status=409)["code"] == "over_limit"
    _pay(seats, run_id, 1, "9")


def test_extra_aid_has_its_own_limit(seats):  # noqa: F811
    """Доп ведут отдельно: требование делят между источниками без пересечения."""
    _, process_id, run_id = _plan(seats, [EXTRA])
    _pass(seats, run_id, *ORDER)
    assert _claim(seats, run_id, "5", source="AID", due="2027-03-31", status=422)["field"] == "due"
    _claim(seats, run_id, "40")
    _claim(seats, run_id, "8", source="AID")
    for number, amount in ((1, "40"), (2, "8")):
        _allow(seats, run_id, number, amount)
    assert seats["TREASURY"].get(f"/runs/{run_id}/claims/2/payable?cash=100")["payable"] == "6"
    assert [(s["code"], s["free"]) for s in _aid(seats, process_id)["sources"]] == [("RESERVE", "0"), ("AID", "0")]


def test_everyone_does_only_their_part(seats, plan):  # noqa: F811
    _, process_id, run_id = plan
    _claim(seats, run_id, "5", source="AID", status=409)  # помощь сверх резерва не утверждена
    _claim(seats, run_id, "0", status=422)
    _claim(seats, run_id, "5")
    body = {**CLAIM, "amount": "5"}
    for name in ("TREASURY", "GOVERNMENT", "FINANCE", "HEALTH"):
        seats[name].send(f"/runs/{run_id}/claims", body, 403)
    for name in ("EMERGENCY", "TREASURY", "PARLIAMENT"):
        seats[name].send(f"/runs/{run_id}/claims/1/authority", {"amount": "5", "basis": "Р"}, 403)
    pay = {"amount": "1", "cash": "9", "paid_on": "2027-06-20", "evidence_code": "ПП"}
    for name in ("EMERGENCY", "GOVERNMENT", "FINANCE"):
        seats[name].send(f"/runs/{run_id}/claims/1/payments", pay, 403)
        seats[name].get(f"/runs/{run_id}/claims/1/payable?cash=1", 403)
    seats["HEALTH"].get(f"/processes/{process_id}/aid", 403)
    _allow(seats, run_id, 1, "6", 422)
    _allow(seats, run_id, 0, "6", 409)
    _allow(seats, run_id, 7, "6", 404)
    seats["TREASURY"].get(f"/runs/{run_id}/claims/1/payable?cash=много", 422)
    assert [_aid(seats, process_id, name)["can"] for name in ("EMERGENCY", "GOVERNMENT", "TREASURY", "FINANCE")] == [
        "claim", "authorize", "pay", None]
    journal = seats["EMERGENCY"].get(f"/processes/{process_id}/events")["items"]
    assert [(x["step"], x["number"]) for x in journal if x["kind"] == "aid"] == [("claimed", 1)]


def test_aid_needs_a_signed_and_opened_plan(seats):  # noqa: F811
    _, process_id, run_id = _plan(seats)
    assert _aid(seats, process_id) == {"signed": False}
    assert _claim(seats, run_id, "5", status=409)["code"] == "not_signed"
    _pass(seats, run_id, *ORDER[:4])
    assert _aid(seats, process_id)["can"] is None
    assert _pay(seats, run_id, 0, "5", status=409)["code"] == "not_open"


def test_new_version_cannot_take_the_aid_back(seats, plan):  # noqa: F811
    plan_id, _, run_id = plan
    _claim(seats, run_id, "40")
    _allow(seats, run_id, 1, "40")
    _pay(seats, run_id, 1, "5")
    seats["FINANCE"].send(f"/plans/{plan_id}", {"revision": 1, "reason": "Снизить резерв", "changes": [
        {"object": "reserve:RESERVE", "field": "coverage_pct", "value": "60"}]}, 200, "PATCH")
    process_id = _start_plan(seats, plan_id, 2)
    latest = _run(seats, process_id)
    failed, = [row for row in seats["CONTROL"].get(f"/runs/{latest}/control")["checks"] if not row["ok"]]
    assert failed["code"] == "aid" and _no(seats, "CONTROL", latest, 409) == "control_failed"
    # Если резерв прежний, требование и выплата переходят в новую роспись.
    seats["FINANCE"].send(f"/plans/{plan_id}", {"revision": 2, "reason": "Вернуть резерв", "changes": [
        {"object": "reserve:RESERVE", "field": "coverage_pct", "value": "80"}]}, 200, "PATCH")
    process_id = _start_plan(seats, plan_id, 3)
    latest = _run(seats, process_id)
    _pass(seats, latest, *ORDER)
    assert _aid(seats, process_id)["claims"][1]["paid"] == "5"
    assert _pay(seats, run_id, 1, "1", status=409)["code"] == "revision_conflict"
    _pay(seats, latest, 1, "35")


def test_aid_reaches_the_next_year_and_the_protocol(seats, plan):  # noqa: F811
    plan_id, _, run_id = plan
    _claim(seats, run_id, "20")
    _allow(seats, run_id, 1, "20")
    _pay(seats, run_id, 1, "12")
    shown = seats["FINANCE"].send(f"/plans/{plan_id}/next-year", {"increments": []}, 200)
    # (18): помощь списана со счёта. (4): непогашенные 10 + 8 станут прежними требованиями.
    assert (shown["balance"]["paid"], shown["claims"]) == ("12", "18")
    protocol = seats["FINANCE"].get(f"/runs/{run_id}/export?format=json")
    aid = next(s for s in protocol["sections"] if s["code"] == "aid")
    assert aid["rows"][1] == ["Паводок на Севере", "Чрезвычайный фонд", "30.06.2027", "20", "20", "20", "12", "0"]


def test_aid_history_is_locked(seats, plan):  # noqa: F811
    _, _, run_id = plan
    _claim(seats, run_id, "5")
    _allow(seats, run_id, 1, "5")
    _pay(seats, run_id, 1, "5")
    for table in ("aid_claims", "aid_authorities", "aid_payments"):
        for query in (f"UPDATE {table} SET amount = 0", f"DELETE FROM {table}"):
            with pytest.raises(psycopg2.errors.RaiseException):
                sql(query)
