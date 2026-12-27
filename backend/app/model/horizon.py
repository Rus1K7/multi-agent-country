"""Один выбор объёмов для всех лет, территорий и сценариев (9), (9а), (10).

Свободные лимиты уже очищены от обязательств в «Альфе». У каждой строки резерва
свой максимум цен, но в эффект входит фактическая цена соответствующего сценария.
"""
from dataclasses import dataclass
from fractions import Fraction

from .nordgard_model import check, day, field, integer
from .numbers import number, text


def _total(values, group, shares):
    return sum((values[k] * x for k, x in zip(group, shares)), Fraction(0))


def _amounts(row, key, path, codes):
    values = field(row, key, path)
    if isinstance(values, dict):
        return {c: number(values, c, f"{path}.{key}") for c in codes}
    return dict.fromkeys(codes, number(row, key, path))


def _label(row, key, path):
    value = field(row, key, path)
    check(isinstance(value, str) and value.strip(), f"{path}.{key}")
    return value


@dataclass
class Capacity:
    key: dict
    available: dict
    needs: dict

    def fits(self, group, shares):
        return _total(self.needs, group, shares) <= min(self.available.values())

    def gap(self, group, shares):
        required = _total(self.needs, group, shares)
        limit = min(self.available.values())
        if required > limit:
            return dict(self.key, rule="(10)", required=text(required), available=text(limit),
                        gap=text(required - limit), scenarios=[c for c, x in self.available.items() if required > x])

    def report(self, group, shares):
        required = _total(self.needs, group, shares)
        return dict(self.key, required=text(required),
                    by_scenario={c: dict(available=text(x), left=text(x - required))
                                 for c, x in self.available.items()})


def _resources(row, path, year, projects, codes):
    """Мощности проверяются раздельно, единицы и территории не суммируются."""
    resources = row.get("resources", [])
    check(isinstance(resources, list), f"{path}resources")
    seen = set()
    for i, resource in enumerate(resources):
        name = f"{path}resources[{i}]"
        keys = {k: _label(resource, k, name) for k in ("resource", "territory", "unit")}
        key = (keys["resource"], keys["territory"])
        check(key not in seen, name)
        seen.add(key)
        needs = field(resource, "needs", name)
        check(isinstance(needs, dict) and needs.keys() == projects.keys(), f"{name}.needs")
        yield Capacity(dict(keys, code="resource", year=year), _amounts(resource, "available", name, codes),
                       {k: number(needs, k, f"{name}.needs") for k in projects})


class Horizon:
    """Составить дополнительные ограничения до начала поиска. Снимок входов не изменяется."""

    def __init__(self, snapshot, projects, codes):
        first = integer(field(snapshot, "year"), "year")
        check(1 <= first <= 9999, "year")
        future = snapshot.get("future_years", [])
        check(isinstance(future, list) and first + len(future) <= 9999, "future_years")
        self.capacities = list(_resources(snapshot, "", first, projects, codes))
        self.effects = {first: {c: {k: p["effects"][c] for k, p in projects.items()} for c in codes}}
        factor = 1 + number(snapshot, "discount_rate")
        for i, row in enumerate(future):
            path, year = f"future_years[{i}]", first + i + 1
            check(integer(field(row, "year", path), f"{path}.year") == year, f"{path}.year")
            factor *= 1 + number(row, "discount_rate", path)
            index = number(row, "price_index", path)
            check(index > 0, f"{path}.price_index")
            plans = field(row, "projects", path)
            check(isinstance(plans, dict) and plans.keys() == projects.keys(), f"{path}.projects")
            self.effects[year] = {c: {} for c in codes}
            reserved, hours = {}, {}
            for k, project in projects.items():
                item, name = plans[k], f"{path}.projects.{k}"
                check(isinstance(item, dict) and not item.keys() - {"cost", "hours", "income", "savings"}, name)
                hours[k] = integer(field(item, "hours", name), f"{name}.hours")
                cost = _amounts(item, "cost", name, codes)
                reserved[k] = max(cost.values())
                income = field(item, "income", name)
                savings = _amounts(item, "savings", name, codes)
                for c in codes:
                    flow = number(income, c, f"{name}.income", signed=True) + savings[c] - cost[c] / index
                    self.effects[year][c][k] = flow / factor
                    # projects — внутренняя таблица отбора, она же используется для верхней границы.
                    project["effects"][c] += flow / factor

            self.capacities.extend([
                Capacity(dict(code="project_limit", year=year, unit="mln"),
                         _amounts(row, "limits", path, codes), reserved),
                Capacity(dict(code="capacity", year=year, unit="hours"),
                         _amounts(row, "available_hours", path, codes), hours),
            ])
            self._cash(row, path, year, reserved, codes)
            self.capacities.extend(_resources(row, f"{path}.", year, projects, codes))

    def _cash(self, row, path, year, reserved, codes):
        cash = field(row, "cash", path)
        check(isinstance(cash, list), f"{path}.cash")
        previous, paid = None, dict.fromkeys(reserved, 0)
        for i, entry in enumerate(cash):
            name = f"{path}.cash[{i}]"
            deadline = day(field(entry, "date", name), f"{name}.date")
            check(deadline.year == year and (previous is None or deadline > previous), f"{name}.date")
            shares = _amounts(entry, "share", name, reserved)
            check(all(paid[k] <= shares[k] <= 1 for k in reserved), f"{name}.share")
            self.capacities.append(Capacity(dict(code="cash_limit", year=year, date=entry["date"], unit="mln"),
                                            _amounts(entry, "limit", name, codes),
                                            {k: shares[k] * x for k, x in reserved.items()}))
            previous, paid = deadline, shares

    def fits(self, group, shares):
        return all(cap.fits(group, shares) for cap in self.capacities)

    def violations(self, group, shares):
        return [gap for cap in self.capacities if (gap := cap.gap(group, shares))]

    def report(self, group, shares):
        return [dict(year=y, effects={c: text(_total(row, group, shares)) for c, row in effects.items()},
                     constraints=[cap.report(group, shares) for cap in self.capacities if cap.key["year"] == y])
                for y, effects in self.effects.items()]
