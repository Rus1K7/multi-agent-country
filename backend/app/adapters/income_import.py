"""Книга «Доходы.xlsx»: чтение, сверка и расчёт лимитов.

Книга принимается целиком или не принимается. Значения берутся из ячеек, суммы
считаются заново и сверяются с книгой. Пропуск — это ошибка, а не ноль.
"""
import hashlib
import io
import json
import zipfile
from datetime import date
from decimal import Decimal

from openpyxl import load_workbook

from ..model.nordgard_model import alpha
from ..utils import fmt_decimal

MAX_FILE = 2 * 1024 * 1024
MAX_UNPACKED = 30 * 1024 * 1024
MAX_PARTS = 200
FIRST_ROW, MAX_ROWS = 6, 60
YEAR = 2027

REGISTER, CALENDAR, CONTROL, TOTALS = "Реестр Д1", "Календарь", "Контроль", "Итог"
SHEETS = (REGISTER, CALENDAR, CONTROL, TOTALS)
CODES = ("T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08", "C01", "P01", "P02", "DIV01",
         "N01", "S01", "F01", "O01", "G01")
ARTICLES = ("Налоги", "Таможенные пошлины", "Госсобственность", "Дивиденды", "Природная рента",
            "Платные услуги", "Госпошлины и сборы", "Штрафы и прочие доходы",
            "Безвозмездные поступления")
PERIODS = (("F", "до 31.03"), ("G", "01.04–30.06"), ("H", "01.07–31.12"))
SCENARIOS = (("S0", "C"), ("S1", "D"), ("S2", "E"), ("S3", "F"))
PROFIT = "T04"  # единственная строка, база которой зависит от сценария
SHARE = "доля"
ZERO = Decimal(0)


class BookError(ValueError):
    """Файл нельзя прочитать как книгу доходов."""


def read_book(content):
    """{"data": ..., "errors": [...], "warnings": [...]}. data есть только без ошибок."""
    book = _open(content)
    missing = [name for name in SHEETS if name not in book.sheetnames]
    if missing:
        raise BookError("В книге нет листов: " + ", ".join(missing) + ".")
    reader = _Reader(book)
    rows = _register(reader)
    _calendar(reader, rows)
    totals = _articles(reader, rows)
    scenarios, parameters = _scenarios(reader, rows)
    if reader.errors:
        return {"data": None, "errors": reader.errors, "warnings": []}
    return {"errors": [], "warnings": reader.warnings, "data": {
        "rows": [_plain(row) for row in rows.values()],
        "articles": {name: fmt_decimal(value) for name, value in totals.items()},
        "parameters": {k: fmt_decimal(v) for k, v in parameters.items()},
        "scenarios": scenarios}}


def _open(content):
    if len(content) > MAX_FILE:
        raise BookError("Файл больше 2 МБ.")
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            parts = archive.infolist()
            # Размер проверяется до распаковки: маленький архив может развернуться в гигабайты.
            if len(parts) > MAX_PARTS or sum(p.file_size for p in parts) > MAX_UNPACKED:
                raise BookError("Книга слишком большая после распаковки.")
        return load_workbook(io.BytesIO(content), data_only=True, keep_links=False)
    except BookError:
        raise
    except Exception:
        raise BookError("Файл не читается. Нужна книга Excel в формате .xlsx.") from None


class _Reader:
    def __init__(self, book):
        self.book, self.errors, self.warnings = book, [], []

    def error(self, sheet, row, message, code=None, period=None, cell=None):
        requirement, action = {
            REGISTER: ("Реестр доходов", "Сверьте код, базу, ставку и сумму по строке Д1."),
            CALENDAR: ("Календарь поступлений", "Сверьте период и сумму поступлений с Д1."),
            CONTROL: ("Контрольные суммы", "Пересчитайте итоги по статьям после исправления строк Д1."),
            TOTALS: ("Сверка сценариев", "Сверьте параметры сценария с реестром и пересчитайте итог."),
        }[sheet]
        self.errors.append({"sheet": sheet, "row": row, "cell": cell, "code": code,
                            "owner": "Минфин", "rule": requirement, "action": action,
                            "period": period, "message": message})

    def warning(self, message):
        self.warnings.append(message)

    def value(self, sheet, cell):
        return self.book[sheet][cell].value

    def text(self, sheet, cell):
        value = self.value(sheet, cell)
        return str(value).strip() if value is not None else ""

    def number(self, sheet, column, row, label, code=None, period=None, signed=False):
        """Число или None. Причина пропуска уже записана в ошибки."""
        cell, value = f"{column}{row}", self.value(sheet, f"{column}{row}")
        if type(value) not in (int, float):
            text = ("нет значения. Если в ячейке формула, пересчитайте и сохраните книгу в Excel"
                    if value is None else "нужно число")
            self.error(sheet, row, f"{label}: {text}.", code, period, cell)
            return None
        number = Decimal(str(value))
        if not number.is_finite() or (number < 0 and not signed):
            self.error(sheet, row, f"{label}: отрицательное значение {_show(number)}.", code, period,
                       cell)
            return None
        return number

    def same(self, sheet, column, row, expected, label, code=None):
        """Сохранённый в книге итог должен совпадать с пересчитанным."""
        found = self.number(sheet, column, row, label, code, signed=True)
        if found is not None and expected is not None and not _equal(found, expected):
            self.error(sheet, row, f"{label}: в книге {_show(found)}, по строкам {_show(expected)}.",
                       code, cell=f"{column}{row}")


