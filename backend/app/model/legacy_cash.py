"""Календарь старого профиля cash с отдельными разрешёнными датами договоров."""
from fractions import Fraction
from itertools import accumulate

from .cash import Line, ZERO, deviation, first_gap, fixed_line, schedule
from .nordgard_model import check, field, money
from .numbers import text


def contract_calendar(contracts, dates, cash, fixed, interest, request):
    check(isinstance(contracts, list), "flexible_contracts")
    size = len(dates)
    limits = list(map(Fraction, cash))
    # Пустой код зарезервирован для уже зафиксированных платежей и процентов.
    mandatory = [Fraction(f) + Fraction(i) for f, i in zip(fixed, interest)]
    lines = [fixed_line("", mandatory)]
    seen = set()
    for i, row in enumerate(contracts):
        prefix = f"flexible_contracts[{i}]"
        code = field(row, "code", prefix)
        check(isinstance(code, str) and code.strip() and code not in seen, f"{prefix}.code")
        seen.add(code)
        total = Fraction(money(field(row, "total", prefix), f"{prefix}.total"))
        allowed = field(row, "allowed_dates", prefix)
        check(isinstance(allowed, list) and allowed and all(d in dates for d in allowed)
              and len(allowed) == len(set(allowed)), f"{prefix}.allowed_dates")
        values = field(row, "requested", prefix)
        check(isinstance(values, list) and len(values) == size, f"{prefix}.requested")
        wish = [Fraction(money(x, f"{prefix}.requested[{t}]")) for t, x in enumerate(values)]
        high = [total if day in allowed else ZERO for day in dates]
        check(sum(wish, ZERO) == total and all(x <= cap for x, cap in zip(wish, high)),
              f"{prefix}.requested")
        lines.append(Line(code, total, [ZERO] * size, high, wish))
    check(all(sum((line.wish[t] for line in lines[1:]), ZERO) == amount
              for t, amount in enumerate(request)), "flexible_requested")

    gap = first_gap(lines, limits)
    if gap:
        t, missing, codes = gap
        return dict(status="cash_gap", date=dates[t], rule="alpha_cash",
                    required=text(limits[t] + missing), available=text(limits[t]), gap=text(missing),
                    codes=[code for code in codes if code], selected=[])
    plan = schedule(lines, limits)
    approved = [sum((plan[code][t] for code in seen), ZERO) for t in range(size)]
    paid = accumulate(x + y for x, y in zip(mandatory, approved))
    return dict(status="ok", dates=dates.copy(), flexible_approved=list(map(text, approved)),
                cumulative_payments=list(map(text, paid)), deviation=text(deviation(lines, plan)),
                by_contract={code: list(map(text, amounts)) for code, amounts in plan.items() if code})
