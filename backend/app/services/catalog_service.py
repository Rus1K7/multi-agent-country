"""Справочники и каталог показателей. Ряды показателя видит только его владелец."""
from fractions import Fraction

from ..adapters import catalog as source
from ..adapters.portfolio_adapter import load_inputs
from ..dao import catalog_dao, knowledge_dao
from ..dao.database import connection, snapshot
from ..errors import ApiError
from ..model import periods
from ..model.portfolio import text
from .approval_service import READERS
from .process_service import idempotent

PASSPORTS = source.load()
# Справочники, которые уже есть в графе знаний: вид узла по названию справочника.
NODES = {"agencies": "agency", "goals": "goal", "programs": "program", "resources": "resource", "risks": "risk",
         "sources": "source"}
SCENARIO_NAMES = {"S0": "Базовый", "S1": "Рост ставки", "S2": "Падение прибыли", "S3": "Дефицит капитала фонда"}


def catalog(user, kind, period):
    if kind == "indicators":
        return _indicators(user, period or periods.YEAR)
    if kind == "scenarios":
        return {"items": [{"code": c, "title": SCENARIO_NAMES.get(c, c)} for c in load_inputs()["scenarios"]]}
    if kind not in NODES:
        raise ApiError(404, "not_found", None, "Такого справочника нет.")
    with connection() as conn:
        # Видимость узлов та же, что в базе знаний.
        return {"items": [{"code": n["id"].split(":", 1)[1], "title": n["title"], "attrs": n["attrs"]}
                          for n in knowledge_dao.nodes(conn, user["agency"]) if n["kind"] == NODES[kind]]}


def _indicators(user, period):
    if periods.size_of(period) is None:
        raise ApiError(422, "invalid_request", "period", "Период: год, квартал или месяц 2027 года.")
    with snapshot() as conn:
        known = catalog_dao.passports(conn)
        rows = [_merged(p, known.get(p["code"])) for p in PASSPORTS.values()
                if p["owner"] == user["agency"] or (p["shared"] and user["agency"] in READERS)]
        from .state_service import extra_metric
        extra = extra_metric(user)
        if extra and extra["code"] not in PASSPORTS:
            rows.append(_merged(extra,known.get(extra["code"])))
        own = [p["code"] for p in rows if p["owner"] == user["agency"]]
        entries = {}
        for row in catalog_dao.values(conn, own):
            entries.setdefault((row["code"], row["kind"]), {})[row["period"]] = row
    return {"period": period, "items": [
        {**p, "mine": p["owner"] == user["agency"],
         **(_series(p, period, entries) if p["owner"] == user["agency"] else {})} for p in rows]}


def _merged(passport, saved):
    if saved is None:
        return passport
    return {**passport, "version": saved["version"], "status": saved["status"], "reason": saved["reason"],
            "source": saved["source"] or "",
            **{k: None if saved[k] is None else text(Fraction(saved[k])) for k in source.NUMBERS}}


def _series(passport, period, entries):
    percent = 100 if passport["unit"] == "%" else 1
    found, selected, sources = {}, [], {}
    for kind in ("plan","fact"):
        rows = entries.get((passport["code"],kind),{})
        size = passport["size"]
        # Для нормативов плана есть официальный год и независимый оперативный ряд.
        # Годовая запись приоритетна только для своего вида (план или факт).
        if passport["in_plan"] and size=="year" and (period!=periods.YEAR or period not in rows):
            size = "month"
        sources[kind] = size
        found[kind] = periods.roll(passport["method"],size,period,{p:v["parts"] for p,v in rows.items()})
        selected.extend(rows[p] for p in periods.children(period,size) if p in rows)
    share, met = periods.compare(found["plan"], found["fact"], passport["direction"])
    return {
        **{kind: row and {**row, "value": None if row["value"] is None else text(row["value"] * percent)}
           for kind, row in found.items()},
        "execution_pct": None if share is None else text(100 * share), "met": met,
        # Записи нужны владельцу, чтобы исправить ошибку.
        "source_sizes": sources,
        "entries": [{k: row[k] for k in ("id", "period", "kind", "parts", "evidence","created_at")}
                    for row in selected]}


def _own(user, code):
    passport = PASSPORTS.get(code)
    if passport is None:
        from .state_service import extra_metric
        extra = extra_metric(user)
        if extra and extra["code"] == code:
            passport = extra
    # О чужом показателе не сообщаем, что он есть.
    if passport is None or passport["owner"] != user["agency"]:
        raise ApiError(404, "not_found", None, "Такого показателя в вашем каталоге нет.")
    return passport


def save_passport(user, key, code, body):
    """Владелец подтверждает строку, помечает её учебной или исключает с обоснованием."""
    passport = _own(user, code)
    if passport["in_plan"]:
        raise ApiError(409, "in_plan", None, "Норматив этого показателя входит в расчёт и меняется вместе с планом.")
    try:
        source.check_passport(passport, body)
    except source.CatalogError as exc:
        raise ApiError(422, "invalid_request", None, str(exc)) from None

    def work(conn):
        saved = catalog_dao.passports(conn).get(code)
        if (saved["version"] if saved else 0) != body["version"] or not catalog_dao.add_passport(
                conn, code, body["version"] + 1, body, user["id"]):
            raise ApiError(409, "revision_conflict", "version", "Паспорт уже изменён. Откройте актуальную версию.")
        return 201, {"code": code, "version": body["version"] + 1}
    return idempotent(user, key, f"catalog.passport:{code}", body, work)


def save_value(user, key, code, body):
    passport = _own(user, code)
    frequency = periods.size_of(body["period"])
    if frequency != passport["size"] and not (passport["in_plan"] and frequency=="month"):
        if passport["in_plan"]:
            raise ApiError(422,"invalid_request","period","Введите месяц или официальный год. Квартал считается из месяцев.")
        raise ApiError(422, "invalid_request", "period", "Этот показатель вносят "
                       + {"month": "по месяцам.", "quarter": "по кварталам.", "year": "за год."}[passport["size"]])
    try:
        source.check_parts(passport, body["parts"])
    except source.CatalogError as exc:
        raise ApiError(422, "invalid_request", "parts", str(exc)) from None

    def work(conn):
        saved = catalog_dao.passports(conn).get(code)
        if saved and saved["status"] == "excluded":
            raise ApiError(409, "excluded", None, "Показатель исключён из каталога.")
        if body["corrects"] is not None:
            previous = catalog_dao.value(conn, body["corrects"])
            if previous is None or any(previous[k] != v for k, v in (
                    ("code", code), ("period", body["period"]), ("kind", body["kind"]))):
                raise ApiError(422, "invalid_request", "corrects", "Исправлять нужно запись о том же периоде.")
            if previous["replaced"]:
                raise ApiError(409, "already_corrected", "corrects", "Эту запись уже исправили.")
        number = catalog_dao.add_value(conn, code, body, user["id"])
        if number is None:
            raise ApiError(409, "value_exists", None, "За этот период запись уже есть. Исправьте её новой записью.")
        if code not in PASSPORTS or passport["in_plan"]:
            from .state_service import deviation
            deviation(conn,user,code,body["period"])
        return 201, {"id": number}
    return idempotent(user, key, f"catalog.value:{code}", body, work)
