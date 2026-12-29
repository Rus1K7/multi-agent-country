"""Сведения ведомства в плане: что оно видит и что может изменить."""
import copy
import re
from datetime import date

from ..adapters.portfolio_adapter import ChangeError


def _count(value):
    return type(value) is int and 0 <= value <= 10 ** 9


def _list(value):
    return (isinstance(value, list) and len(value) <= 50 and len(set(map(str, value))) == len(value)
            and all(isinstance(v, str) and v.strip() and len(v) <= 200 for v in value))


def _text(pattern):
    return lambda value: isinstance(value, str) and re.fullmatch(pattern, value) is not None


_money = _text(r"\d{1,12}(\.\d{1,6})?")


def _series(value):
    """Ряд по годам: повторы и нули в нём обычны, порядок значения не имеет."""
    return isinstance(value, list) and 0 < len(value) <= 100 and all(map(_money, value))


def _day(value):
    try:
        return date.fromisoformat(value).isoformat() == value and value[:4] in ("2026", "2027")
    except (TypeError, ValueError):
        return False


CHECKS = {
    "count": _count, "flag": lambda value: type(value) is bool, "list": _list,
    "money": _money, "rate": _text(r"-?\d{1,3}(\.\d{1,6})?"), "series": _series,
    "day": _day,
    "scenarios": lambda value: _list(value) and set(value) <= {"S0", "S1", "S2", "S3"},
}


def fact_id(fact):
    return f"fact:{fact['name']}:{fact.get('key') or fact['project_code'] or ''}"


def own_facts(facts, agency):
    return [{"object": fact_id(f), **{k: f[k] for k in ("version", "source", "values")},
             "projects": f.get("projects") or ([f["project_code"]] if f["project_code"] else []),
             "title": f.get("title", f["name"]), "editable": f.get("editable", {})}
            for f in facts if f["owner"] == agency]


def change_facts(facts, changes, agency):
    """Новая версия сведений. Пустое значение (None) значит «сведений нет», а не ноль.

    Чужое сведение и закрытое от правки поле дают одинаковый отказ, чтобы по
    ответу нельзя было узнать, что есть у другого ведомства."""
    facts = copy.deepcopy(facts)
    own = {fact_id(f): f for f in facts if f["owner"] == agency}
    for i, change in enumerate(changes):
        fact, field, value = own.get(change["object"]), change["field"], change["value"]
        kind = fact.get("editable", {}).get(field) if fact else None
        if kind is None:
            raise ChangeError(i, "Это поле нельзя изменить.")
        if value is not None and not CHECKS[kind](value):
            raise ChangeError(i, "Недопустимое значение.")
        fact["values"][field] = value
        fact["version"] += 1
    return facts


def with_defaults(facts, profile):
    """Сведения плана, дополненные тем, что появилось в профиле позже.

    Старый план не переписывается, а сохранённые значения всегда сильнее."""
    known = {(f["owner"], fact_id(f)): f for f in facts}
    result = []
    for default in profile:
        saved = known.pop((default["owner"], fact_id(default)), None)
        result.append(copy.deepcopy(default) if saved is None else
                      {**default, **saved, "values": {**default["values"], **saved["values"]},
                       # Что можно менять и в каком порядке показывать, решает профиль.
                       "editable": default.get("editable", {})})
    return result + list(known.values())
