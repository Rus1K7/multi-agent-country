"""Нордгард. Отбор проектов в профилях report_v2 и expanded_v2.

Несколько целей, несовместимые заявки, касса на дату и допуск ведомств. Старый
профиль остаётся в nordgard_model.py. Все сравнения идут в точных дробях,
округляется только запись результата.
"""
from decimal import Decimal, localcontext
from fractions import Fraction
from itertools import combinations

from .nordgard_model import Invalid, check, field, fmt, integer, money

ZERO = Fraction(0)
ADMISSIONS = ("allowed", "denied", "unknown")
MAX_PROJECTS = 16  # полный перебор 2^n наборов


def number(obj, key, path="", signed=False):
    name = f"{path}.{key}" if path else key
    return Fraction(money(field(obj, key, path), name, signed))


def text(x):
    """Точная десятичная запись, если она конечна, иначе 10 знаков."""
    with localcontext() as ctx:
        ctx.prec = 50
        value = Decimal(x.numerator) / Decimal(x.denominator)
        return fmt(value if Fraction(value) == x else round(value, 10))


def calculate(snapshot, scenario_codes):
    """Та же сигнатура, что у nordgard_model.calculate. На выходе только JSON-типы."""
    try:
        check(isinstance(scenario_codes, list) and scenario_codes
              and all(isinstance(c, str) and c for c in scenario_codes)
              and len(set(scenario_codes)) == len(scenario_codes), "scenario_codes")
        return _portfolio(snapshot, scenario_codes)
    except Invalid as exc:
        return dict(status="invalid_input", errors=[{"path": str(exc)}], selected=[])


def _portfolio(s, codes):
    limits = {c: number(field(field(s, "scenarios"), c, "scenarios"), "limit",
                        f"scenarios.{c}", signed=True) for c in codes}
    common = min(limits.values())
    result = dict(status="ok", limits={c: text(x) for c, x in limits.items()},
                  common_limit=text(common), selected=[])
    # Дефицит по неподтверждённым суммам ещё не окончательный.
    unconfirmed = list(s.get("unconfirmed", []))

    def stop(status, **details):
        return dict(result, status="insufficient_data" if unconfirmed else status,
                    pending=unconfirmed, **details)
    if common < 0:
        return stop("budget_gap", gap=text(-common), rule="alpha_budget")
    for i, row in enumerate((s.get("debt") or {}).get("checks", [])):
        over = number(row, "need", f"debt[{i}]") - number(row, "limit", f"debt[{i}]")
        if over > 0:
            return stop("budget_gap", gap=text(over), rule="alpha_debt", source=row["code"])
    for i, row in enumerate(s.get("calendar", [])):
        left = number(row, "left", f"calendar[{i}]", signed=True)
        if left < 0:
            return stop("cash_gap", gap=text(-left), date=row["date"], rule="alpha_cash",
                        source=row.get("source"), codes=row.get("codes", []))

    hours = field(s, "hours")
    free = integer(field(hours, "total", "hours"), "hours.total")
    for key in ("committed", "emergency_used", "emergency_reserved"):
        free -= integer(field(hours, key, "hours"), f"hours.{key}")
    result["available_hours"] = free
    if free < 0:
        return stop("resource_gap", gap=-free, rule="alpha_resource")

    projects = _projects(s, codes)
    goals = _goals(s)
    cash = [dict(date=field(row, "date", f"cash[{i}]"), share=number(row, "share", f"cash[{i}]"),
                 limit=number(row, "limit", f"cash[{i}]"))
            for i, row in enumerate(field(s, "cash"))]
    conflicts = {tuple(pair): code for key, code in (("incompatible", "incompatible"),
                                                     ("unclear_pairs", "pair_unknown"))
                 for pair in field(s, key)}
    check(all(len(p) == 2 and set(p) <= set(projects) for p in conflicts), "incompatible")

    # Ответа нет — нет и согласия: такой проект не участвует, а итог предварительный.
    pending = [k for k, p in projects.items()
               if p["admission"] == "unknown" or p["source_allowed"] is None]
    pending += unconfirmed  # суммы вне отбора, которые ещё не подтверждены
    pending += ["+".join(pair) for pair, code in conflicts.items() if code == "pair_unknown"]
    variants, candidates = [], []
    for size in range(len(projects) + 1):
        for group in combinations(projects, size):
            chosen = [projects[k] for k in group]
            cost = sum((p["reserve"] for p in chosen), ZERO)
            need = sum(p["hours"] for p in chosen)
            # (11) Сначала складываем эффекты внутри сценария.
            net = {c: sum((p["effects"][c] for p in chosen), ZERO) for c in codes}
            worst = min(net, key=net.get)
            service = {g: _service(goal, chosen, g) for g, goal in goals.items()}
            violations = _violations(group, projects, goals, service, conflicts, cash,
                                     cost, need, free, limits)
            variant = dict(
                projects=list(group), feasible=not violations, violations=violations,
                cost=text(cost), required_hours=need,
                effects={c: text(x) for c, x in net.items()},
                worst_scenario=worst, worst_effect=text(net[worst]),
                cash=[dict(date=row["date"], required=text(cost * row["share"]),
                           available=text(row["limit"])) for row in cash],
                service={g: {k: text(x) for k, x in row.items()} for g, row in service.items()})
            variants.append(variant)
            if not violations:
                amounts = tuple(projects[k]["reserve"] if k in group else ZERO for k in projects)
                candidates.append((net[worst], service, cost, amounts, group, variant))

    result.update(variants=variants, pending=pending)
    if pending:
        result["status"] = "insufficient_data"
    if not candidates:
        return result if pending else dict(result, status="no_feasible_plan")

    best = max(c[0] for c in candidates)
    leaders = [c for c in candidates if c[0] == best]
    if len(leaders) > 1:
        # (11а) Только при точном равенстве денег сравниваем закрытые разрывы целей.
        weights = _weights(goals)
        if weights is None:
            return dict(result, status="insufficient_data", missing=["goal_weights"],
                        tied=[list(c[4]) for c in leaders])
        leaders.sort(key=lambda c: (-_score(goals, weights, c[1]), c[2], c[3], c[4]))
    _, _, cost, _, group, winner = leaders[0]
    result.update(
        selected=list(group), cost=winner["cost"], effects=winner["effects"],
        worst_effect=winner["worst_effect"], worst_scenario=winner["worst_scenario"],
        required_hours=winner["required_hours"], hours_left=free - winner["required_hours"],
        cash=winner["cash"], service=winner["service"],
        progress={g: _progress(goals[g], leaders[0][1][g]["forecast"]) for g in goals},
        balances={c: text(x - cost) for c, x in limits.items()},
        certainty="optimal")  # перебраны все наборы
    return result


