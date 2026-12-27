"""Нордгард. Отбор проектов в профилях report_v2 и expanded_v2.

Несколько целей, несовместимые заявки, касса на дату и допуск ведомств. Старый
профиль остаётся в nordgard_model.py. Все сравнения идут в точных дробях,
округляется только запись результата.
"""
from decimal import Decimal, localcontext
from fractions import Fraction
from itertools import combinations

from .cash import payment_plan
from .effect import joint_output, net_effect, output
from .nordgard_model import Invalid, check, field, fmt, integer, money
from .search import Budget, best_point, most

ZERO = Fraction(0)
ADMISSIONS = ("allowed", "denied", "unknown")
MAX_PROJECTS = 16  # полный перебор 2^n наборов
MAX_STEPS = 10_000  # шагов объёма у одного проекта
SEARCH_LIMIT = 4_000  # коробок на весь расчёт: дальше оптимум не объявляется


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
    schedules = _schedules(s)
    gap = _cash_gap(s, schedules)
    if gap:
        return stop("cash_gap", rule="alpha_cash", **gap)

    hours = field(s, "hours")
    free = integer(field(hours, "total", "hours"), "hours.total")
    for key in ("committed", "emergency_used", "emergency_reserved"):
        free -= integer(field(hours, key, "hours"), f"hours.{key}")
    result["available_hours"] = free
    if free < 0:
        return stop("resource_gap", gap=-free, rule="alpha_resource")

    projects = _projects(s, codes)
    goals = _goals(s)
    joint = [dict(goal=field(row, "goal", f"joint[{i}]"), factor=number(row, "factor", f"joint[{i}]"),
                  projects=tuple(field(row, "projects", f"joint[{i}]")))
             for i, row in enumerate(s.get("joint", []))]
    check(all(set(row["projects"]) <= set(projects) and row["goal"] in goals for row in joint), "joint")
    cash = [dict(date=field(row, "date", f"cash[{i}]"), share=number(row, "share", f"cash[{i}]"),
                 limit=number(row, "limit", f"cash[{i}]", signed=True))
            for i, row in enumerate(field(s, "cash"))]
    usable = [left for left in schedules if min(left.values()) >= 0] or [{}]
    ways = [[{**row, "limit": left.get(row["date"], row["limit"])} for row in cash] for left in usable]
    check(all(row["limit"] >= 0 for way in ways for row in way), "cash")
    conflicts = {tuple(pair): code for key, code in (("incompatible", "incompatible"),
                                                     ("unclear_pairs", "pair_unknown"))
                 for pair in field(s, key)}
    check(all(len(p) == 2 and set(p) <= set(projects) for p in conflicts), "incompatible")

    # Ответа нет — нет и согласия: такой проект не участвует, а итог предварительный.
    pending = [k for k, p in projects.items()
               if p["admission"] == "unknown" or p["source_allowed"] is None or p["missing"]]
    pending += unconfirmed  # суммы вне отбора, которые ещё не подтверждены
    pending += ["+".join(pair) for pair, code in conflicts.items() if code == "pair_unknown"]
    choice = _Choice(projects, goals, joint, conflicts, ways, free, common, limits, codes,
                     s.get("payments"), s.get("committed") or [])
    variants, candidates, open_bounds = [], [], []
    for size in range(len(projects) + 1):
        for group in combinations(projects, size):
            plan, key, bound = choice.best(group)
            if bound is not None:
                open_bounds.append(bound)
            variants.append(plan["variant"])
            if key is not None:
                candidates.append((key, group, plan))

    # Остаток, который есть при любом допустимом плане: общий предел один на все сценарии.
    result.update(variants=variants, pending=pending,
                  spare={c: text(x - common) for c, x in limits.items()})
    if pending:
        result["status"] = "insufficient_data"
    if not candidates:
        return result if pending else dict(
            result, status="search_incomplete" if open_bounds else "no_feasible_plan")

    best = min(key[0] for key, _, _ in candidates)
    leaders = [row for row in candidates if row[0][0] == best]
    if choice.weights is None and (len(leaders) > 1 or leaders[0][2]["tied"]):
        # (11а) Финансовая ничья решается по целям, а их веса не утверждены.
        return dict(result, status="insufficient_data", missing=["goal_weights"],
                    tied=[list(row[1]) for row in leaders])
    key, group, plan = min(leaders, key=lambda row: (row[0], row[1]))
    winner = plan["variant"]
    result.update(
        selected=list(group), cost=winner["cost"], effects=winner["effects"],
        worst_effect=winner["worst_effect"], worst_scenario=winner["worst_scenario"],
        required_hours=winner["required_hours"], hours_left=_whole(free - plan["hours"]),
        cash=winner["cash"], service=winner["service"],
        progress={g: _progress(goals[g], plan["service"][g]["forecast"]) for g in goals},
        balances={c: text(x - plan["cost"]) for c, x in limits.items()},
        certainty="optimal")
    if "volumes" in winner:
        result["volumes"] = winner["volumes"]
    better = [bound for bound in open_bounds if bound < key]
    if better:
        # Поиск остановлен раньше доказательства: план допустим, но оптимум не объявляется.
        limit = max(-best, max(-bound[0] for bound in better))
        result.update(certainty="bounded", bound=text(limit), bound_gap=text(limit + best))
        if not pending:
            result["status"] = "search_incomplete"
    return result


