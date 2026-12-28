"""Числа модели. Все сравнения до записи результата выполняются в точных дробях."""
from decimal import Decimal, localcontext
from fractions import Fraction

from .nordgard_model import field, fmt, money


def number(obj, key, path="", signed=False):
    name = f"{path}.{key}" if path else key
    return Fraction(money(field(obj, key, path), name, signed))


def text(x):
    """Точная десятичная запись, если она конечна, иначе 10 знаков."""
    with localcontext() as ctx:
        ctx.prec = 50
        value = Decimal(x.numerator) / Decimal(x.denominator)
        return fmt(value if Fraction(value) == x else round(value, 10))
