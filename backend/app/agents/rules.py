"""Продукционные правила: проверка перед публикацией и прямой вывод.

Правило — данные, а не код: условия и действия берутся из закрытых перечней.
Формат описан в docs/architecture/rule_H03.json.
"""
import re
from decimal import Decimal
from string import Template

from ..utils import fmt_decimal
from .contract import PAYLOADS, parse_time

# Сначала запреты и гарантии, затем доказательства, затем предпочтения.
LEVELS = ("obligation", "evidence", "preference")
COMPARE = {
    "eq": lambda a, b: a == b,
    "gte": lambda a, b: a >= b,
    "lt": lambda a, b: a < b,
    "lte": lambda a, b: a <= b,
    "gt": lambda a, b: a > b,
    "in": lambda a, b: a in b,
    "not_in": lambda a, b: a not in b,
}
MEMBERSHIP = ("in", "not_in")
ANY_OWNER = "*"  # общее правило для любого ведомства, например проверка мощности
PRESENCE = ("exists", "missing")
# Доля part от whole против right процентов. Сравниваются произведения, без деления и округления.
SHARES = {"share_over": lambda a, b: a > b, "share_within": lambda a, b: a <= b}
MONEY = re.compile(r"\d+(\.\d+)?")
ACTIONS = ("derive", "emit", "recalculate", "escalate")


class RuleError(ValueError):
    """Правило нельзя публиковать."""


class RuleConflict(Exception):
    def __init__(self, field, codes):
        super().__init__(field)
        self.field = field
        self.codes = sorted(codes)


# Проверки ответа по исходному запросу. Аргументы: событие, запрос, факты, время.
GUARDS = {
    "valid_sender": lambda e, q, m, now: bool(q) and all(
        e[a] == q[b] for a, b in (("sender", "recipient"), ("correlation_id", "correlation_id")))
        and e["payload"]["project_code"] == q["payload"]["project_code"],
    "same_revision": lambda e, q, m, now: bool(q) and e["revision"] == q["revision"],
    "unexpired": lambda e, q, m, now: parse_time(e["valid_until"]) > now,
    "same_unit": lambda e, q, m, now: bool(q) and e["payload"]["unit"] == q["payload"]["unit"],
    "same_territory": lambda e, q, m, now: bool(q) and (
        e["payload"]["territory"] == q["payload"]["territory"]),
    "confirmation": lambda e, q, m, now: bool(m.get("confirmation") and m.get("evidence_code")),
}


def publish(ruleset):
    """Проверить набор правил. Неизвестная операция блокирует публикацию целиком."""
    seen = set()
    thresholds = {}
    for rule in ruleset["rules"]:
        code = rule.get("code")
        if not code or code in seen:
            raise RuleError(f"{code}: пустой или повторный код")
        seen.add(code)
        _check_rule(code, rule)
        if code in ("E05", "E06"):
            thresholds[code] = rule.get("threshold_pct")
    if len(set(thresholds.values())) > 1:
        raise RuleError("E05 и E06 должны использовать общий порог споров")
    return ruleset


def _check_rule(code, rule):
    def need(condition, reason):
        if not condition:
            raise RuleError(f"{code}: {reason}")

    need(type(rule.get("version")) is int and rule["version"] > 0 and rule.get("owner"),
         "нет версии или владельца")
    need(type(rule.get("priority", 100)) is int, "приоритет должен быть целым числом")
    if "threshold_pct" in rule:
        need(code in ("E05", "E06") and type(rule["threshold_pct"]) is int
             and 0 <= rule["threshold_pct"] <= 100, "неверный порог споров")
    need(rule.get("basis"), "нет основания")
    need(_triggers(rule) and set(_triggers(rule)) <= set(PAYLOADS), "неизвестное событие")
    need(rule.get("level", LEVELS[0]) in LEVELS, "неизвестный уровень")
    need(set(rule.get("requires", [])) <= set(GUARDS), "неизвестная проверка")
    for condition in rule.get("all", []) + rule.get("any", []):
        op = condition.get("op")
        need(op in COMPARE or op in PRESENCE or op in SHARES or op == "between", "неизвестный оператор")
        need({"part", "whole", "right"} <= set(condition) if op in SHARES else
             "field" in condition or ("left" in condition and "right" in condition),
             "условие без поля")
        if op == "between":
            low, high = (_number(condition.get(k)) for k in ("minimum", "maximum"))
            need(low is not None and high is not None and low <= high, "неверные границы диапазона")
        if op in COMPARE:
            need(("right" in condition) != ("value" in condition), "условие требует одно значение")
    need(rule.get("then"), "нет действия")
    for action in rule["then"]:
        need(action.get("action") in ACTIONS, "неизвестное действие")
        if action["action"] == "derive":
            need(action.get("field"), "вывод без поля")
            need(sum(k in action for k in ("value", "from", "subtract", "percent_of")) == 1,
                 "вывод требует одного значения")
            for operation in ("subtract", "percent_of"):
                if operation in action:
                    pair = action[operation]
                    need(isinstance(pair, list) and len(pair) == 2 and all(isinstance(k, str) for k in pair),
                         "вычисление требует двух полей")
        if action["action"] == "emit":
            need(action.get("type") in PAYLOADS
                 and ("recipient" in action) != ("recipient_from" in action),
                 "неизвестное сообщение")
    try:
        Template(rule.get("explain", "")).substitute(_Anything())
    except ValueError:
        need(False, "ошибка в шаблоне объяснения")


class _Anything(dict):
    def __missing__(self, key):
        return ""


def _triggers(rule):
    trigger = rule.get("trigger")
    return trigger if isinstance(trigger, list) else [trigger]