def _schedules(s):
    """Свободная касса по срокам для каждого разрешённого графика обязательств."""
    return [{day: number(row["left"], day, f"schedules[{i}]", signed=True) for day in row["left"]}
            for i, row in enumerate(s.get("schedules") or [])]


def _cash_gap(s, schedules):
    """Первый непокрытый срок. Общая касса не сошлась, только если не подходит ни один график."""
    gaps = []
    for i, row in enumerate(s.get("calendar", [])):
        left = number(row, "left", f"calendar[{i}]", signed=True)
        if left < 0 and not (schedules and row.get("source") == "GENERAL"):
            gaps.append((row["date"], i, dict(gap=text(-left), date=row["date"], source=row.get("source"),
                                              codes=row.get("codes", []))))
    if schedules and all(min(left.values()) < 0 for left in schedules):
        first = [min((day, -left[day]) for day in left if left[day] < 0) for left in schedules]
        # Показываем график, который продержится дольше, а при равенстве — с меньшей нехваткой.
        day, amount = max(first, key=lambda x: (x[0], -x[1]))
        codes = [c for row in s.get("calendar", []) if row["date"] == day and row.get("source") == "GENERAL"
                 for c in row.get("codes", [])]
        gaps.append((day, len(s.get("calendar", [])), dict(gap=text(amount), date=day, source="GENERAL",
                                                   codes=codes)))
    return min(gaps)[2] if gaps else None


def _whole(x):
    """Целые часы остаются числом, дробные записываются точной строкой."""
    return int(x) if x.denominator == 1 else text(x)


