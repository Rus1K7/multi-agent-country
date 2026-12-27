"""Нордгард. Исполнение и следующий год: формулы (18)–(20)."""
from fractions import Fraction

ZERO = Fraction(0)


def closing_balance(opening, income, fund, borrowing, contribution, payments):
    """(18) Остаток на счетах к концу года по фактическим операциям."""
    return opening + income + fund + borrowing - contribution - payments


def next_income(base, increments):
    """(19) Доход следующего года. increments — [(ожидаемый прирост, уже учтённая часть)].

    Если учтённую часть выделить нельзя (None), остаётся базовый прогноз: иначе одна и та
    же выгода попала бы в доходы дважды."""
    added = [ZERO if known is None else expected - known for expected, known in increments]
    return base + sum(added, ZERO), added


def forecast_errors(pairs):
    """(20) Ошибка «факт минус прогноз»: средняя и средняя абсолютная. Пары в одной единице."""
    errors = [fact - forecast for forecast, fact in pairs]
    if not errors:
        return None
    return {"count": len(errors), "mean": sum(errors, ZERO) / len(errors),
            "absolute": sum(map(abs, errors), ZERO) / len(errors), "low": min(errors), "high": max(errors)}


def carried(contracts):
    """Что переходит в обязательства следующего года: [(код, осталось заплатить)].

    contracts — {код: (по росписи, уже оплачено)}. Каждый договор встречается один раз."""
    return [(code, planned - paid) for code, (planned, paid) in sorted(contracts.items()) if planned > paid]