def _equal(left, right):
    # Excel хранит двоичные дроби, расхождение в миллионной доле не содержательное.
    return abs(left - right) <= Decimal("0.000001")


def _show(value):
    return fmt_decimal(round(value, 6)).replace(".", ",")


def _register(reader):
    rows = {}
    for row in range(FIRST_ROW, FIRST_ROW + MAX_ROWS):
        code = reader.text(REGISTER, f"B{row}")
        if not code:
            break
        if code in rows:
            reader.error(REGISTER, row, f"Код {code} уже есть в строке {rows[code]['row']}.", code)
            continue
        if code not in CODES:
            reader.error(REGISTER, row, f"Неизвестный код {code}.", code)
        item = {"code": code, "row": row, "article": reader.text(REGISTER, f"C{row}"),
                "name": reader.text(REGISTER, f"D{row}"), "base_unit": reader.text(REGISTER, f"E{row}"),
                "rate_unit": reader.text(REGISTER, f"G{row}"), "source": reader.text(REGISTER, f"L{row}"),
                "note": reader.text(REGISTER, f"M{row}"), "amount": None}
        rows[code] = item
        if item["article"] not in ARTICLES:
            reader.error(REGISTER, row, f"Неизвестная статья «{item['article']}».", code)
        for key, column, label, signed in (("base", "F", "База", False), ("rate", "H", "Ставка", False),
                                           ("paid", "I", "Доля оплаты", False),
                                           ("other", "J", "Прочее", True)):
            item[key] = reader.number(REGISTER, column, row, label, code, signed=signed)
        if item["paid"] is not None and item["paid"] > 1:
            reader.error(REGISTER, row, f"Доля оплаты {_show(item['paid'])} больше 1.", code)
        if item["rate_unit"] == SHARE and item["rate"] is not None and item["rate"] > 1:
            reader.error(REGISTER, row, f"Ставка {_show(item['rate'])} указана в процентах, нужна доля.",
                         code)
        if None in (item["base"], item["rate"], item["paid"], item["other"]):
            continue
        if code == PROFIT and item["other"]:
            reader.error(REGISTER, row, "Прочие поступления здесь не поддерживаются: сумма строки "
                         "зависит от сценария.", code, cell=f"J{row}")
        amount = item["base"] * item["rate"] * item["paid"] + item["other"]
        if amount < 0:
            reader.error(REGISTER, row, f"Доход {_show(amount)} меньше нуля.", code)
            continue
        item["amount"] = amount
        reader.same(REGISTER, "K", row, amount, "Доход", code)
    for code in CODES:
        if code not in rows:
            reader.error(REGISTER, None, f"Нет строки {code}.", code)
    complete = all(r["amount"] is not None for r in rows.values())
    if complete and rows:
        # Итог защищает от строк, потерянных после пустой строки.
        reader.same(REGISTER, "K", max(r["row"] for r in rows.values()) + 1,
                    sum(r["amount"] for r in rows.values()), "Суммарный доход")
    _import_base(reader, rows)
    return rows


def _import_base(reader, rows):
    """НДС при ввозе начисляется на импорт с пошлиной и прочую базу A01."""
    vat, duty = rows.get("T02"), rows.get("C01")
    extra = next((r for r in range(FIRST_ROW, FIRST_ROW + MAX_ROWS)
                  if reader.text(REGISTER, f"B{r}") == "A01"), None)
    if not (vat and duty) or None in (vat["base"], duty["base"], duty["rate"]):
        return
    if extra is None:
        reader.error(REGISTER, None, "Нет строки A01 с дополнительной базой импорта.", "A01")
        return
    other = reader.number(REGISTER, "F", extra, "База", "A01")
    if other is not None:
        expected = duty["base"] * (1 + duty["rate"]) + other
        if not _equal(vat["base"], expected):
            reader.error(REGISTER, vat["row"], f"База {_show(vat['base'])} не равна импорту с пошлиной "
                         f"и строке A01: {_show(expected)}.", "T02")