def _number(value):
    """Число из целого или денежной строки. Даты и коды числами не считаются."""
    if type(value) is int:
        return Decimal(value)
    return Decimal(value) if isinstance(value, str) and MONEY.fullmatch(value) else None


def _holds(condition, memory):
    op = condition["op"]
    if op in SHARES:
        part, whole, limit = (_number(memory.get(condition[k])) for k in ("part", "whole", "right"))
        return None not in (part, whole, limit) and whole > 0 and SHARES[op](part * 100, limit * whole)
    left = memory.get(condition.get("field", condition.get("left")))
    if op in PRESENCE:
        return (left is not None) == (op == "exists")
    if op == "between":
        value = _number(left)
        return value is not None and _number(condition["minimum"]) <= value <= _number(condition["maximum"])
    right = condition["value"] if "value" in condition else memory.get(condition.get("right"))
    # Пропуск — не ноль и не отказ: сравнение с ним не выполняется.
    if left is None or right is None:
        return False
    if op in MEMBERSHIP:
        return isinstance(right, list) and COMPARE[op](left, right)
    if op == "eq":
        return left == right
    numbers = _number(left), _number(right)
    if None not in numbers:
        return COMPARE[op](*numbers)
    # Остаются даты ГГГГ-ММ-ДД: их порядок совпадает с алфавитным.
    return isinstance(left, str) and isinstance(right, str) and numbers == (None, None) and (
        COMPARE[op](left, right))


def _value(action, memory):
    if "value" in action:
        return action["value"]
    if "from" in action:
        return memory.get(action["from"])
    if "percent_of" in action:
        share, whole = (_number(memory.get(k)) for k in action["percent_of"])
        return None if share is None or whole is None else fmt_decimal(share * whole / 100)
    pair = [memory.get(k) for k in action["subtract"]]
    left, right = map(_number, pair)
    if left is None or right is None:
        return None
    return int(left - right) if all(type(v) is int for v in pair) else fmt_decimal(left - right)


def _inputs(rule, memory):
    """Факты, на которых держится вывод: они попадут в доказательства."""
    names = set()
    for c in rule.get("all", []) + rule.get("any", []):
        names |= {c.get(k) for k in ("field", "left", "right", "part", "whole")}
    for a in rule["then"]:
        names |= {a.get("from"), *a.get("subtract", []), *a.get("percent_of", [])}
    return {n: memory[n] for n in sorted(n for n in names if n and memory.get(n) is not None)}


def _show(value):
    if isinstance(value, str) and re.fullmatch(r"\d{4}-\d\d-\d\d", value):
        return ".".join(reversed(value.split("-")))
    if isinstance(value, str) and MONEY.fullmatch(value):
        return value.replace(".", ",")
    if isinstance(value, list):
        return ", ".join(map(str, value)) or "пусто"
    return f"{value:,}".replace(",", " ") if type(value) is int else str(value)


def _explain(rule, memory):
    known = _Anything({k: _show(v) for k, v in memory.items() if v is not None})
    return re.sub(r"\s+", " ", Template(rule.get("explain", "")).substitute(known)).strip()


def infer(rules, event, request, facts, now):
    """Прямой вывод: каждое правило срабатывает один раз, поэтому цикл конечен.

    Возвращает (выводы, объяснения, действия, отклонённые правила)."""
    # Свои сведения сильнее пришедших, а срок, единицу и маршрут сверяют GUARDS.
    memory = {**event["payload"], **(request["payload"] if request else {}), **facts}
    candidates = [r for r in rules
                  if r["owner"] in (event["recipient"], ANY_OWNER) and event["type"] in _triggers(r)
                  and r.get("status", "active") == "active"]
    # Совместная редакция двух ветвей сравнения перекрывает исходный порог профиля.
    for rule in candidates:
        if "threshold_pct" in rule:
            memory["dispute_threshold_pct"] = rule["threshold_pct"]
    skipped = []
    for rule in list(candidates):
        failed = [g for g in rule.get("requires", []) if not GUARDS[g](event, request, memory, now)]
        if failed:
            candidates.remove(rule)
            skipped.append({"rule": rule["code"], "failed": failed})

    derived, trace, actions = {}, [], []
    while True:
        ready = [r for r in candidates
                 if all(_holds(c, memory) for c in r.get("all", []))
                 and (not r.get("any") or any(_holds(c, memory) for c in r["any"]))]
        if not ready:
            return derived, trace, actions, skipped
        level = min(_level(r) for r in ready)
        batch = sorted((r for r in ready if _level(r) == level),
                       key=lambda r: (r.get("priority", 100), r["code"]))
        _check_conflict(batch, memory, derived, level)
        rule = batch[0]
        candidates.remove(rule)
        inputs = _inputs(rule, memory)
        for action in rule["then"]:
            if action["action"] != "derive":
                actions.append((rule, action))
                continue
            field, value = action["field"], _value(action, memory)
            # Вывод более высокого уровня предпочтением не отменить.
            if value is None or (field in derived and derived[field]["level"] < level):
                continue
            derived[field] = {"value": value, "rule": rule["code"],
                              "version": rule["version"], "level": level}
            memory[field] = value
        trace.append({"rule": rule["code"], "version": rule["version"], "inputs": inputs,
                      "explanation": _explain(rule, memory)})


def _level(rule):
    return LEVELS.index(rule.get("level", LEVELS[0]))


def _check_conflict(batch, memory, derived, level):
    claims = {f: (d["value"], {d["rule"]}) for f, d in derived.items() if d["level"] == level}
    for rule in batch:
        for action in rule["then"]:
            if action["action"] != "derive":
                continue
            field, value = action["field"], _value(action, memory)
            if value is None:
                continue
            known, codes = claims.get(field, (value, set()))
            if known != value:
                raise RuleConflict(field, codes | {rule["code"]})
            claims[field] = (value, codes | {rule["code"]})
