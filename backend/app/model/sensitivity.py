"""Нордгард. Чувствительность выбора: при каком изменении условия победит другой план.

Порог ищет сама модель отбора: каждое проверенное значение — полный пересчёт всех наборов.
Условие меняется одинаково во всех сценариях. Тогда цена, часы и худший эффект любого набора
меняются по прямой, а значения, при которых план остаётся лучшим, идут подряд, без разрывов.
Поэтому достаточно деления пополам: слева от порога план прежний, справа — другой.
"""
from fractions import Fraction

from .portfolio import calculate, text

ZERO = Fraction(0)
CENT = Fraction(1, 100)  # шаг денег и процентов


class Unproved(Exception):
    """Расчёт при изменённом условии остановился до доказательства."""


def sensitivity(snapshot, codes, *, scales=None, loans=None):
    """Пороги смены выбора. Нужен окончательный расчёт с доказанным оптимумом, иначе None.

    scales — сколько людей в единице цели {"health": 100}. loans — процент по кредиту подрядчика
    {"D": (сейчас, прирост цены при проценте x)}: через него ставка меняет смету проекта."""
    base = calculate(snapshot, codes)
    if base["status"] != "ok" or base["certainty"] != "optimal":
        return None
    plan = _plan(base)
    rows = []
    for row in _conditions(snapshot, base, scales or {}, loans or {}):
        shift, step, value = row.pop("shift"), row.pop("step"), row.pop("value")

        def outcome(steps, shift=shift, step=step):
            return _outcome(calculate(shift(steps * step), codes))
        low, high = row.pop("low"), row.pop("high")
        rows.append({**row, "value": text(value), "step": text(step),
                     "down": _threshold(plan, outcome, -int((value - low) / step), value, step),
                     "up": _threshold(plan, outcome, int((high - value) / step), value, step)})
    others = [v for v in base["variants"] if v["feasible"] and v["projects"] != base["selected"]]
    second = max(others, key=lambda v: Fraction(v["worst_effect"]), default=None)
    return {"chosen": base["selected"], "volumes": base.get("volumes"), "effect": base["worst_effect"],
            "runner_up": second and {
                "projects": second["projects"], "effect": second["worst_effect"],
                "gap": text(Fraction(base["worst_effect"]) - Fraction(second["worst_effect"]))},
            "rows": rows}


def _plan(result):
    """План целиком. Решение «без проектов» и отсутствие решения — не одно и то же."""
    return "worst_effect" in result, result["selected"], result.get("volumes")


def _outcome(result):
    if result["status"] == "search_incomplete" or result.get("certainty") == "bounded":
        raise Unproved
    return result


def _threshold(plan, outcome, end, value, step):
    """Последнее значение с прежним планом и первое — с другим.

    changes=None: выбор не меняется до самого края проверенного диапазона."""
    edge = text(value + end * step)
    try:
        if end == 0 or _plan(outcome(end)) == plan:
            return {"checked": edge, "changes": None}
        same, other = 0, end
        while abs(other - same) > 1:
            middle = (same + other) // 2
            same, other = (middle, other) if _plan(outcome(middle)) == plan else (same, middle)
        result = outcome(other)
        tied = result.get("tied")
        if tied and other != end:
            # Ничья по деньгам на самом пороге: победителя показывает следующий шаг.
            result = outcome(other + (1 if end > 0 else -1))
    except Unproved:
        return {"checked": None, "changes": None}
    return {"checked": edge, "changes": text(value + other * step), "holds": text(value + same * step),
            "delta": text(other * step), "chosen": result["selected"], "volumes": result.get("volumes"),
            "effect": result.get("worst_effect"), "tied": tied}


def _conditions(s, base, scales, loans):
    """Что меняем, в каких пределах и как это выглядит в снимке модели."""
    common, free = Fraction(base["common_limit"]), base["available_hours"]
    projects, hours, cash = s["projects"], s["hours"], s["cash"]
    prices = {k: max(map(Fraction, p["cost"].values())) for k, p in projects.items()}

    def project(code, **values):
        return {**s, "projects": {**projects, code: {**projects[code], **values}}}

    def costs(code, extra):
        return {c: text(Fraction(x) + extra) for c, x in projects[code]["cost"].items()}

    def incomes(code, extra):
        return {c: text(Fraction(x) + extra) for c, x in projects[code]["income"].items()}

    for k, p in projects.items():
        gain = min(map(Fraction, p["income"].values())) + Fraction(p["savings"])
        # Дороже всего лимита проект взять нельзя, поэтому дальше выбор уже не меняется.
        yield {"code": "cost", "subject": k, "unit": "mln", "value": prices[k], "step": CENT,
               "low": prices[k] - min(map(Fraction, p["cost"].values())), "high": max(prices[k], common) + CENT,
               "shift": lambda x, k=k: project(k, cost=costs(k, x))}
        yield {"code": "gain", "subject": k, "unit": "mln", "value": gain, "step": CENT,
               "low": gain - common, "high": gain + common,
               "shift": lambda x, k=k: project(k, income=incomes(k, x))}
        yield {"code": "hours", "subject": k, "unit": "hours", "value": Fraction(p["hours"]), "step": Fraction(1),
               "low": ZERO, "high": Fraction(max(p["hours"], free) + 1),
               "shift": lambda x, k=k, p=p: project(k, hours=p["hours"] + int(x))}
    for k, (now, growth) in loans.items():
        yield {"code": "credit", "subject": k, "unit": "percent", "value": now, "step": CENT,
               "low": ZERO, "high": Fraction(100),
               "shift": lambda x, k=k, now=now, growth=growth: project(
                   k, cost=costs(k, growth(now + x) - growth(now)))}

    yield {"code": "limit", "subject": None, "unit": "mln", "value": common, "step": CENT,
           "low": ZERO, "high": common + sum(prices.values()),
           "shift": lambda x: {**s, "scenarios": {c: {**row, "limit": text(Fraction(row["limit"]) + x)}
                                                  for c, row in s["scenarios"].items()}}}
    for i, row in enumerate(cash):
        day = row["date"]
        # Если графиков платежей несколько, свободная касса этого дня сдвигается в каждом.
        yield {"code": "cash", "subject": day, "unit": "mln", "value": Fraction(row["limit"]), "step": CENT,
               "low": ZERO, "high": Fraction(row["limit"]) + sum(prices.values()),
               "shift": lambda x, i=i, day=day: {
                   **s, "cash": [{**r, "limit": text(Fraction(r["limit"]) + x)} if j == i else r
                                 for j, r in enumerate(cash)],
                   "schedules": [{**way, "left": {d: text(Fraction(left) + x) if d == day else left
                                                  for d, left in way["left"].items()}}
                                 for way in s.get("schedules") or []]}}
    yield {"code": "staff", "subject": None, "unit": "hours", "value": Fraction(free), "step": Fraction(1),
           "low": ZERO, "high": Fraction(free + sum(p["hours"] for p in projects.values())),
           "shift": lambda x: {**s, "hours": {**hours, "total": hours["total"] + int(x)}}}
    for g, goal in s["goals"].items():
        scale = scales.get(g, 1)
        least = Fraction(goal["minimum"])
        yield {"code": "minimum", "subject": g, "unit": goal["unit"], "value": least * scale, "step": Fraction(1),
               "low": min(least, Fraction(goal["base"])) * scale,
               "high": max(least, Fraction(goal["ceiling"])) * scale + 1,
               "shift": lambda x, g=g, goal=goal, scale=scale: {**s, "goals": {**s["goals"], g: {
                   **goal, "minimum": text(Fraction(goal["minimum"]) + x / scale)}}}}
