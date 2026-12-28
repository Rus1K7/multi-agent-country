"""Каталог показателей: исходные паспорта из CSV и проверка вводимых частей."""
import csv
import re
from fractions import Fraction
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "data" / "indicators_80.csv"
EXAMPLES = PATH.with_name("indicator_examples.csv")
OWNERS = {"Минздрав": "HEALTH", "Миннауки": "SCIENCE", "Минобр": "EDU", "Минтруд": "LABOUR"}
METHODS = {"сумма": "sum", "остаток": "stock", "уникальные": "unique", "отношение": "ratio",
           "среднее взвешенное": "weighted", "медиана исходных наблюдений": "median",
           "разность сопоставимых групп": "difference"}
SIZES = {"месяц": "month", "квартал": "quarter", "год": "year"}
DIRECTIONS = {"Больше": "more", "Меньше": "less", "Контроль": "watch"}
NUMBERS = ("base", "minimum", "target", "ceiling")
MONEY = re.compile(r"\d{1,12}(\.\d{1,6})?")
GROUP = re.compile(r"[A-Z0-9-]{1,20}")
MAX_ITEMS = 500
FIELDS = {"sum": ("value",), "stock": ("value",), "ratio": ("numerator", "denominator"),
          "weighted": ("value", "weight"),
          "difference": ("program_result", "program_size", "control_result", "control_size")}


class CatalogError(ValueError):
    """Запись надо исправить. Введённое значение в текст не попадает."""


def load():
    """Расчёт и доступ определяются исходным каталогом до загрузки учебных ориентиров."""
    with PATH.open(encoding="utf-8-sig", newline="") as file:
        rows = {row["Код"]: {
            "code": row["Код"], "owner": OWNERS[row["Владелец"]], "area": row["Направление"],
            "title": row["Показатель"], "unit": row["Единица"], "method": METHODS[row["Свёртка"]],
            "size": SIZES[row["Период"]], "direction": DIRECTIONS[row["Направление изменения"]],
            "base": row["База"] or None, "minimum": row["Минимум"] or None, "target": row["Цель"] or None,
            "ceiling": row["Предел"] or None, "source": row["Источник или предложение"],
            # Четыре показателя входят в расчёт, их нормативы меняются в плане.
            "in_plan": bool(row["База"]), "status": "training" if row["База"] else "draft",
            "shared": row["Доступ"].startswith("Допустим"), "version": 0, "reason": None,
        } for row in csv.DictReader(file, delimiter=";")}
    missing = {code for code, p in rows.items() if not p["in_plan"]}
    with EXAMPLES.open(encoding="utf-8-sig", newline="") as file:
        for example in csv.DictReader(file, delimiter=";"):
            code = example["code"]
            if code not in missing:
                raise CatalogError(f"{code}: дубль, неизвестный код или попытка заменить расчётный показатель.")
            missing.remove(code)
            numbers = {name: example[name] for name in NUMBERS}
            basis = (example["basis"] or "").strip()
            if (not basis.startswith("Учебный пример") or len(basis) > 200
                    or not all(_number(v) for v in numbers.values())
                    or (rows[code]["unit"] == "%" and any(Fraction(v) > 100 for v in numbers.values()))):
                raise CatalogError(f"{code}: проверьте числа и обоснование учебного ряда.")
            data = {**numbers, "status": "training", "source": basis}
            check_passport(rows[code], data)
            rows[code].update(data)
    if missing:
        raise CatalogError(f"Нет учебных ориентиров для {', '.join(sorted(missing))}.")
    return rows


def check_parts(passport, parts):
    """Части значения в том виде, который нужен способу свёртки."""
    method = passport["method"]
    if method == "unique":
        groups = parts.get("groups")
        _only(parts, {"groups"})
        if not isinstance(groups, list) or not 0 < len(groups) <= MAX_ITEMS:
            raise CatalogError("Укажите группы людей: код и число.")
        for group in groups:
            if not isinstance(group, dict) or set(group) != {"code", "count"} or not isinstance(
                    group["code"], str) or not GROUP.fullmatch(group["code"]):
                raise CatalogError("Код группы: до 20 латинских букв, цифр и дефисов. Имён людей здесь быть не должно.")
            if type(group["count"]) is not int or not 0 <= group["count"] <= 10 ** 9:
                raise CatalogError("Число людей в группе — целое, не меньше нуля.")
        if len({g["code"] for g in groups}) != len(groups):
            raise CatalogError("Группа указана дважды.")
        return parts
    if method == "median":
        _only(parts, {"observations"})
        rows = parts.get("observations")
        if not isinstance(rows, list) or not 0 < len(rows) <= MAX_ITEMS or not all(map(_number, rows)):
            raise CatalogError("Перечислите исходные наблюдения числами: медиану нельзя собрать из медиан.")
        return parts
    _only(parts, set(FIELDS[method]))
    if not all(_number(parts.get(name)) for name in FIELDS[method]):
        raise CatalogError("Заполните все части значения числами не меньше нуля.")
    for part, whole in (("numerator", "denominator"),) if passport["unit"] == "%" else (
            (("program_result", "program_size"), ("control_result", "control_size")) if method == "difference" else ()):
        if Fraction(parts[part]) > Fraction(parts[whole]):
            raise CatalogError("Часть не может быть больше целого.")
    return parts


def _number(value):
    return isinstance(value, str) and MONEY.fullmatch(value) is not None


def _only(parts, names):
    if set(parts) != names:
        raise CatalogError("Для этого показателя нужны другие поля.")


def check_passport(passport, body):
    """Нормативы не противоречат друг другу и направлению улучшения."""
    numbers = {k: None if body[k] is None else Fraction(body[k]) for k in NUMBERS}
    if body["status"] == "excluded":
        if not (body["reason"] or "").strip():
            raise CatalogError("Объясните, почему показатель исключён.")
        return
    if not (body["source"] or "").strip() or numbers["base"] is None:
        raise CatalogError("Нужны источник и исходный уровень.")
    if body["status"] == "confirmed" and body["source"].strip().casefold().startswith("учебный пример"):
        raise CatalogError("Для подтверждения укажите источник ведомства вместо учебного примера.")
    better = {"more": lambda a, b: a >= b, "less": lambda a, b: a <= b}.get(passport["direction"])
    # База -> цель -> предел идут в сторону улучшения, минимум не лучше цели.
    chain = [numbers["base"], numbers["target"], numbers["ceiling"]]
    known = [x for x in chain if x is not None]
    if better and (not all(better(b, a) for a, b in zip(known, known[1:]))
                   or (None not in (numbers["minimum"], numbers["target"])
                       and not better(numbers["target"], numbers["minimum"]))):
        raise CatalogError("Нормативы противоречат направлению показателя: цель должна быть не хуже базы и минимума.")
