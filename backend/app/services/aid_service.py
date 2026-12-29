"""Помощь при ЧС: требование, разрешение, выплата. Формулы (4а), (4б) и (15).

Служба ЧС подтверждает требование, Правительство разрешает сумму, Казначейство платит не больше
свободного остатка источника, разрешения и денег на счёте. Непокрытая часть остаётся в реестре."""
from fractions import Fraction

from ..dao import aid_dao, processes_dao
from ..dao.database import snapshot
from ..errors import ApiError
from ..model.alpha import aid_payment, commitments
from ..model.portfolio import text
from .approval_service import READERS
from .execution_service import _active, _check_correction, _show, _signed_run
from .process_service import _visible_process, idempotent

SOURCES = {"RESERVE": "Чрезвычайный фонд", "AID": "Помощь сверх резерва"}
OLD = 0  # прежние требования: они уже внутри резерва и оплачиваются первыми
LIMITS = {"need": "столько осталось заплатить по требованию", "free": "столько свободно в источнике",
          "cash": "столько свободно на счёте", "authority": "столько разрешило Правительство"}
ZERO = Fraction(0)


def register(conn, plan_id, run):
    """Источники и требования с расчётом (4а). Разрешения и касса сюда ещё не входят."""
    budget, reserve = run["snapshot"].get("budget") or {}, run["snapshot"].get("reserve") or {}
    limits = {"RESERVE": min((Fraction(row["reserve"]) for row in budget.values()), default=ZERO),
              "AID": min((Fraction(row["extra"]) for row in budget.values()), default=ZERO)}
    rows = aid_dao.claims(conn, plan_id)
    old = Fraction(reserve.get("old_claims") or 0)
    if old:
        rows.insert(0, {"id": None, "number": OLD, "source": "RESERVE", "event": "Требования по прежним событиям",
                        "amount": old, "due": None, "evidence": None, "created_at": None, "corrects": None})
    paid, allowed = {}, aid_dao.authorities(conn, plan_id)
    for row in aid_dao.payments(conn, plan_id):
        if row["effective"]:
            paid[row["number"]] = paid.get(row["number"], ZERO) + Fraction(row["amount"])
    claims = []
    for source, limit in limits.items():
        own = [row for row in rows if row["source"] == source]
        accepted = commitments(limit, [(Fraction(r["amount"]), paid.get(r["number"], ZERO)) for r in own])
        claims += [{**row, "amount": Fraction(row["amount"]), "paid": paid.get(row["number"], ZERO), "accepted": part,
                    # Прежние обязательства разрешены раньше, вместе с резервом.
                    "authority": Fraction(row["amount"]) if row["number"] == OLD else
                    Fraction(allowed[row["number"]]["amount"]) if row["number"] in allowed else None,
                    "basis": allowed.get(row["number"], {}).get("basis")} for row, part in zip(own, accepted)]
    return limits, claims


def payable(limits, claims, claim, cash=None):
    """(4а), (4б) для одного требования. Без cash касса ещё не проверена."""
    others = [c for c in claims if c["source"] == claim["source"] and c["number"] != claim["number"]]
    need = claim["amount"] - claim["paid"]
    left = (claim["authority"] or ZERO) - claim["paid"]
    found = aid_payment(
        # Уже оплаченное по этому же требованию уменьшило источник.
        reserve=limits[claim["source"]] - claim["paid"], accepted=sum((c["accepted"] for c in others), ZERO),
        paid=sum((c["paid"] for c in others), ZERO), need=need, cash=need if cash is None else cash, authority=left)
    bounds = {"need": need, "free": found["free"], "authority": left, **({} if cash is None else {"cash": cash})}
    return {**found, "need": need, "authority": left, "bound": min(bounds, key=lambda k: max(ZERO, bounds[k]))}


def _find(claims, number):
    claim = next((c for c in claims if c["number"] == number), None)
    if claim is None:
        raise ApiError(404, "not_found", None, "Такого требования нет.")
    return claim


def _only(user, agency, message):
    if user["agency"] != agency:
        raise ApiError(403, "forbidden", None, message)


def _log(conn, process, user, step, number):
    process._log("aid", agency=user["agency"], recipient=process.coordinator, step=step, number=number)
    processes_dao.save(conn, process)


# ----- действия -----

