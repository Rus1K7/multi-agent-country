"""Нордгард. Денежный эффект (9) и выпуск услуг (7), (8)."""
from decimal import ROUND_FLOOR, Decimal, localcontext
from fractions import Fraction

ZERO = Fraction(0)


def real_rate(nominal, inflation):
    """(СД) Ставка 9,2 % при инфляции 5 % — это реальные 4 %."""
    return (1 + nominal) / (1 + inflation) - 1


def net_effect(flows, rates, upfront=ZERO):
    """(9) Потоки по годам в базовых ценах. Немедленный платёж входит один раз и без дисконта."""
    total, factor = -upfront, Fraction(1)
    for flow, rate in zip(flows, rates, strict=True):
        factor *= 1 + rate
        total += flow / factor
    return total


def log2(value):
    """Двоичный логарифм. Для степеней двойки точный, иначе 15 знаков с округлением вниз,
    чтобы обещанный выпуск не оказался больше настоящего."""
    if value <= 0:
        raise ValueError("Логарифм определён только для положительных чисел.")
    n, d = value.numerator, value.denominator
    if n & (n - 1) == 0 and d & (d - 1) == 0:
        return Fraction(n.bit_length() - d.bit_length())
    with localcontext() as ctx:
        ctx.prec = 40
        exact = (Decimal(n) / Decimal(d)).ln() / Decimal(2).ln()
        return Fraction(exact.quantize(Decimal("1e-15"), ROUND_FLOOR))


def output(first, queues):
    """(7) Прирост от queues очередей, если первая даёт first. Каждая следующая даёт меньше."""
    return first * log2(1 + queues)


def joint_output(factor, queues):
    """(8) Совместный вклад по гармоническому среднему. Без любого участника его нет."""
    if not queues or min(queues) <= 0:
        return ZERO
    return factor * len(queues) / sum(1 / q for q in queues)
