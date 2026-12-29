"""Нордгард. Отбор проектов в профилях report_v2 и expanded_v2.

Несколько целей, несовместимые заявки, касса на дату и допуск ведомств. Старый
профиль остаётся в nordgard_model.py. Все сравнения идут в точных дробях,
округляется только запись результата.
"""
from fractions import Fraction
from graphlib import CycleError, TopologicalSorter
from itertools import combinations

from .cash import payment_plan
from .effect import joint_output, net_effect, output
from .goal_weights import approved_weights
from .horizon import Horizon
from .nordgard_model import Invalid, check, day, field, integer
from .numbers import number, text
from .search import Budget, best_point, most

ZERO = Fraction(0)
ADMISSIONS = ("allowed", "denied", "unknown")
MAX_PROJECTS = 16  # полный перебор 2^n наборов
MAX_STEPS = 10_000  # шагов объёма у одного проекта
SEARCH_LIMIT = 4_000  # коробок на весь расчёт: дальше оптимум не объявляется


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
    _dependencies(projects, s["projects"])
    horizon = Horizon(s, projects, codes) if "future_years" in s or "resources" in s else None
    goals = _goals(s)
    joint = [dict(goal=field(row, "goal", f"joint[{i}]"), factor=number(row, "factor", f"joint[{i}]"),
                  projects=tuple(field(row, "projects", f"joint[{i}]")))
             for i, row in enumerate(s.get("joint", []))]
    check(all(set(row["projects"]) <= set(projects) and row["goal"] in goals for row in joint), "joint")
    cash = _cash(s)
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
                     s.get("payments"), s.get("committed") or [], horizon)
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
    for detail in ("volumes", "service_by_scenario", "goal_scores", "worst_goal_score", "years"):
        if detail in winner:
            result[detail] = winner[detail]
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
    result = []
    for i, row in enumerate(s.get("schedules") or []):
        path = f"schedules[{i}].left"
        left = field(row, "left", f"schedules[{i}]")
        check(isinstance(left, dict) and left, path)
        result.append({date: number(left, date, path, signed=True) for date in left})
    return result


