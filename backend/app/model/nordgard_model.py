"""Нордгард. Годовой бюджет, отдельный календарь и отбор проектов."""
from datetime import date
from decimal import Decimal, localcontext
from itertools import combinations

D = Decimal


class Invalid(ValueError):
    pass


def check(condition, path):
    if not condition:
        raise Invalid(path)


def field(obj, key, path=""):
    name = f"{path}.{key}" if path else key
    check(isinstance(obj, dict) and key in obj, name)
    return obj[key]


def money(value, path, signed=False):
    check(isinstance(value, str), path)
    try:
        x = D(value)
    except ArithmeticError:
        raise Invalid(path)
    check(x.is_finite() and (signed or x >= 0), path)
    return x


def integer(value, path):
    check(type(value) is int and value >= 0, path)
    return value


def fmt(x):
    if not x:
        return "0"
    s = format(x, "f")
    return s.rstrip("0").rstrip(".") if "." in s else s


def day(value, path):
    try:
        d = date.fromisoformat(value)
    except (TypeError, ValueError):
        raise Invalid(path)
    check(d.isoformat() == value, path)
    return d


def current_cost(b):
    # α1: сводная строка имеет приоритет над детализацией.
    if "current_payments" in b:
        return money(b["current_payments"], "current_payments")
    rows = field(b, "details")
    check(isinstance(rows, list), "details")
    total = D(0)
    for i, row in enumerate(rows):
        path = f"details[{i}]"
        def val(key):
            return money(field(row, key, path), path + "." + key)
        total += val("volume") * val("tariff") + val("fixed")
    return total


def alpha(b, code):
    path = "scenarios." + code
    s = field(field(b, "scenarios"), code, "scenarios")

    def scenario(key):
        return money(field(s, key, path), path + "." + key)

    # В первых снимках общие для всех сценариев поля стояли в корне.
    # Новый формат передаёт весь набор условий для каждого сценария.
    terms = s if "income_items" in s else b

    def base(key):
        return money(field(terms, key), key)

    items = field(terms, "income_items")
    check(isinstance(items, dict), "income_items")
    tax = scenario("profit_base") * base("tax_pct") * base("collection_pct") / 10000
    income = sum((money(x, f"income_items.{k}") for k, x in items.items()), tax)
    cap = (income + scenario("fund_transfer") + base("opening_balance")
           + base("borrowing") - base("fund_contribution") - base("withheld"))

    # ЦБ2. В июле ставка меняется ровно на половине расчётного года.
    start = day(field(s, "effective_date", path), path + ".effective_date")
    check(start.year == integer(field(b, "year"), "year")
          and start.month in (1, 7) and start.day == 1, path + ".effective_date")
    rate = scenario("rate_pct")
    average = rate if start.month == 1 else (base("initial_rate_pct") + rate) / 2
    interest = base("debt") * (average + base("margin_pp")) / 100
    obligations = current_cost(b) + money(field(b, "repayment"), "repayment") + interest
    reserve, aid = scenario("reserve"), scenario("aid")
    limit = cap - obligations - reserve - aid
    return {k: fmt(v) for k, v in dict(
        profit_tax=tax, income=income, payment_cap=cap, rate_pct=rate,
        interest=interest, obligations=obligations, reserve=reserve,
        aid=aid, limit=limit).items()}


def calendar(b):
    """К1, α3, (3а). Снимки без разбивки договоров сохраняют прежний алгоритм."""
    dates = field(b, "dates")
    check(isinstance(dates, list) and dates, "dates")
    days = [day(x, f"dates[{i}]") for i, x in enumerate(dates)]
    check(days == sorted(set(days)), "dates")
    n = len(days)

    def series(key):
        xs = field(b, key)
        check(isinstance(xs, list) and len(xs) == n, key)
        return [money(x, f"{key}[{i}]") for i, x in enumerate(xs)]

    cash, fixed = series("cumulative_cash"), series("fixed")
    interest, request = series("interest"), series("flexible_requested")
    check(cash == sorted(cash), "cumulative_cash")
    if "flexible_contracts" in b:
        from .legacy_cash import contract_calendar
        return contract_calendar(b["flexible_contracts"], dates, cash, fixed, interest, request)
    first = integer(field(b, "first_flexible_index"), "first_flexible_index")
    check(first < n and not any(request[:first]), "first_flexible_index")
    approved, paid = [], []
    mandatory = assigned = D(0)
    total = sum(request)
    for i, available in enumerate(cash):
        mandatory += fixed[i] + interest[i]
        required = mandatory + (total if i == n - 1 else 0)
        if required > available:
            return dict(status="cash_gap", date=dates[i], rule="alpha_cash",
                        required=fmt(required), available=fmt(available),
                        gap=fmt(required - available), selected=[])
        # Оставляем максимум заявки на исходных датах. Если позднее
        # обязательный платёж вытесняет часть заявки, двигаем её в конец.
        approved.append(request[i])
        assigned += request[i]
        excess = assigned + mandatory - available
        for j in range(i, first - 1, -1):
            if excess <= 0:
                break
            shift = min(excess, approved[j])
            approved[j] -= shift
            assigned -= shift
            excess -= shift
    approved[-1] += total - assigned
    running = D(0)
    for i, x in enumerate(approved):
        running += fixed[i] + interest[i] + x
        assert running <= cash[i]
        paid.append(fmt(running))
    return dict(status="ok", dates=dates.copy(), flexible_approved=list(map(fmt, approved)),
                cumulative_payments=paid, deviation=fmt(sum(abs(x-y) for x,y in zip(approved, request))))


