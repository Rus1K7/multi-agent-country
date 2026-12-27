"""Нордгард. Свёртка показателей: месяц — квартал — год по способу из паспорта.

Складывать можно не всё. Человек, которого учли в двух месяцах, за квартал один. Доля считается по
числителю и знаменателю, остаток берётся на конец периода, медиана — по исходным наблюдениям.
parts — составные части одного периода, на выходе точная дробь или None, если делить не на что.
"""
from fractions import Fraction
from statistics import median

ZERO = Fraction(0)
YEAR = "2027"
MONTHS = tuple(f"{YEAR}-{m:02}" for m in range(1, 13))
QUARTERS = tuple(f"{YEAR}-Q{q}" for q in range(1, 5))
SIZES = {"month": MONTHS, "quarter": QUARTERS, "year": (YEAR,)}


def size_of(period):
    return next((size for size, known in SIZES.items() if period in known), None)


def children(period, size):
    """Периоды размера size внутри period. Пусто, если period мельче."""
    if size == size_of(period):
        return (period,)
    if size_of(period) == "year":
        return SIZES[size]
    if size_of(period) == "quarter" and size == "month":
        first = 3 * QUARTERS.index(period)
        return MONTHS[first:first + 3]
    return ()


def _sum(rows, key):
    return sum((Fraction(row[key]) for row in rows), ZERO)


def _share(top, bottom):
    return top / bottom if bottom else None


def _people(rows):
    """Группы не пересекаются. Группа, которая повторилась в другом месяце, считается один раз."""
    groups = {}
    for row in rows:
        for group in row["groups"]:
            groups[group["code"]] = max(groups.get(group["code"], 0), group["count"])
    return Fraction(sum(groups.values()))


def _gain(rows):
    """Результат программы сверх того, что было бы при доле успеха сопоставимой группы."""
    share = _share(_sum(rows, "control_result"), _sum(rows, "control_size"))
    return None if share is None else _sum(rows, "program_result") - share * _sum(rows, "program_size")


ROLL = {
    "sum": lambda rows: _sum(rows, "value"),
    "stock": lambda rows: Fraction(rows[-1]["value"]),
    "unique": _people,
    "ratio": lambda rows: _share(_sum(rows, "numerator"), _sum(rows, "denominator")),
    "weighted": lambda rows: _share(sum((Fraction(r["value"]) * Fraction(r["weight"]) for r in rows), ZERO),
                                    _sum(rows, "weight")),
    "median": lambda rows: Fraction(median(Fraction(x) for r in rows for x in r["observations"])),
    "difference": _gain,
}


def roll(method, size, period, entries):
    """Значение за период по записям {период: parts}. None — показатель не считают так часто.

    complete=False означает, что часть периодов ещё не внесена: такое значение не сравнивают с планом."""
    inside = children(period, size)
    if not inside:
        return None
    present = [p for p in inside if p in entries]
    # Остаток на конец периода неизвестен, пока не внесён последний месяц.
    ready = bool(present) and (method != "stock" or inside[-1] in entries)
    value = ROLL[method]([entries[p] for p in present]) if ready else None
    return {"value": value, "present": len(present), "expected": len(inside), "complete": present == list(inside)}


def compare(plan, fact, direction):
    """(выполнение в долях, план выполнен). None — сравнивать нельзя или не с чем."""
    if not (plan and fact and plan["complete"] and fact["complete"]) or None in (plan["value"], fact["value"]):
        return None, None
    met = {"more": fact["value"] >= plan["value"], "less": fact["value"] <= plan["value"]}.get(direction)
    return _share(fact["value"], plan["value"]), met