def add_claim(user, key, run_id, body):
    _only(user, "EMERGENCY", "Требования о помощи вносит Служба ЧС.")
    amount = Fraction(body["amount"])

    def work(conn):
        run, process, allocation = _signed_run(conn, run_id, lock=True)
        _active(allocation)
        _check_correction(conn, "aid_claims", body, {"plan_id": process.plan_id, "source": body["source"]})
        limits, claims = register(conn, process.plan_id, run)
        if body["corrects"] is None:
            number = aid_dao.next_number(conn, process.plan_id)
            if not amount:
                raise ApiError(422, "invalid_request", "amount", "Укажите сумму больше нуля.")
        else:
            known = next(c for c in claims if c["id"] == body["corrects"])
            number = known["number"]
            if amount < known["paid"]:
                raise ApiError(409, "already_paid", "amount",
                               f"По требованию уже выплачено {_show(known['paid'])} млн, меньше указать нельзя.")
        if body["source"] == "AID" and not limits["AID"]:
            raise ApiError(409, "no_source", "source", "Помощь сверх резерва в этом плане не утверждена.")
        if body["source"] == "AID":
            start = process.inputs["budget"]["policy"]["reserve"]["extra"]["from"]
            if body["due"] < start:
                raise ApiError(422, "invalid_request", "due", "Деньги на помощь сверх резерва держат с "
                               f"{'.'.join(reversed(start.split('-')))}.")
        aid_dao.insert(conn, "aid_claims", plan_id=process.plan_id, number=number, allocation_id=allocation["id"],
                       source=body["source"], event=body["event"].strip(), amount=body["amount"], due=body["due"],
                       evidence=body["evidence_code"], corrects=body["corrects"], author_id=user["id"])
        _log(conn, process, user, "claimed", number)
        return 201, {"number": number}
    return idempotent(user, key, f"runs.claim:{run_id}", body, work)


def authorize(user, key, run_id, number, body):
    _only(user, "GOVERNMENT", "Выплату помощи разрешает Правительство.")
    amount = Fraction(body["amount"])

    def work(conn):
        run, process, allocation = _signed_run(conn, run_id, lock=True)
        _active(allocation)
        claim = _find(register(conn, process.plan_id, run)[1], number)
        if number == OLD:
            raise ApiError(409, "already_decided", None, "Прежние требования разрешены вместе с резервом.")
        if not claim["paid"] <= amount <= claim["amount"]:
            raise ApiError(422, "invalid_request", "amount",
                           f"Разрешение — от {_show(claim['paid'])} (уже выплачено) до {_show(claim['amount'])} млн.")
        aid_dao.insert(conn, "aid_authorities", plan_id=process.plan_id, number=number, amount=body["amount"],
                       basis=body["basis"], author_id=user["id"])
        _log(conn, process, user, "authorized", number)
        return 201, {"number": number}
    return idempotent(user, key, f"runs.authorize:{run_id}:{number}", body, work)


def pay(user, key, run_id, number, body):
    _only(user, "TREASURY", "Платежи вносит Казначейство.")
    amount, cash = Fraction(body["amount"]), Fraction(body["cash"])

    def work(conn):
        run, process, allocation = _signed_run(conn, run_id, lock=True)
        _active(allocation)
        if allocation["opened_at"] is None:
            raise ApiError(409, "not_open", None, "Финансирование ещё не открыто.")
        _check_correction(conn, "aid_payments", body, {"plan_id": process.plan_id, "number": number})
        limits, claims = register(conn, process.plan_id, run)
        claim = _find(claims, number)
        if body["corrects"] is not None:
            # Исправляемая запись перестаёт действовать, поэтому из оплаченного она вычитается.
            claim["paid"] -= next(Fraction(p["amount"]) for p in aid_dao.payments(conn, process.plan_id)
                                  if p["id"] == body["corrects"])
        elif not amount:
            raise ApiError(422, "invalid_request", "amount", "Укажите сумму больше нуля.")
        found = payable(limits, claims, claim, cash)
        if amount > found["payable"]:
            raise ApiError(409, "over_limit", "amount", f"Сейчас можно выплатить {_show(found['payable'])} млн: "
                           f"{LIMITS[found['bound']]}. Не покрыто {_show(found['uncovered'])} млн.")
        aid_dao.insert(conn, "aid_payments", plan_id=process.plan_id, number=number, allocation_id=allocation["id"],
                       amount=body["amount"], cash=body["cash"], paid_on=body["paid_on"],
                       evidence=body["evidence_code"], corrects=body["corrects"], author_id=user["id"])
        _log(conn, process, user, "paid", number)
        return 201, {"number": number}
    return idempotent(user, key, f"runs.aid:{run_id}:{number}", body, work)


