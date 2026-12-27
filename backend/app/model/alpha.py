"""Нордгард. «Альфа»: перевод из фонда и чрезвычайный резерв.

Формулы (ИФ1), (ИФ1а) и (4)–(4б) из «Нордгард_Бюджет». На входе и выходе точные
дроби, доли записаны числами от 0 до 1. Округления нет.
"""
from fractions import Fraction
from math import ceil

from .nordgard_model import check

ZERO = Fraction(0)


def fund_transfer(*, assets, rate, liquidity, paid, share, ceiling, approved, stopped=False):
    """Сколько фонд перечислит за год. При дефиците капитала stopped=True.

    Дефицит останавливает только будущие переводы: уже полученное остаётся в казне."""
    check(ZERO <= share <= Fraction(1, 2), "fund.share")
    annual = min(share * max(ZERO, assets) * max(ZERO, rate), ceiling)  # W, потолок на год
    future = ZERO if stopped else min(liquidity, max(ZERO, annual - paid), max(ZERO, approved - paid))
    return {"annual": annual, "future": future, "total": paid + future}


def emergency_reserve(old_claims, losses, coverage):
    """(4) Старые требования плюс наблюдение с номером ceil(n × q) среди годовых потерь.

    Годы без потерь входят в ряд нулями. Без истории квантиля нет: None, а не ноль."""
    check(ZERO < coverage <= 1, "reserve.coverage")
    if not losses:
        return None
    return old_claims + sorted(losses)[ceil(len(losses) * coverage) - 1]


def aid_payment(*, reserve, accepted, paid, need, cash, authority):
    """(4а), (4б) Сколько по новой заявке можно выплатить сейчас.

    accepted — все принятые требования, включая оплаченные. Отрицательный свободный
    остаток означает нарушение: новые назначения приостанавливают."""
    left = reserve - paid
    free = left - (accepted - paid)
    payable = max(ZERO, min(need, free, cash, authority))
    return {"left": left, "free": free, "payable": payable, "uncovered": need - payable}


def commitments(limit, claims):
    """Сколько каждого требования принимает источник: по очереди, пока хватает предела.

    claims — [(сумма, оплачено)]. Оплаченное не отбирают, даже если предел потом снизили."""
    accepted, rest = [], limit
    for amount, paid in claims:
        part = max(paid, min(amount, max(ZERO, rest)))
        accepted.append(part)
        rest -= part
    return accepted