def _cash(snapshot):
    """Доли нарастающим итогом относятся к смете без немедленного платежа."""
    rows = field(snapshot, "cash")
    check(isinstance(rows, list), "cash")
    result = []
    for i, row in enumerate(rows):
        path = f"cash[{i}]"
        date = field(row, "date", path)
        deadline = day(date, f"{path}.date")
        check(deadline.year == snapshot.get("year", deadline.year) and
              (not result or date > result[-1]["date"]), f"{path}.date")
        share = number(row, "share", path)
        check(share <= 1 and (not result or share >= result[-1]["share"]), f"{path}.share")
        result.append(dict(date=date, share=share, limit=number(row, "limit", path, signed=True)))
    return result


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
                 committed, horizon):
        self.projects, self.goals, self.joint, self.conflicts = projects, goals, joint, conflicts
        self.ways, self.free, self.common, self.limits, self.codes = ways, free, common, limits, codes
        self.weights, self.budget = _weights(goals), Budget(SEARCH_LIMIT)
        self.shift, self.committed = _shift(payments), committed
        self.horizon = horizon
        self.has_advance = any(p["upfront"] for p in projects.values())
        # Общий прогноз для всех сценариев не пересчитываем четыре раза.
        varies = any(isinstance(v, dict) for p in projects.values() for kind in ("expected", "guaranteed")
                     for v in p[kind].values())
        self.forecasts = codes if varies else [codes[0]]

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

        def level(kind, g, goal, code):
            # Прирост меняется с объёмом в одну сторону, поэтому крайний — на одном из концов.
            better, cap = (max, min) if goal["sign"] == 1 else (min, max)
            own = sum((better(_increment(self.projects[k], kind, g, x, code),
                              _increment(self.projects[k], kind, g, small[k], code))
                       for k, x in run.items()), ZERO)
            upper = run if goal["sign"] == 1 else small
            shared = sum((joint_output(row["factor"], [
                self.projects[k]["queues"] * upper.get(k, ZERO) for k in row["projects"]])
                for row in self.joint if row["goal"] == g), ZERO)
            return cap(goal["ceiling"], goal["base"] + own + shared)
        return {c: {g: dict(forecast=level("expected", g, goal, c), guaranteed=level("guaranteed", g, goal, c))
                    for g, goal in self.goals.items()} for c in self.forecasts}

    def _fits(self, cost, hours, group, shares):
        return (cost <= self.common and hours <= self.free
                and (not self.horizon or self.horizon.fits(group, shares))
                and any(all(self._due(cost, row, group, shares) <= row["limit"] for row in way)
                        for way in self.ways))

    def _due(self, cost, row, group, shares):
        if not self.has_advance:
            return cost * row["share"]
        upfront = self._sum(group, shares, "upfront")
        return upfront + (cost - upfront) * row["share"]

    def _closest_way(self, cost, group, shares):
        def shortage(way):
            return sum(max(ZERO, self._due(cost, row, group, shares) - row["limit"]) for row in way)
        return min(self.ways, key=shortage)

    def _safe(self, service):
        return all(goal["sign"] * (level[g]["guaranteed"] - goal["minimum"]) >= 0
                   for level in service.values() for g, goal in self.goals.items())

    # ----- ключи поиска: меньше — лучше -----

    def _key(self, group, point):
        shares = self._shares(group, point)
        cost, service = self._sum(group, shares, "reserve"), self._service(group, shares)
        if not self._fits(cost, self._sum(group, shares, "hours"), group, shares) or not self._safe(service):
            return None
        return self._rank(min(self._net(group, shares).values()), service, cost, group, shares)

    def _rank(self, worst, service, cost, group, shares):
        """Порядок ТЗ: деньги, цели, близость графика к заявкам, сумма, вектор сумм по кодам."""
        run = dict(zip(group, shares))
        amounts = tuple(p["reserve"] * run.get(k, ZERO) for k, p in self.projects.items())
        score = min(_score(self.goals, self.weights, level) for level in service.values()) if self.weights else ZERO
        return -worst, -score, self.shift(cost), cost, amounts

    def _floor(self, group, low, high):
        """Лучшее, на что можно рассчитывать внутри коробки объёмов."""
        first, last = self._shares(group, low), self._shares(group, high)
        cost, hours = self._sum(group, first, "reserve"), self._sum(group, first, "hours")
        service = self._service(group, last, first)
        if not self._fits(cost, hours, group, first) or not self._safe(service):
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
            for other in p["requires"]:
                if other not in group:
                    found.append(_row("dependency", "permission", project=k, predecessor=other))
                elif p["start"] and self.projects[other]["end"] > p["start"]:
                    found.append(_row("dependency_date", "permission", project=k, predecessor=other,
                                      date=p["start"], available_from=self.projects[other]["end"]))
        found += [_row("committed", "permission", project=k) for k in self.committed if k not in group]
        return found + [_row(code, "permission", projects=list(pair))
                        for pair, code in self.conflicts.items() if set(pair) <= set(group)]

    def _limits_broken(self, cost, hours, service, group, shares):
        found = []
        for code, level in service.items():
            for g, goal in self.goals.items():
                promised = level[g]["guaranteed"]
                extra = {"scenario": code} if len(service) > 1 else {}
                if goal["sign"] == 1 and promised < goal["minimum"]:
                    found.append(_row("service_min", goal["unit"], goal["minimum"], promised, goal=g, **extra))
                elif goal["sign"] == -1 and promised > goal["minimum"]:
                    found.append(_row("service_max", goal["unit"], promised, goal["minimum"], goal=g, **extra))
        if cost > self.common:
            found.append(_row("project_limit", "mln", cost, self.common,
                              scenarios=[c for c in self.limits if cost > self.limits[c]]))
        for row in self._closest_way(cost, group, shares):
            due = self._due(cost, row, group, shares)
            if due > row["limit"]:
                found.append(_row("cash_limit", "mln", due, row["limit"], date=row["date"]))
        if hours > self.free:
            found.append(_row("capacity", "hours", hours, Fraction(self.free)))
        if self.horizon:
            found.extend(self.horizon.violations(group, shares))
        return found

    def _reasons(self, group, ranges, bound):
        """Почему объёма нет. Деньги и часы судят по наименьшему объёму, гарантии — по наибольшему."""
        low, high = tuple(r[0] for r in ranges), tuple(r[1] for r in ranges)
        shares = self._shares(group, low)
        found = self._limits_broken(self._sum(group, shares, "reserve"), self._sum(group, shares, "hours"),
                                    self._service(group, self._shares(group, high), shares), group, shares)
        return low, found or [_volume_row("search_incomplete" if bound is not None else "no_volume")]

    def _plan(self, group, point, violations):
        shares = self._shares(group, point)
        cost, hours = self._sum(group, shares, "reserve"), self._sum(group, shares, "hours")
        service, net = self._service(group, shares), self._net(group, shares)
        if violations and not any(self.projects[k]["divisible"] for k in group):
            violations = violations + [row for row in self._limits_broken(cost, hours, service, group, shares)
                                       if row not in violations]
        way = self._closest_way(cost, group, shares)
        worst = min(net, key=net.get)
        representative = service[worst] if len(service) > 1 else service[self.codes[0]]

        def display(level):
            return {g: {k: text(x) for k, x in row.items()} for g, row in level.items()}

        variant = dict(
            projects=list(group), feasible=not violations, violations=violations,
            cost=text(cost), required_hours=_whole(hours),
            effects={c: text(x) for c, x in net.items()},
            worst_scenario=worst, worst_effect=text(net[worst]),
            cash=[dict(date=row["date"], required=text(self._due(cost, row, group, shares)), available=text(row["limit"]))
                  for row in way],
            service=display(representative))
        if self.horizon:
            variant["years"] = self.horizon.report(group, shares)
        if len(service) > 1:
            variant["service_by_scenario"] = {c: display(level) for c, level in service.items()}
        if self.weights and (len(service) > 1 or any(g["weight"] is not None for g in self.goals.values())):
            scores = {c: _score(self.goals, self.weights, service.get(c, representative)) for c in self.codes}
            variant.update(goal_scores={c: text(x) for c, x in scores.items()},
                           worst_goal_score=text(min(scores.values())))
        parts = {k: x for k, x in zip(group, shares) if self.projects[k]["divisible"]}
        if parts:
            variant["volumes"] = {k: {"volume": text(x * self.projects[k]["volume"]),
                                      "share_pct": text(100 * x)} for k, x in parts.items()}
        return dict(variant=variant, cost=cost, hours=hours, service=representative, tied=False)