def check(user, run_id, number, cash):
    """Сколько можно выплатить при таком остатке на счёте. Ничего не записывает."""
    _only(user, "TREASURY", "Кассу для выплаты проверяет Казначейство.")
    with snapshot() as conn:
        run, process, allocation = _signed_run(conn, run_id)
        _active(allocation)
        limits, claims = register(conn, process.plan_id, run)
        found = payable(limits, claims, _find(claims, number), Fraction(cash))
    return {k: text(found[k]) for k in ("left", "free", "authority", "payable", "uncovered")} | {
        "reason": LIMITS[found["bound"]]}


# ----- что показать -----

def get_aid(user, process_id):
    if user["agency"] not in (*READERS, "EMERGENCY"):
        raise ApiError(403, "forbidden", None, "Помощь при ЧС ведут Служба ЧС, Правительство и Казначейство.")
    with snapshot() as conn:
        return view(conn, user, _visible_process(conn, user, process_id))


def view(conn, user, process):
    with conn.cursor() as cur:
        cur.execute("SELECT run_id, opened_at, replaced_at FROM allocations WHERE process_id = %s",
                    (processes_dao.number_of(process.id),))
        signed = cur.fetchone()
    if signed is None:
        return {"signed": False}
    run_id, opened, replaced = signed
    limits, claims = register(conn, process.plan_id, processes_dao.get_run(conn, run_id)["run"])
    events = {c["number"]: c["event"] for c in claims}
    can = {"EMERGENCY": "claim", "GOVERNMENT": "authorize", "TREASURY": "pay" if opened else None}.get(user["agency"])
    return {
        "signed": True, "run_id": run_id, "can": can if replaced is None else None,
        "sources": [{"code": code, "title": SOURCES[code], "limit": text(limit),
                     **{k: text(sum((c[k] for c in claims if c["source"] == code), ZERO)) for k in ("accepted", "paid")},
                     # (4а): свободно то, что не выплачено и никому не обещано.
                     "free": text(limit - sum((c["accepted"] for c in claims if c["source"] == code), ZERO))}
                    for code, limit in limits.items() if limit or code == "RESERVE"],
        "claims": [_claim(limits, claims, c) for c in claims],
        "payments": [{**{k: p[k] for k in ("id", "number", "paid_on", "evidence", "effective")},
                      "event": events.get(p["number"], ""), "amount": text(Fraction(p["amount"])),
                      "cash": text(Fraction(p["cash"]))} for p in aid_dao.payments(conn, process.plan_id)]}


def _claim(limits, claims, claim):
    now = payable(limits, claims, claim)
    state = ("closed" if not claim["amount"] else "paid" if claim["paid"] >= claim["amount"] else "waiting" if claim["authority"] is None else
             "ready" if now["payable"] else "blocked")
    return {**{k: claim[k] for k in ("id", "number", "source", "event", "due", "evidence", "basis")},
            **{k: text(claim[k]) for k in ("amount", "accepted", "paid")},
            "authority": None if claim["authority"] is None else text(claim["authority"]),
            # До проверки кассы: больше этой суммы заплатить нельзя в любом случае.
            "payable": text(now["payable"]), "uncovered": text(claim["amount"] - claim["accepted"]), "state": state}


def totals(conn, plan_id, run):
    """(выплачено всего, принято и не оплачено) — для остатка на счетах и следующего года."""
    _, claims = register(conn, plan_id, run)
    return (sum((c["paid"] for c in claims), ZERO), sum((c["accepted"] - c["paid"] for c in claims), ZERO))


def covered(conn, plan_id, run):
    """Хватает ли пределов новой версии на всё, что уже принято и выплачено."""
    limits, claims = register(conn, plan_id, run)
    return all(sum((max(c["paid"], min(c["amount"], c["authority"] or ZERO)) for c in claims if c["source"] == code),
                   ZERO) <= limit for code, limit in limits.items())