def _calendar(reader, rows):
    places = {}
    for row in range(FIRST_ROW, FIRST_ROW + MAX_ROWS):
        code = reader.text(CALENDAR, f"B{row}")
        if not code:
            break
        if code in places:
            reader.error(CALENDAR, row, f"Код {code} уже есть в строке {places[code]}.", code)
        places.setdefault(code, row)
    for code in places.keys() - rows.keys():
        reader.error(CALENDAR, places[code], f"Кода {code} нет в реестре.", code)
    for code, item in rows.items():
        row = places.get(code)
        if row is None:
            reader.error(CALENDAR, None, f"Нет строки {code}.", code)
            continue
        flows = []
        for column, period in PERIODS:
            flow = reader.number(CALENDAR, column, row, "Поступление", code, period, signed=True)
            if flow is not None and flow < 0:
                before = sum(f for f in flows if f is not None)
                reader.error(CALENDAR, row, f"Поступление {_show(flow)} меньше нуля. До этого периода "
                             f"уже поступает {_show(before)}" + (
                                 f" при {_show(item['amount'])} за год" if item["amount"] is not None
                                 else "") + ". Сверьте сумму и график.", code, period, f"{column}{row}")
                flow = None
            flows.append(flow)
        if None in flows or item["amount"] is None:
            continue
        if not _equal(sum(flows), item["amount"]):
            reader.error(CALENDAR, row, f"По периодам {_show(sum(flows))}, а за год "
                         f"{_show(item['amount'])}.", code, "год")
        if code == PROFIT and any(flows[:2]):
            reader.error(CALENDAR, row, "Налог чувствительной группы платится только во втором "
                         "полугодии: от этого зависят сценарии S2 и S3.", code, PERIODS[0][1])
        item["calendar"] = flows


def _articles(reader, rows):
    totals = {name: ZERO for name in ARTICLES}
    for item in rows.values():
        if item["amount"] is not None and item["article"] in totals:
            totals[item["article"]] += item["amount"]
    if reader.errors:
        return totals  # расхождения итогов были бы следствием уже найденных ошибок
    places = {reader.text(TOTALS, f"B{row}"): row for row in range(6, 16)}
    for name, total in totals.items():
        if name not in places:
            reader.error(TOTALS, None, f"Нет статьи «{name}».")
            continue
        reader.same(TOTALS, "C", places[name], total, name)
        _expected(reader, TOTALS, f"E{places[name]}", total, name)
    return totals


def _expected(reader, sheet, cell, value, label):
    """Контрольные числа ТЗ относятся к исходной версии. Новые данные вправе отличаться."""
    control = reader.value(sheet, cell)
    if type(control) in (int, float) and not _equal(Decimal(str(control)), value):
        reader.warning(f"{label}: {_show(value)}, в контроле ТЗ {_show(Decimal(str(control)))}.")