def _projects(s, codes):
    index, discount = number(s, "price_index"), number(s, "discount_rate")
    check(index > 0, "price_index")
    rows = field(s, "projects")
    check(isinstance(rows, dict) and len(rows) <= MAX_PROJECTS, "projects")
    projects = {}
    for k in sorted(rows):
        path, p = f"projects.{k}", rows[k]
        price = {c: number(field(p, "cost", path), c, f"{path}.cost") for c in codes}
        income = {c: number(field(p, "income", path), c, f"{path}.income", signed=True)
                  for c in codes}
        savings = number(p, "savings", path)
        admission, source = field(p, "admission", path), field(p, "source_allowed", path)
        check(admission in ADMISSIONS, f"{path}.admission")
        check(source is None or type(source) is bool, f"{path}.source_allowed")
        projects[k] = dict(
            hours=integer(field(p, "hours", path), f"{path}.hours"),
            reserve=max(price.values()),  # (9а)
            effects={c: (income[c] + savings - price[c] / index) / (1 + discount) for c in codes},
            admission=admission, source_allowed=source,
            expected=_increments(p, "expected", path),
            guaranteed=_increments(p, "guaranteed", path))
    return projects


def _increments(p, key, path):
    rows = field(p, key, path)
    return {g: number(rows, g, f"{path}.{key}", signed=True) for g in rows}


def _goals(s):
    goals = {}
    for g, row in field(s, "goals").items():
        path = f"goals.{g}"
        goal = {k: number(row, k, path) for k in ("base", "minimum", "target", "ceiling")}
        goal["unit"] = field(row, "unit", path)
        goal["weight"] = number(row, "weight", path) if row.get("weight") is not None else None
        goals[g] = goal
    return goals


def _service(goal, chosen, g):
    def total(kind):
        return min(goal["ceiling"], goal["base"] + sum((p[kind].get(g, ZERO) for p in chosen), ZERO))
    return dict(forecast=total("expected"), guaranteed=total("guaranteed"))


def _progress(goal, forecast):
    """Доля цели и закрытая часть разрыва, в процентах. Без разрыва второй доли нет."""
    gap = goal["target"] - goal["base"]
    closed = None if gap <= 0 else min(Fraction(1), max(ZERO, (forecast - goal["base"]) / gap))
    return dict(target_pct=text(100 * forecast / goal["target"]) if goal["target"] else None,
                closed_pct=None if closed is None else text(100 * closed))


def _violations(group, projects, goals, service, conflicts, cash, cost, need, free, limits):
    found = []

    def add(code, unit, required=None, available=None, **extra):
        row = dict(code=code, unit=unit, rule="(10)", **extra)
        if required is not None:
            row.update(required=text(required), available=text(available),
                       gap=text(required - available))
        found.append(row)

    for k in group:
        if projects[k]["admission"] != "allowed":
            add("admission_" + projects[k]["admission"], "permission", project=k)
        if projects[k]["source_allowed"] is not True:
            add("source" if projects[k]["source_allowed"] is False else "source_unknown",
                "permission", project=k)
    for pair, code in conflicts.items():
        if set(pair) <= set(group):
            add(code, "permission", projects=list(pair))
    for g, goal in goals.items():
        if service[g]["guaranteed"] < goal["minimum"]:
            add("service_min", goal["unit"], goal["minimum"], service[g]["guaranteed"], goal=g)
    common = min(limits.values())
    if cost > common:
        add("project_limit", "mln", cost, common, scenarios=[c for c in limits if cost > limits[c]])
    for row in cash:
        if cost * row["share"] > row["limit"]:
            add("cash_limit", "mln", cost * row["share"], row["limit"], date=row["date"])
    if need > free:
        add("capacity", "hours", Fraction(need), Fraction(free))
    return found


def _weights(goals):
    """Веса целей с разрывом. None — веса нужны, но не утверждены."""
    gaps = [g for g, goal in goals.items() if goal["target"] > goal["base"]]
    if len(gaps) <= 1:
        return {g: Fraction(1) for g in gaps}
    if any(goals[g]["weight"] is None for g in gaps):
        return None
    total = sum(goals[g]["weight"] for g in gaps)
    return {g: goals[g]["weight"] / total for g in gaps} if total else {}


def _score(goals, weights, service):
    return sum((w * max(ZERO, min(Fraction(1), (service[g]["forecast"] - goals[g]["base"])
                                  / (goals[g]["target"] - goals[g]["base"])))
                for g, w in weights.items()), ZERO)
