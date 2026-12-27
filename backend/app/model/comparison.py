"""Нордгард. Сравнение двух версий плана по сохранённым расчётам.

Берутся только снимки и результаты расчётов: они не меняются, поэтому прежнюю версию можно
сравнить с новой в любой момент. Пара значений — {"base", "other"}, для чисел ещё и "delta".
"""
from fractions import Fraction

from .portfolio import text

TOLERANCE = Fraction(1, 10 ** 9)  # дроби записаны с десятью знаками
# (Б1), (1): как строка баланса входит в лимит проектов.
BALANCE = {"opening": 1, "income": 1, "fund": 1, "borrowing": 1, "contribution": -1, "manual": 1,
           "obligations": -1, "idle": -1, "reserve": -1, "extra": -1, "subsidies": -1}


def compare(base, other, indicators):
    """base и other — расчёты, indicators — паспорта показателей с множителем scale."""
    codes = [c for c in base["snapshot"]["scenarios"] if c in other["snapshot"]["scenarios"]]
    return {
        "conditions": _conditions(base, other, codes, indicators),
        "scenarios": [{"code": c, **{name: pair(*(run["details"].get(key, {}).get(c) for run in (base, other)))
                                     for name, key in (("limit", "limits"), ("effect", "effects"),
                                                       ("left", "balances"))}} for c in codes],
        "balance": [_balance(base, other, c) for c in codes],
        "goals": [_goal(base, other, g, indicators) for g in base["snapshot"]["goals"]
                  if g in other["snapshot"]["goals"] and g in indicators],
        "sets": _sets(base, other)}


def pair(base, other, scale=1):
    """Значения двух версий. Нет значения — None, а не ноль."""
    numbers = [None if x is None else Fraction(x) * scale for x in (base, other)]
    return {"base": None if base is None else text(numbers[0]),
            "other": None if other is None else text(numbers[1]),
            "delta": None if None in numbers else text(numbers[1] - numbers[0])}


def _conditions(base, other, codes, indicators):
    """Чем отличаются условия, по которым считала модель. Причина любой разницы результата — здесь."""
    left, right = (_inputs(run, codes, indicators) for run in (base, other))
    changed = {}
    for key in {**left, **right}:
        before, after = left.get(key), right.get(key)
        if before != after:
            changed.setdefault(key[:3], {})[key[3]] = (before, after)
    rows = []
    for (code, subject, goal), values in changed.items():
        # Одинаковая правка во всех сценариях — одна строка, а не четыре.
        same = len(values) == len(codes) and len(set(values.values())) == 1
        for scenario, (before, after) in (((None, next(iter(values.values()))),) if same else values.items()):
            rows.append({"code": code, "subject": subject, "goal": goal, "scenario": scenario,
                         **(pair(before, after) if _numbers(before, after)
                            else {"base": before, "other": after, "delta": None})})
    return rows


def _numbers(*values):
    return all(x is None or isinstance(x, Fraction) for x in values) and any(x is not None for x in values)


def _inputs(run, codes, indicators):
    """{(что, предмет, цель, сценарий): значение}. Числа — точные дроби, решения — строки."""
    s, rows = run["snapshot"], {}

    def add(code, value, subject=None, goal=None, scenario=None):
        rows[code, subject, goal, scenario] = value if value is None or isinstance(value, str) else Fraction(value)
    for c in codes:
        add("limit", Fraction(s["scenarios"][c]["limit"]), scenario=c)
    for row in s["cash"]:
        add("cash", Fraction(row["limit"]), row["date"])
    if run["details"].get("available_hours") is not None:
        add("staff", run["details"]["available_hours"])
    for k, p in s["projects"].items():
        for c in codes:
            for name in ("cost", "income"):
                value = p[name].get(c)
                add(name, None if value is None else Fraction(value), k, scenario=c)
        add("savings", None if p["savings"] is None else Fraction(p["savings"]), k)
        add("hours", p["hours"], k)
        add("admission", p["admission"], k)
        add("source", {True: "allowed", False: "denied", None: "unknown"}[p["source_allowed"]], k)
        for name in ("min", "step"):
            add(f"volume_{name}", Fraction(p["volume"][name]) if p.get("volume") else None, k)
        for kind in ("expected", "guaranteed"):
            for g, value in p[kind].items():
                add(kind, Fraction(value) * indicators.get(g, {}).get("scale", 1), k, g)
    for g, goal in s["goals"].items():
        for name in ("base", "minimum", "target"):
            add(f"goal_{name}", Fraction(goal[name]) * indicators.get(g, {}).get("scale", 1), goal=g)
        add("goal_weight", None if goal.get("weight") is None else Fraction(goal["weight"]), goal=g)
    for name, decision in (("incompatible", "denied"), ("unclear_pairs", "unknown")):
        for pairs in s[name]:
            add("pair", decision, "+".join(sorted(pairs)))
    return rows


def _balance(base, other, code):
    """Почему изменился лимит проектов. Сумма изменений строк обязана дать изменение лимита."""
    before, after = ((run["snapshot"].get("budget") or {}).get(code) for run in (base, other))
    if before is None or after is None:  # расчёт сделан до появления баланса в плане
        return {"scenario": code, "rows": [], "ok": None}
    rows, total = [], Fraction(0)
    for name, sign in BALANCE.items():
        change = sign * (Fraction(after[name]) - Fraction(before[name]))
        total += change
        if change:
            rows.append({"code": name, **pair(before[name], after[name]), "effect": text(change)})
    limits = [Fraction(row["limit"]) for row in (before, after)]
    ok = all(abs(sum(sign * Fraction(row[name]) for name, sign in BALANCE.items()) - limit) <= TOLERANCE
             for row, limit in zip((before, after), limits)) and abs(total - limits[1] + limits[0]) <= TOLERANCE
    return {"scenario": code, "rows": rows, "ok": ok}


def _goal(base, other, goal, indicators):
    """Показатель в людях и в процентах цели."""
    info, runs = indicators[goal], (base, other)
    service = [(run["details"].get("service") or {}).get(goal, {}) for run in runs]
    progress = [(run["details"].get("progress") or {}).get(goal, {}) for run in runs]
    goals = [run["snapshot"]["goals"][goal] for run in runs]
    return {"goal": goal, **{k: info[k] for k in ("code", "title", "owner", "unit")},
            **{k: pair(*(row[k] for row in goals), info["scale"]) for k in ("minimum", "target")},
            **{k: pair(*(row.get(k) for row in service), info["scale"]) for k in ("forecast", "guaranteed")},
            **{k: pair(*(row.get(k) for row in progress)) for k in ("target_pct", "closed_pct")}}


def _sets(base, other):
    """Победитель каждой версии и его место в другой: почему выбор сменился или остался."""
    rows = []
    for chosen in (base["chosen"], other["chosen"]):
        if chosen and chosen not in [row["projects"] for row in rows]:
            rows.append({"projects": chosen, **{name: _place(run, chosen) for name, run in (
                ("base", base), ("other", other))}})
    return rows


def _place(run, projects):
    """None — в этой версии наборы не сравнивались."""
    found = next((v for v in run["details"].get("variants") or [] if v["projects"] == projects), None)
    return found and {"chosen": run["chosen"] == projects, "feasible": found["feasible"],
                      "effect": found["worst_effect"], "scenario": found["worst_scenario"], "cost": found["cost"],
                      "hours": str(found["required_hours"]), "violations": found["violations"],
                      "volumes": found.get("volumes")}