def _scenarios(reader, rows):
    names = (("opening_balance", TOTALS, 26, "Свободный остаток"),
             ("borrowing", TOTALS, 27, "Новые займы"),
             ("fund_contribution", TOTALS, 28, "Взнос в фонд и удержание"),
             ("current_payments", CONTROL, 27, "Текущие обязательства"),
             ("debt", CONTROL, 28, "Остаток займа"), ("margin", CONTROL, 29, "Надбавка к ставке"),
             ("repayment", CONTROL, 30, "Погашение займа"))
    parameters = {key: reader.number(sheet, "C", row, label) for key, sheet, row, label in names}
    values = {}
    for code, column in SCENARIOS:
        if reader.text(CONTROL, f"{column}5") != code:
            reader.error(CONTROL, 5, f"В столбце {column} ожидается сценарий {code}.", cell=f"{column}5")
        values[code] = {key: reader.number(CONTROL, column, row, f"{label}, {code}") for key, row, label in (
            ("rate", 6, "Ставка ЦБ"), ("profit_base", 7, "Прибыль чувствительной группы"),
            ("fund_transfer", 8, "Перевод из фонда"), ("reserve", 14, "Чрезвычайный резерв"))}
        if values[code]["rate"] is not None and values[code]["rate"] > 1:
            reader.error(CONTROL, 6, f"Ставка ЦБ, {code}: указана в процентах, нужна доля.",
                         cell=f"{column}6")
    profit = rows.get(PROFIT)
    if profit and None not in (profit["base"], values["S0"]["profit_base"]) and not _equal(
            profit["base"], values["S0"]["profit_base"]):
        reader.error(CONTROL, 7, f"База {PROFIT} в S0 равна {_show(values['S0']['profit_base'])}, "
                     f"а в реестре {_show(profit['base'])}.", PROFIT, cell="C7")
    if reader.errors:
        return {}, parameters
    snapshot = _snapshot(rows, values, parameters)
    result = {}
    for code, column in SCENARIOS:
        row = alpha(snapshot, code)
        for key, line, label in (("income", 11, "Доходы"), ("payment_cap", 12, "Предел выплат"),
                                 ("obligations", 13, "Обязательные выплаты"),
                                 ("limit", 15, "Лимит на проекты")):
            reader.same(CONTROL, column, line, Decimal(row[key]), f"{label}, {code}")
        for key, line, label in (("income", 16, "Доходы"), ("payment_cap", 17, "Предел выплат"),
                                 ("limit", 18, "Лимит на проекты")):
            _expected(reader, CONTROL, f"{column}{line}", Decimal(row[key]), f"{label}, {code}")
        result[code] = {**{k: fmt_decimal(v) for k, v in values[code].items()},
                        **{k: row[k] for k in ("profit_tax", "income", "payment_cap", "interest",
                                               "obligations", "limit")}}
    return result, parameters


def _snapshot(rows, values, parameters):
    """Вход годовой «Альфы». Ставки в книге записаны долями, в модели — процентами."""
    profit = rows[PROFIT]
    items = {code: fmt_decimal(r["amount"]) for code, r in rows.items() if code != PROFIT}
    return {
        "year": YEAR, "income_items": items,
        "tax_pct": fmt_decimal(profit["rate"] * 100), "collection_pct": fmt_decimal(profit["paid"] * 100),
        "opening_balance": fmt_decimal(parameters["opening_balance"]),
        "borrowing": fmt_decimal(parameters["borrowing"]),
        "fund_contribution": fmt_decimal(parameters["fund_contribution"]),
        "withheld": "0",  # в книге удержание уже сложено со взносом
        "debt": fmt_decimal(parameters["debt"]), "margin_pp": fmt_decimal(parameters["margin"] * 100),
        "initial_rate_pct": fmt_decimal(values["S0"]["rate"] * 100),
        "current_payments": fmt_decimal(parameters["current_payments"]),
        "repayment": fmt_decimal(parameters["repayment"]),
        "scenarios": {code: {
            "rate_pct": fmt_decimal(v["rate"] * 100), "profit_base": fmt_decimal(v["profit_base"]),
            "fund_transfer": fmt_decimal(v["fund_transfer"]), "reserve": fmt_decimal(v["reserve"]),
            "aid": "0", "effective_date": date(YEAR, 1, 1).isoformat()} for code, v in values.items()}}


def _plain(row):
    numbers = {k: fmt_decimal(row[k]) for k in ("base", "rate", "paid", "other", "amount")}
    return {**row, **numbers, "calendar": [fmt_decimal(x) for x in row["calendar"]]}


def compare(old, new):
    """Что изменится по сравнению с действующими данными плана."""
    before = {r["code"]: r["amount"] for r in old["rows"]} if old else {}
    rows = [{"code": r["code"], "name": r["name"], "before": before.get(r["code"]), "after": r["amount"]}
            for r in new["rows"] if before.get(r["code"]) != r["amount"]] if old else []
    limits = [{"scenario": code, "before": old["scenarios"][code]["limit"], "after": s["limit"]}
              for code, s in new["scenarios"].items()
              if old and old["scenarios"][code]["limit"] != s["limit"]]
    return {"first": old is None, "rows": rows, "limits": limits}


def apply_income(inputs, data, import_id):
    """Входы плана с новыми доходами. Лимиты проектов следуют из них."""
    limits = [data["scenarios"][code]["limit"] for code in inputs["scenarios"]]
    return {**inputs, "limits": limits, "income": {**data, "import_id": import_id}}


def content_hash(data):
    """Ключ партии по содержанию: повторное сохранение книги в Excel его не меняет."""
    body = [sorted([r["code"], r["base"], r["rate"], r["paid"], r["other"], *r["calendar"]]
                   for r in data["rows"]), data["parameters"], data["scenarios"]]
    return hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
