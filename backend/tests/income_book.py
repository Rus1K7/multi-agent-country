"""Книга «Доходы» для тестов: та же разметка и числа, что у учебной книги команды."""
import io

from openpyxl import Workbook

TAX, STATE = "Налоги", "Госсобственность"
# код, статья, база, единица ставки, ставка, доля оплаты, прочее, до 31.03, до 30.06
ROWS = [
    ("T01", TAX, 9000, "доля", 0.2, 0.95, 0, 450, 450),
    ("T02", TAX, 9250, "доля", 0.2, 1, 0, 450, 460),
    ("T03", TAX, 10000, "доля", 0.13, 1, 0, 325, 325),
    ("T04", TAX, 1000, "доля", 0.2, 0.95, 0, 0, 0),
    ("T05", TAX, 5000, "доля", 0.2, 0.95, 0, 275, 275),
    ("T06", TAX, 6250, "доля", 0.1, 0.96, 0, 150, 150),
    ("T07", TAX, 10, "д.е./л", 25, 1, 0, 60, 65),
    ("T08", TAX, 10000, "доля", 0.015, 1, 0, 40, 40),
    ("C01", "Таможенные пошлины", 8000, "доля", 0.075, 1, 0, 150, 150),
    ("P01", STATE, 0.5, "д.е./м²/год", 500, 1, 0, 60, 60),
    ("P02", STATE, 2000, "доля", 0.05, 1, 0, 25, 25),
    ("DIV01", "Дивиденды", 800, "доля", 0.5, 1, 0, 0, 135),
    ("N01", "Природная рента", 4, "д.е./т", 200, 1, 0, 200, 200),
    ("S01", "Платные услуги", 1, "д.е./услугу", 300, 1, 0, 75, 75),
    ("F01", "Госпошлины и сборы", 0.5, "д.е./действие", 400, 1, 0, 50, 50),
    ("O01", "Штрафы и прочие доходы", 125, "доля", 1, 0.8, 0, 25, 25),
    ("G01", "Безвозмездные поступления", 0, "доля", 0, 1, 100, 85, 15),
]
SCENARIOS = {"C": ("S0", 0.08, 1000, 20), "D": ("S1", 0.1, 1000, 20),
             "E": ("S2", 0.1, 900, 20), "F": ("S3", 0.1, 900, 0)}
CONTROL = {"C": (9850, 10000, 150), "D": (9850, 10000, 148), "E": (9831, 9981, 129),
           "F": (9831, 9961, 109)}


def build(rows=None, scenarios=None, edit=None, drop=(), author=None):
    """Байты книги. Итоги пересчитаны, как это сделал бы Excel; edit портит готовую книгу."""
    rows, scenarios = rows or ROWS, scenarios or SCENARIOS
    book = Workbook()
    register, calendar = book.active, book.create_sheet("Календарь")
    register.title = "Реестр Д1"
    control, totals = book.create_sheet("Контроль"), book.create_sheet("Итог")
    book.properties.creator = author
    amounts, articles = {}, {}
    for i, (code, article, base, unit, rate, paid, other, first, second) in enumerate(rows, 6):
        amount = base * rate * paid + other
        amounts[code] = amount
        articles[article] = articles.get(article, 0) + amount
        for column, value in zip("BCDEFGHIJKL", (code, article, f"Строка {code}", "млн", base, unit,
                                                 rate, paid, other, amount, "DOC1")):
            register[f"{column}{i}"] = value
        for column, value in zip("BCEFGH", (code, article, amount, first, second,
                                            amount - first - second)):
            calendar[f"{column}{i}"] = value
    register[f"K{6 + len(rows)}"] = total = sum(amounts.values())
    register[f"B{9 + len(rows)}"], register[f"F{9 + len(rows)}"] = "A01", 650
    for i, (article, amount) in enumerate(articles.items(), 6):
        totals[f"B{i}"], totals[f"C{i}"] = article, amount
    for row, value in ((26, 100), (27, 80), (28, 50)):
        totals[f"C{row}"] = value
    for row, value in ((27, 9710), (28, 100), (29, 0.02), (30, 80)):
        control[f"C{row}"] = value
    for column, (code, rate, profit, transfer) in scenarios.items():
        income = total - amounts.get("T04", 0) + profit * 0.2 * 0.95
        cap = income + transfer + 100 + 80 - 50
        obligations = 9710 + 100 * (rate + 0.02) + 80
        for row, value in ((5, code), (6, rate), (7, profit), (8, transfer), (11, income), (12, cap),
                           (13, obligations), (14, 50), (15, cap - obligations - 50),
                           *zip((16, 17, 18), CONTROL[column])):
            control[f"{column}{row}"] = value
    if edit:
        edit(book)
    for name in drop:
        del book[name]
    stream = io.BytesIO()
    book.save(stream)
    return stream.getvalue()


def changed(code, **values):
    """Строки реестра с изменённой записью: changed("G01", other=58.2)."""
    names = ("code", "article", "base", "unit", "rate", "paid", "other", "first", "second")
    return [tuple(values.get(n, v) for n, v in zip(names, row)) if row[0] == code else row
            for row in ROWS]
