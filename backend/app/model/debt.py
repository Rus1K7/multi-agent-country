"""Нордгард. Проценты по займу с плавающей ставкой и пределы долга: (ЦБ2), (ДГ1)–(ДГ3).

Даты — строки ГГГГ-ММ-ДД, их порядок совпадает с порядком дней. Доли и ставки —
точные дроби, 0,08 означает 8 %.
"""
from fractions import Fraction

ZERO = Fraction(0)


def rate_on(path, day):
    """Ставка, действующая в этот день. path — [(дата вступления в силу, ставка)]."""
    return max((start, rate) for start, rate in path if start <= day)[1]


def share_of_year(start, end=None):
    """Доля года между первыми числами месяцев. Месяцы считаются равными, как в отчёте."""
    finish = 13 if end is None else int(end[5:7])
    return Fraction(finish - int(start[5:7]), 12)


def interest(principal, margin, path, fixings):
    """(ЦБ2) Проценты за год по периодам между датами пересмотра.

    Новая ставка ЦБ сама по себе купон не меняет: он ждёт ближайшей даты фиксации."""
    rows = []
    for start, end in zip(fixings, [*fixings[1:], None]):
        coupon = max(ZERO, rate_on(path, start) + margin)
        share = share_of_year(start, end)
        rows.append({"from": start, "rate": coupon, "amount": principal * coupon * share})
    return rows


def price_growth(base, agreed, current, passed, start):
    """Удорожание работ, если договор передаёт государству рост цены кредита подрядчика."""
    return base * max(ZERO, current - agreed) * passed * share_of_year(start)


def debt_checks(*, opening, borrowing, repayment, balance_limit, borrowing_limit, service, incomes, share):
    """(ДГ1), (ДГ3) Три предела долга. service и incomes — по сценариям, показан худший из них."""
    worst = min(service, key=lambda code: share * incomes[code] - service[code])
    return [
        {"code": "borrowing", "scenario": None, "need": borrowing, "limit": borrowing_limit},
        {"code": "balance", "scenario": None, "need": opening + borrowing - repayment,
         "limit": balance_limit},
        {"code": "service", "scenario": worst, "need": service[worst],
         "limit": share * incomes[worst]}]
