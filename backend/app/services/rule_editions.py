"""Публикация редакций. Участники меняют параметры, но не код действий или поля обмена."""
from datetime import date

from ..agents.process import load
from ..agents.rules import RuleError, publish
from ..dao import knowledge_dao as dao
from ..dao.database import snapshot
from ..errors import ApiError
from .knowledge_service import _rule
from .process_service import finance_editor, idempotent

AUTHOR = ("FINANCE", "officer")
CHECKER = ("CONTROL", "officer")
SIGNER = ("GOVERNMENT", "signatory")
SUPPLY = ("E05", "E06")
INITIAL_THRESHOLD = next(f["values"]["dispute_threshold_pct"] for f in load("expanded_v2")["facts"]
                         if f["owner"] == "EDU" and f["name"] == "supply_policy")


def _role(user, *allowed):
    role = (user["agency"], user["role"])
    if role not in allowed:
        raise ApiError(403, "forbidden", None, "У вашего ведомства нет полномочий на этот шаг.")
    return role


def _index(bundle):
    return {r["code"]: r for r in bundle["rules"]}


def _item(row, active):
    rule = next(r for r in row["changes"] if r["code"] == row["code"])
    status = row["state"]
    if status == "approved" and row["effective_from"] <= date.today():
        status = "active" if active[rule["code"]]["version"] == rule["version"] else "retired"
    return {**{k: row[k] for k in ("id", "code", "based_on", "effective_from", "reason",
                                     "created_at", "checked_at", "decided_at", "author", "reviewer", "signer")},
            **{k: rule[k] for k in ("version", "priority", "basis", "tests", "threshold_pct") if k in rule},
            "status": status, "affected": [r["code"] for r in row["changes"]]}


def overview(user, code=None):
    _role(user, AUTHOR, CHECKER, SIGNER)
    with snapshot(user) as conn:
        bundle = dao.active_rules(conn)
        active = _index(bundle)
        if code and code not in active:
            raise ApiError(404, "not_found", "code", "Правило не найдено.")
        for key in SUPPLY:
            active[key].setdefault("threshold_pct", INITIAL_THRESHOLD)
        return {"rules": [_rule(r) for r in active.values() if not code or r["code"] == code],
                "items": [_item(row, active) for row in dao.editions(conn, code)]}


def _conflict():
    raise ApiError(409, "revision_conflict", "based_on",
                   "Редакция уже изменилась или утверждена на будущую дату. Проверьте версии.")


def _validate(conn, changes):
    """Проверяется и при согласовании. Учитываем ещё не вступившие в силу редакции."""
    latest = dao.active_rules(conn, date.max)
    rules = _index(latest)
    for change in changes:
        old = rules.get(change["code"])
        if not old or old["version"] + 1 != change["version"]:
            _conflict()
        rules[change["code"]] = change
    try:
        publish({**latest, "rules": list(rules.values())})
    except RuleError as error:
        raise ApiError(422, "invalid_rule", "code", str(error)) from None


def create(user, key, body):
    finance_editor(user)

    def work(conn):
        rules = _index(dao.active_rules(conn))
        code = body["code"]
        original = rules.get(code)
        if not original:
            raise ApiError(404, "not_found", "code", "Правило не найдено.")
        if original["version"] != body["based_on"]:
            _conflict()
        threshold = body.get("threshold_pct")
        if threshold is not None and code not in SUPPLY:
            raise ApiError(422, "invalid_rule", "threshold_pct", "Это правило не задаёт порог споров.")
        # Нельзя менять одну половину порога, оставив разрыв или два решения для одного случая.
        changes = []
        for target in SUPPLY if threshold is not None else (code,):
            rule = rules[target]
            updated = {**rule, "version": rule["version"] + 1, "basis": body["basis"].strip(),
                       "tests": list(dict.fromkeys([*rule.get("tests", []), *body["tests"]])),
                       "priority": body["priority"] if target == code else rule.get("priority", 100)}
            if threshold is not None:
                updated["threshold_pct"] = threshold
            changes.append(updated)
        _validate(conn, changes)
        number = dao.add_edition(conn, code, body["based_on"], changes, user["id"])
        return 201, {"id": number, "status": "draft"}
    return idempotent(user, key, "rule_editions.create", body, work)


def decide(user, key, edition_id, action, body):
    role = _role(user, *{"check": (CHECKER,), "approve": (SIGNER,), "return": (CHECKER, SIGNER)}[action])

    def work(conn):
        row = dao.lock_edition(conn, edition_id)
        if row is None:
            raise ApiError(404, "not_found", None, "Редакция не найдена.")
        if user["id"] in (row["author_id"], row["checked_by"]):
            raise ApiError(403, "forbidden", None, "Эту редакцию должен проверить другой сотрудник.")
        if row["state"] != ("draft" if role == CHECKER else "checked"):
            raise ApiError(409, "wrong_step", None, "Шаг недоступен. Обновите список редакций.")
        if action == "return":
            dao.decide_edition(conn, edition_id, user["id"], reason=body["reason"].strip())
            return 200, {"id": edition_id, "status": "returned"}
        _validate(conn, row["changes"])
        if action == "check":
            dao.review_edition(conn, edition_id, user["id"])
            return 200, {"id": edition_id, "status": "checked"}
        start = date.fromisoformat(body["effective_from"])
        if start < date.today():
            raise ApiError(422, "invalid_request", "effective_from",
                           "Нельзя менять действовавшее правило задним числом.")
        dao.decide_edition(conn, edition_id, user["id"], effective_from=start)
        return 200, {"id": edition_id, "status": "active" if start == date.today() else "approved"}
    return idempotent(user, key, f"rule_editions.{action}:{edition_id}", body, work)