class _Choice:
    """Лучший объём каждого набора. Неделимый проект берётся целиком."""

    def __init__(self, projects, goals, joint, conflicts, ways, free, common, limits, codes, payments,
                 committed):
        self.projects, self.goals, self.joint, self.conflicts = projects, goals, joint, conflicts
        self.ways, self.free, self.common, self.limits, self.codes = ways, free, common, limits, codes
        self.weights, self.budget = _weights(goals), Budget(SEARCH_LIMIT)
        self.shift, self.committed = _shift(payments), committed

    def best(self, group):
        """(план, ключ, граница): ключ None — набор недопустим, граница None — ответ доказан."""
        parts = [self.projects[k] for k in group]
        ranges = [p["steps"] for p in parts]
        blocked = self._permissions(group)
        if blocked or any(low > high for low, high in ranges):
            ends = tuple(high for _, high in ranges)
            return self._plan(group, ends, blocked or [_volume_row()]), None, None
        key, point, bound = best_point(
            ranges, lambda p: self._key(group, p), lambda a, b: self._floor(group, a, b), self.budget)
        if key is None:
            return self._plan(group, *self._reasons(group, ranges, bound)), None, bound
        plan = self._plan(group, point, [])
        if self.weights is None and any(low < high for low, high in ranges):
            # Самый дорогой план с тем же эффектом. Если он другой, деньги выбор не решили.
            _, other, rest = best_point(
                ranges, lambda p: self._costly(group, p, key[0]),
                lambda a, b: self._costly_floor(group, a, b, key[0]), self.budget)
            plan["tied"] = other != point
            if rest is not None and bound is None:
                bound = key[:1]  # деньги доказаны, а единственность плана нет
        return plan, key, bound

    # ----- суммы по набору -----

    def _shares(self, group, point):
        return [self.projects[k]["low"] + step * self.projects[k]["step"]
                for k, step in zip(group, point)]

    def _sum(self, group, shares, name):
        return sum((self.projects[k][name] * x for k, x in zip(group, shares)), ZERO)

    def _net(self, group, shares):
        # (11) Сначала складываем эффекты внутри сценария.
        return {c: sum((self.projects[k]["effects"][c] * x for k, x in zip(group, shares)), ZERO)
                for c in self.codes}

    def _service(self, group, shares, least=None):
        """Уровень услуг. С least — наибольший возможный при объёмах от least до shares."""
        run, small = dict(zip(group, shares)), dict(zip(group, least or shares))

        def level(kind, g, goal):
            # Прирост меняется с объёмом в одну сторону, поэтому крайний — на одном из концов.
            own = sum((max(_increment(self.projects[k], kind, g, x),
                           _increment(self.projects[k], kind, g, small[k])) for k, x in run.items()), ZERO)
            shared = sum((joint_output(row["factor"], [
                self.projects[k]["queues"] * run.get(k, ZERO) for k in row["projects"]])
                for row in self.joint if row["goal"] == g), ZERO)
            return min(goal["ceiling"], goal["base"] + own + shared)
        return {g: dict(forecast=level("expected", g, goal), guaranteed=level("guaranteed", g, goal))
                for g, goal in self.goals.items()}

    def _fits(self, cost, hours):
        return (cost <= self.common and hours <= self.free
                and any(all(cost * row["share"] <= row["limit"] for row in way) for way in self.ways))

    def _safe(self, service):
        return all(service[g]["guaranteed"] >= goal["minimum"] for g, goal in self.goals.items())

    # ----- ключи поиска: меньше — лучше -----

    def _key(self, group, point):
        shares = self._shares(group, point)
        cost, service = self._sum(group, shares, "reserve"), self._service(group, shares)
        if not self._fits(cost, self._sum(group, shares, "hours")) or not self._safe(service):
            return None
        return self._rank(min(self._net(group, shares).values()), service, cost, group, shares)

    def _rank(self, worst, service, cost, group, shares):
        """Порядок ТЗ: деньги, цели, близость графика к заявкам, сумма, вектор сумм по кодам."""
        run = dict(zip(group, shares))
        amounts = tuple(p["reserve"] * run.get(k, ZERO) for k, p in self.projects.items())
        score = _score(self.goals, self.weights, service) if self.weights else ZERO
        return -worst, -score, self.shift(cost), cost, amounts

    def _floor(self, group, low, high):
        """Лучшее, на что можно рассчитывать внутри коробки объёмов."""
        first, last = self._shares(group, low), self._shares(group, high)
        cost, hours = self._sum(group, first, "reserve"), self._sum(group, first, "hours")
        service = self._service(group, last, first)
        if not self._fits(cost, hours) or not self._safe(service):
            return None
        return self._rank(self._ceiling(group, first, last, cost, hours), service, cost, group, first)

    def _ceiling(self, group, first, last, cost, hours):
        """Верхняя граница худшего эффекта: объёмы дробятся, ресурс проверяется по одному."""
        spans = [b - a for a, b in zip(first, last)]
        money = max(min([self.common, *(row["limit"] / row["share"] for row in way if row["share"] > 0)])
                    for way in self.ways)
        parts = [self.projects[k] for k in group]
        base = self._net(group, first)
        return min(base[c] + min(
            most([p["effects"][c] for p in parts], [p["reserve"] for p in parts], spans, money - cost),
            most([p["effects"][c] for p in parts], [p["hours"] for p in parts], spans, self.free - hours))
            for c in self.codes)

    def _costly(self, group, point, worst):
        key = self._key(group, point)
        return None if key is None or key[0] > worst else (-key[3], point)

    def _costly_floor(self, group, low, high, worst):
        floor = self._floor(group, low, high)
        if floor is None or floor[0] > worst:
            return None
        return (-self._sum(group, self._shares(group, high), "reserve"), low)

    # ----- объяснение -----

    def _permissions(self, group):
        found = []
        for k in group:
            p = self.projects[k]
            if p["admission"] != "allowed":
                found.append(_row("admission_" + p["admission"], "permission", project=k))
            if p["source_allowed"] is not True:
                found.append(_row("source" if p["source_allowed"] is False else "source_unknown",
                                  "permission", project=k))
            if p["missing"]:
                found.append(_row("estimate_unknown", "permission", project=k))
        found += [_row("committed", "permission", project=k) for k in self.committed if k not in group]
        return found + [_row(code, "permission", projects=list(pair))
                        for pair, code in self.conflicts.items() if set(pair) <= set(group)]

    def _limits_broken(self, cost, hours, service):
        found = [_row("service_min", goal["unit"], goal["minimum"], service[g]["guaranteed"], goal=g)
                 for g, goal in self.goals.items() if service[g]["guaranteed"] < goal["minimum"]]
        if cost > self.common:
            found.append(_row("project_limit", "mln", cost, self.common,
                              scenarios=[c for c in self.limits if cost > self.limits[c]]))
        broken = [[row for row in way if cost * row["share"] > row["limit"]] for way in self.ways]
        closest = min(broken, key=lambda rows: sum((cost * r["share"] - r["limit"] for r in rows), ZERO))
        found += [_row("cash_limit", "mln", cost * row["share"], row["limit"], date=row["date"])
                  for row in closest]
        if hours > self.free:
            found.append(_row("capacity", "hours", hours, Fraction(self.free)))
        return found

    def _reasons(self, group, ranges, bound):
        """Почему объёма нет. Деньги и часы судят по наименьшему объёму, гарантии — по наибольшему."""
        low, high = tuple(r[0] for r in ranges), tuple(r[1] for r in ranges)
        shares = self._shares(group, low)
        found = self._limits_broken(self._sum(group, shares, "reserve"), self._sum(group, shares, "hours"),
                                    self._service(group, self._shares(group, high), shares))
        return low, found or [_volume_row("search_incomplete" if bound is not None else "no_volume")]

    def _plan(self, group, point, violations):
        shares = self._shares(group, point)
        cost, hours = self._sum(group, shares, "reserve"), self._sum(group, shares, "hours")
        service, net = self._service(group, shares), self._net(group, shares)
        if violations and not any(self.projects[k]["divisible"] for k in group):
            violations = violations + [row for row in self._limits_broken(cost, hours, service)
                                       if row not in violations]
        way = next((w for w in self.ways if all(cost * r["share"] <= r["limit"] for r in w)), self.ways[0])
        worst = min(net, key=net.get)
        variant = dict(
            projects=list(group), feasible=not violations, violations=violations,
            cost=text(cost), required_hours=_whole(hours),
            effects={c: text(x) for c, x in net.items()},
            worst_scenario=worst, worst_effect=text(net[worst]),
            cash=[dict(date=row["date"], required=text(cost * row["share"]), available=text(row["limit"]))
                  for row in way],
            service={g: {k: text(x) for k, x in row.items()} for g, row in service.items()})
        parts = {k: x for k, x in zip(group, shares) if self.projects[k]["divisible"]}
        if parts:
            variant["volumes"] = {k: {"volume": text(x * self.projects[k]["volume"]),
                                      "share_pct": text(100 * x)} for k, x in parts.items()}
        return dict(variant=variant, cost=cost, hours=hours, service=service, tied=False)