def calculate(snapshot, scenario_codes):
    """Единственная точка входа. На выходе только JSON-совместимые типы."""
    try:
        with localcontext() as ctx:
            ctx.prec = 50
            codes = scenario_codes
            check(isinstance(codes, list) and codes and
                  all(isinstance(c, str) and c for c in codes)
                  and len(set(codes)) == len(codes), "scenario_codes")
            kind = field(snapshot, "example")
            if kind == "cash":
                return calendar(snapshot)
            check(kind == "budget", "example")
            return budget(snapshot, sorted(codes))
    except Invalid as exc:
        return dict(status="invalid_input", errors=[{"path": str(exc)}], selected=[])
    except ArithmeticError:
        return dict(status="invalid_input", errors=[{"path": "snapshot"}], selected=[])


def budget(b, codes):
    rows = {c: alpha(b, c) for c in codes}
    limits = {c: D(row["limit"]) for c, row in rows.items()}
    common = min(limits.values())
    result = dict(status="ok", alpha=rows, limits={c: fmt(x) for c,x in limits.items()},
                  common_limit=fmt(common), selected=[])
    if common < 0:
        return dict(result, status="budget_gap", gap=fmt(-common), rule="alpha_budget")
    free = integer(field(b, "hours"), "hours")
    for key in ("committed_hours", "emergency_used", "emergency_reserved"):
        free -= integer(field(b, key), key)
    result["available_hours"] = free
    if free < 0:
        return dict(result, status="resource_gap", gap=-free, rule="alpha_resource")
    projects = field(b, "projects")
    check(isinstance(projects, list), "projects")
    # Без заявок минимум услуги тоже обязателен: пустой набор проходит общий отбор.
    # Снимок без данных об услуге — это расчёт одних лимитов «Альфы».
    if not projects and "min_patients" not in b:
        return result
    return select(b, codes, limits, free, result)


def select(b, codes, limits, free, result):
    base = integer(field(b, "base_patients"), "base_patients")
    minimum = integer(field(b, "min_patients"), "min_patients")
    target = integer(b.get("target_patients", base), "target_patients")
    discount = money(field(b, "discount_rate"), "discount_rate")
    costs, effects, hours, patients, allowed = {}, {}, {}, {}, {}
    for i, p in enumerate(b["projects"]):
        path = f"projects[{i}]"
        k = field(p, "code", path)
        check(isinstance(k, str) and k and k not in costs, path + ".code")
        hours[k] = integer(field(p, "hours", path), path + ".hours")
        patients[k] = integer(field(p, "patients", path), path + ".patients")
        allowed[k] = p.get("source_allowed", True)
        check(type(allowed[k]) is bool, path + ".source_allowed")
        price = field(p, "cost", path)
        gross = field(p, "gross_benefit", path)
        expenses, effects[k] = [], {}
        for c in codes:
            value = field(price, c, path + ".cost") if isinstance(price, dict) else price
            cost = money(value, path + ".cost" + ("." + c if isinstance(price, dict) else ""))
            expenses.append(cost)
            benefit = money(field(gross, c, path + ".gross_benefit"),
                            path + ".gross_benefit." + c, signed=True)
            effects[k][c] = benefit / (1 + discount) - cost
        costs[k] = max(expenses)  # (9а) максимум отдельно для каждой сметы

    keys = sorted(costs)
    variants, candidates = [], []
    for size in range(len(keys) + 1):
        for group in combinations(keys, size):
            cost = sum((costs[k] for k in group), D(0))
            count = base + sum(patients[k] for k in group)
            need = sum(hours[k] for k in group)
            violations = []
            if count < minimum:
                violations.append(dict(code="service_min", required=minimum, actual=count,
                                       unit="patients", rule="(10)"))
            if cost > min(limits.values()):
                violations.append(dict(code="project_limit", required=fmt(cost),
                                       available=result["common_limit"], unit="mln", rule="(10)",
                                       scenarios=[c for c in codes if cost > limits[c]]))
            if need > free:
                violations.append(dict(code="capacity", required=need, available=free,
                                       unit="hours", rule="(10)"))
            for k in group:
                if not allowed[k]:
                    violations.append(dict(code="source", project=k, rule="(10)",
                                           required=True, available=False, unit="permission"))
            v = dict(projects=list(group), cost=fmt(cost), patients=count,
                     required_hours=need, feasible=not violations, violations=violations)
            # Приведённый эффект нужен и для объяснения отклонённых вариантов.
            net = {c: sum((effects[k][c] for k in group), D(0)) for c in codes}
            worst = min(net, key=net.get)
            v.update(effects={c: fmt(x) for c, x in net.items()}, worst_scenario=worst,
                     worst_effect=fmt(net[worst]))
            variants.append(v)
            if violations:
                v["decision"] = "infeasible"
                continue
            # (11а) Одна общая цель с единичным весом. График фиксирован.
            score = min(D(1), D(count-base)/(target-base)) if target > base else D(0)
            v["goal_score"] = fmt(score)
            amounts = tuple(costs[k] if k in group else D(0) for k in keys)
            candidates.append(((-net[worst], -score, cost, amounts, group), v))

    result["variants"] = variants
    if not candidates:
        return dict(result, status="no_feasible_plan")
    rank, winner = min(candidates, key=lambda pair: pair[0])
    reasons = ["worst_effect", "goal_score", "cost", "allocations", "codes"]
    for other, v in candidates:
        v["decision"] = next((r for r,a,z in zip(reasons, rank, other) if a != z), "selected")
    for key in ("projects", "worst_effect", "worst_scenario"):
        result["selected" if key == "projects" else key] = winner[key]
    result["balances"] = {c: fmt(x - rank[2]) for c,x in limits.items()}
    for c, row in result["alpha"].items():
        spent = sum(D(row[k]) for k in ("obligations", "reserve", "aid"))
        assert spent + rank[2] + D(result["balances"][c]) == D(row["payment_cap"])
    return result
