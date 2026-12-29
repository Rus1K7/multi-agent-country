"""Реестр обязательств плана: проверка строк и перевод в модель сроков."""
import re
from fractions import Fraction
from math import prod

from ..model.cash import Line, fixed_line
from ..model.portfolio import text

DATES = ("2027-03-31", "2027-06-30", "2027-12-31")
CONTRACTS, GENERAL = "CONTRACTS", "GENERAL"
TERRITORIES = ("NG", "NORTH", "SOUTH")
MAX_LINES = 50
MAX_WAYS = 64  # сочетаний разрешённых графиков на весь реестр
CODE = re.compile(r"[A-Z]{1,4}-[A-Z0-9]{1,10}")
MONEY = re.compile(r"\d{1,12}(\.\d{1,6})?")
FIELDS = {"title", "agency", "basis", "source", "quantity", "tariff", "fixed", "schedule"}
KINDS = {"shares": {"kind", "values"}, "amounts": {"kind", "values"},
         "flexible": {"kind", "values", "min", "max"}, "options": {"kind", "values", "options"}}


class ObligationError(ValueError):
    """Строку надо вернуть на сверку. Текст показывают пользователю."""


def change(register, code, field, value, agencies):
    """Новый реестр. field=new добавляет строку, terms меняет её, а None убирает."""
    if field == "new" and code in register:
        raise ObligationError(f"Код {code} уже есть в реестре. Сверьте записи: повтор "
                              "удвоил бы обязательство.")
    if field == "terms" and code not in register:
        raise ObligationError("Такой строки в реестре нет.")
    if value is None:
        if field == "new":
            raise ObligationError("Заполните строку реестра.")
        return {k: v for k, v in register.items() if k != code}
    if not CODE.fullmatch(code):
        raise ObligationError("Код строки: до 4 латинских букв, дефис и до 10 букв или цифр.")
    if field == "new" and len(register) >= MAX_LINES:
        raise ObligationError(f"В реестре не больше {MAX_LINES} строк.")
    _check(value, agencies)
    changed = {**register, code: value}
    if prod(len(ways) for ways in choices(changed, GENERAL)) > MAX_WAYS:
        raise ObligationError(f"Сочетаний разрешённых графиков больше {MAX_WAYS}. Уберите лишние.")
    return changed


def annual(row):
    """(2) Количество × тариф плюс фиксированная часть."""
    return Fraction(row["quantity"]) * Fraction(row["tariff"]) + Fraction(row["fixed"])


def choices(register, source, executed=None):
    """Разрешённые виды каждой строки источника. Первый вид — заявка ведомства.

    executed — уже оплаченное по срокам: сдвинуть его нельзя."""
    return [_kept(_ways(code, row), (executed or {}).get(code)) for code, row in sorted(register.items())
            if row["source"] == source]


def _kept(ways, paid):
    if not paid:
        return ways
    done = _dates(paid)
    fits = [way._replace(low=[max(a, b) for a, b in zip(way.low, done)]) for way in ways
            if all(b <= c for b, c in zip(done, way.high))]
    fits = [way for way in fits if sum(way.low) <= way.total]
    # Если новый договор противоречит оплаченному, об этом скажет проверка финконтроля.
    return fits or ways


def _ways(code, row):
    first = _line(code, row)
    if row["schedule"]["kind"] != "options":
        return [first]
    others = [_dates(option) for option in row["schedule"]["options"]]
    return [first, *(first._replace(low=amounts, high=amounts) for amounts in others)]


def _line(code, row):
    total, plan = annual(row), row["schedule"]
    wish = _dates(plan["values"])
    if plan["kind"] == "shares":
        return fixed_line(code, [total * share / 100 for share in wish])
    if plan["kind"] in ("amounts", "options"):
        return fixed_line(code, wish)
    # Дата без заявки закрыта для платежа. Верхняя граница по умолчанию — вся сумма.
    high = [Fraction(plan.get("max", {}).get(day, total)) if day in plan["values"] else Fraction(0)
            for day in DATES]
    return Line(code, total, _dates(plan.get("min", {})), high, wish)


def _dates(values):
    return [Fraction(values.get(day, 0)) for day in DATES]


def _check(row, agencies):
    if not isinstance(row, dict) or set(row) - {"territory"} != FIELDS:
        raise ObligationError("Заполните название, владельца, основание, источник, сумму и график.")
    for name in ("title", "basis"):
        if not isinstance(row[name], str) or not 0 < len(row[name].strip()) <= 200:
            raise ObligationError("Укажите название и основание платежа.")
    if row["agency"] not in agencies:
        raise ObligationError("Неизвестный владелец строки.")
    if row.get("territory", "NG") not in TERRITORIES:
        raise ObligationError("Неизвестная территория.")
    if row["source"] not in (CONTRACTS, GENERAL):
        raise ObligationError("Источник: целевые деньги или общая касса.")
    if not all(_money(row[name]) for name in ("quantity", "tariff", "fixed")):
        raise ObligationError("Количество, тариф и фиксированная часть — числа не меньше нуля.")
    total, plan = annual(row), row["schedule"]
    if not total:
        raise ObligationError("Сумма за год должна быть больше нуля.")
    if (not isinstance(plan, dict) or plan.get("kind") not in list(KINDS)
            or not {"kind", "values"} <= set(plan) <= KINDS[plan["kind"]]
            or (plan["kind"] == "options") != ("options" in plan)):
        raise ObligationError("График: доли, суммы или заявка с границами.")
    for name in ("values", "min", "max"):
        if name in plan and not (isinstance(plan[name], dict) and set(plan[name]) <= set(DATES)
                                 and all(map(_money, plan[name].values()))):
            raise ObligationError("В графике допустимы только сроки кассового плана и суммы не меньше нуля.")
    found = sum(_dates(plan["values"]))
    if plan["kind"] == "shares":
        if found != 100:
            raise ObligationError(f"Сумма долей {_show(found)} %, а нужно 100 %. Исправьте график.")
        return
    options = plan.get("options", [])
    if plan["kind"] == "options":
        if row["source"] != GENERAL:
            raise ObligationError("Несколько графиков допустимы только для общей кассы: "
                                  "целевые деньги Казначейство сверяет по одному графику.")
        if (not isinstance(options, list) or not 0 < len(options) <= 4
                or not all(isinstance(x, dict) and set(x) <= set(DATES)
                           and all(map(_money, x.values())) for x in options)):
            raise ObligationError("Добавьте от одного до четырёх других графиков с суммами по срокам.")
        for number, option in enumerate(options, 2):
            if sum(_dates(option)) != total:
                raise ObligationError(f"График {number}: по срокам {_show(sum(_dates(option)))} млн, "
                                      f"а за год {_show(total)} млн.")
    if found != total:
        raise ObligationError(f"По срокам {_show(found)} млн, а за год {_show(total)} млн. Исправьте график.")
    line = _line("", row)
    if any(not low <= wish <= high for low, wish, high in zip(line.low, line.wish, line.high)):
        raise ObligationError("Заявка на срок выходит за границы договора.")


def _money(value):
    return isinstance(value, str) and MONEY.fullmatch(value) is not None


def _show(value):
    return text(value).replace(".", ",")