def _row(code, unit, required=None, available=None, **extra):
    row = dict(code=code, unit=unit, rule="(10)", **extra)
    if required is not None:
        row.update(required=text(required), available=text(available), gap=text(required - available))
    return row


def _volume_row(code="no_volume"):
    return _row(code, "permission")


def _increment(project, kind, g, share):
    """Прирост услуги при части объёма: по кривой выпуска (7) или пропорционально."""
    curve = project["curves"].get(g)
    if curve is not None:
        return output(curve, project["queues"] * share)
    return project[kind].get(g, ZERO) * share


def _shift(payments):
    """Насколько придётся сдвинуть заявленные платежи, если проектам нужна сумма cost."""
    if not payments or not payments.get("movable"):
        return lambda cost: ZERO
    known = {}

    def shift(cost):
        if cost not in known:
            found = payment_plan(payments, cost)
            known[cost] = ZERO if found is None else found[1]
        return known[cost]
    return shift


def _projects(s, codes):
    index, discount = number(s, "price_index"), number(s, "discount_rate")
    check(index > 0, "price_index")
    rows = field(s, "projects")
    check(isinstance(rows, dict) and len(rows) <= MAX_PROJECTS, "projects")
    projects = {}
    for k in sorted(rows):
        path, p = f"projects.{k}", rows[k]
        admission, source = field(p, "admission", path), field(p, "source_allowed", path)
        check(admission in ADMISSIONS, f"{path}.admission")
        check(source is None or type(source) is bool, f"{path}.source_allowed")
        cost, gain, savings = field(p, "cost", path), field(p, "income", path), field(p, "savings", path)
        # Пустая смета — не ноль: такой проект ждёт сведений (B02).
        missing = savings is None or any(rows is None or None in (field(rows, c, path) for c in codes)
                                         for rows in (cost, gain))
        price = {c: ZERO if missing else number(cost, c, f"{path}.cost") for c in codes}
        income = {c: ZERO if missing else number(gain, c, f"{path}.income", signed=True) for c in codes}
        saved = ZERO if missing else number(p, "savings", path)
        upfront = number(p, "upfront", path) if p.get("upfront") is not None else ZERO
        projects[k] = dict(
            hours=Fraction(integer(field(p, "hours", path), f"{path}.hours")),
            reserve=max(price.values()) + upfront,  # (9а)
            effects={c: net_effect([income[c] + saved - price[c] / index], [discount], upfront)
                     for c in codes},
            admission=admission, source_allowed=source, missing=missing,
            expected=_increments(p, "expected", path),
            guaranteed=_increments(p, "guaranteed", path),
            queues=number(p, "queues", path) if p.get("queues") is not None else Fraction(1),
            curves={g: number(p["curves"], g, f"{path}.curves") for g in p.get("curves") or {}},
            **_volume(p.get("volume"), f"{path}.volume"))
    return projects


def _volume(row, path):
    """Доли полного объёма: low + step × номер. Неделимый проект — один шаг, весь объём."""
    if row is None:
        return dict(divisible=False, volume=Fraction(1), low=Fraction(1), step=ZERO, steps=(0, 0))
    full, low, step = (number(row, key, path) for key in ("max", "min", "step"))
    check(full > 0 and step > 0 and low <= full, path)
    last = (full - low) // step
    check(last <= MAX_STEPS, f"{path}.step")
    # Нулевой объём — это отказ от проекта, его проверяет набор без него.
    return dict(divisible=True, volume=full, low=low / full, step=step / full,
                steps=(0 if low > 0 else 1, int(last)))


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


def _progress(goal, forecast):
    """Доля цели и закрытая часть разрыва, в процентах. Без разрыва второй доли нет."""
    gap = goal["target"] - goal["base"]
    closed = None if gap <= 0 else min(Fraction(1), max(ZERO, (forecast - goal["base"]) / gap))
    return dict(target_pct=text(100 * forecast / goal["target"]) if goal["target"] else None,
                closed_pct=None if closed is None else text(100 * closed))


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