def _row(code, unit, required=None, available=None, **extra):
    row = dict(code=code, unit=unit, rule="(10)", **extra)
    if required is not None:
        row.update(required=text(required), available=text(available), gap=text(required - available))
    return row


def _volume_row(code="no_volume"):
    return _row(code, "permission")


def _increment(project, kind, g, share, code):
    """Прирост услуги при части объёма: по кривой выпуска (7) или пропорционально."""
    curve = project["curves"].get(g)
    if curve is not None:
        return output(curve, project["queues"] * share)
    increment = project[kind].get(g, ZERO)
    return (increment[code] if isinstance(increment, dict) else increment) * share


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
            reserve=max(price.values()) + upfront, upfront=upfront,  # (9а)
            effects={c: net_effect([income[c] + saved - price[c] / index], [discount], upfront)
                     for c in codes},
            admission=admission, source_allowed=source, missing=missing,
            expected=_increments(p, "expected", path, codes),
            guaranteed=_increments(p, "guaranteed", path, codes),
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


def _dependencies(projects, rows):
    """Обязательные предшественники. Для датированной связи нужны оба конца."""
    for k, project in projects.items():
        row, path = rows[k], f"projects.{k}"
        requires = row.get("requires", [])
        check(isinstance(requires, list) and all(isinstance(s, str) and s in projects for s in requires)
              and len(set(requires)) == len(requires), f"{path}.requires")
        if "start" in row or "end" in row:
            start = day(field(row, "start", path), f"{path}.start")
            end = day(field(row, "end", path), f"{path}.end")
            check(start <= end, f"{path}.end")
        project.update(requires=requires, start=row.get("start"), end=row.get("end"))
    for k, project in projects.items():
        for other in project["requires"]:
            check(bool(project["start"]) == bool(projects[other]["end"]), f"projects.{k}.requires")
    try:
        TopologicalSorter({k: p["requires"] for k, p in projects.items()}).prepare()
    except CycleError as exc:
        raise Invalid("projects.requires: " + " → ".join(exc.args[1])) from exc


def _increments(p, key, path, codes):
    rows = field(p, key, path)
    check(isinstance(rows, dict), f"{path}.{key}")
    return {g: ({c: number(row, c, f"{path}.{key}.{g}", signed=True) for c in codes}
                if isinstance(row, dict) else number(rows, g, f"{path}.{key}", signed=True))
            for g, row in rows.items()}


def _goals(s):
    goals = {}
    rows = field(s, "goals")
    check(isinstance(rows, dict), "goals")
    weights = approved_weights(rows, s["goal_weights"]) if "goal_weights" in s else None
    for g, row in rows.items():
        path = f"goals.{g}"
        goal = {k: number(row, k, path) for k in ("base", "minimum", "target", "ceiling")}
        goal["unit"] = field(row, "unit", path)
        check(row.get("direction", "more") in ("more", "less"), f"{path}.direction")
        goal["sign"] = -1 if row.get("direction") == "less" else 1
        goal["weight"] = (weights[g] if weights is not None else
                          number(row, "weight", path) if row.get("weight") is not None else None)
        goals[g] = goal
    return goals


def _progress(goal, forecast):
    """Доля цели и закрытая часть разрыва, в процентах. Без разрыва второй доли нет."""
    gap = goal["target"] - goal["base"]
    closed = None if goal["sign"] * gap <= 0 else min(Fraction(1), max(ZERO, (forecast - goal["base"]) / gap))
    top, bottom = (forecast, goal["target"]) if goal["sign"] == 1 else (goal["target"], forecast)
    return dict(target_pct=text(100 * top / bottom) if bottom else None,
                closed_pct=None if closed is None else text(100 * closed))


def _weights(goals):
    """Веса целей с разрывом. None — веса нужны, но не утверждены."""
    gaps = [g for g, goal in goals.items() if goal["sign"] * (goal["target"] - goal["base"]) > 0]
    if len(gaps) == 1 and goals[gaps[0]]["weight"] is None:
        return {gaps[0]: Fraction(1)}
    if any(goals[g]["weight"] is None for g in gaps):
        return None
    total = sum(goals[g]["weight"] for g in gaps)
    return {g: goals[g]["weight"] / total for g in gaps} if total else {}


def _score(goals, weights, service):
    return sum((w * max(ZERO, min(Fraction(1), (service[g]["forecast"] - goals[g]["base"])
                                  / (goals[g]["target"] - goals[g]["base"])))
                for g, w in weights.items()), ZERO)
