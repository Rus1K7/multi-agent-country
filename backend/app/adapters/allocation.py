"""β7, (13). Роспись: каждая сумма плана у одного владельца, одной статьи и одного срока."""
from fractions import Fraction

from ..model.portfolio import text
from .obligations import DATES

NO_DATE = "NONE"  # резерв и остаток со счёта по плану не списывают
ARTICLES = {"OR": "Обязательные выплаты", "FGU": "Государственные услуги (ФГУ)",
            "GIR": "Инвестиции в развитие (ГИР)", "SUB": "Субсидии регионам",
            "RCH": "Чрезвычайная помощь (РЧ)", "O": "Нераспределённый остаток (О)"}
PROGRAMS = {"OBSERVE": "Наблюдение после выписки", "SYSTEMS": "Внедрение разработок",
            "SKILLS": "Подготовка по заявкам предприятий", "JOBS": "Стажировки и трудоустройство",
            "DEBT": "Обслуживание долга", NO_DATE: "Вне программ"}
TERRITORIES = {"NG": "Вся республика", "NORTH": "Север", "SOUTH": "Юг"}
CUTS = ("article", "owner", "territory", "program", "period")


def allocation(inputs, snapshot, result):
    """Роспись выбранного набора. None — набора или графика платежей нет."""
    budget, payments = inputs.get("budget"), result.get("payments")
    if not budget or payments is None or result.get("cost") is None:
        return None
    codes = list(result["limits"])
    balance = snapshot["budget"]
    plan = (inputs.get("income") or budget)["parameters"]
    rows = []

    def add(code, title, owner, article, periods, territory="NG", program=NO_DATE):
        periods = {day: {c: Fraction(x[c]) for c in codes} for day, x in periods.items()}
        if any(x for row in periods.values() for x in row.values()):
            rows.append({"code": code, "title": title, "owner": owner, "article": article,
                         "territory": territory, "program": program, "periods": periods})

    def same(value):
        return dict.fromkeys(codes, Fraction(value))

    early = [Fraction(budget["cash"]["other"][day]) for day in DATES[:2]]
    rest = Fraction(plan["current_payments"]) - Fraction(budget["cash"]["detail"]) - sum(early)
    add("CURRENT", "Остальные текущие выплаты", "FINANCE", "OR",
        dict(zip(DATES, map(same, [*early, rest]))))
    add("INTEREST", "Проценты по займу", "FINANCE", "OR", {DATES[-1]: {
        c: sum(Fraction(x["amount"]) for x in snapshot["debt"]["coupons"][c]) for c in codes}}, program="DEBT")
    add("REPAYMENT", "Погашение займа", "FINANCE", "OR", {DATES[-1]: same(plan["repayment"])}, program="DEBT")
    for line in payments["lines"]:
        row = budget["obligations"][line["code"]]
        add(line["code"], line["title"], row["agency"], "OR",
            {day: same(x) for day, x in line["amounts"].items()}, territory=row.get("territory", "NG"))
    for row in snapshot["subsidies"]:
        add(row["code"], f"Субсидия {row['code']}", "TREASURY", "SUB", {DATES[-1]: same(row["federal"])},
            territory=row["region"])
    share = Fraction(inputs["june_share"])
    for code in result["selected"]:
        info = budget["projects"][code]
        part = Fraction((result.get("volumes") or {}).get(code, {}).get("share_pct", 100)) / 100
        cost = part * max(Fraction(snapshot["projects"][code]["cost"][c]) for c in codes)
        add(code, inputs["projects"][code]["name"], info["owner"], info["article"],
            {DATES[1]: same(cost * share), DATES[2]: same(cost * (1 - share))},
            territory=info["territory"], program=info["program"])
    add("RESERVE", "Чрезвычайный фонд (ЧФ)", "EMERGENCY", "RCH",
        {NO_DATE: {c: balance[c]["reserve"] for c in codes}})
    add("AID", "Помощь сверх резерва (Доп)", "EMERGENCY", "RCH",
        {NO_DATE: {c: balance[c]["extra"] for c in codes}})
    add("IDLE", "Целевые деньги без договоров", "TREASURY", "O",
        {NO_DATE: {c: balance[c]["idle"] for c in codes}})
    add("BALANCE", "Остаток после отбора", "FINANCE", "O",
        {NO_DATE: {c: Fraction(balance[c]["limit"]) - Fraction(result["cost"]) for c in codes}})
    return _summary(rows, codes, {c: Fraction(balance[c]["cap"]) for c in codes})


def _summary(rows, codes, cap):
    totals = {c: sum((x[c] for row in rows for x in row["periods"].values()), Fraction(0)) for c in codes}
    titles = {"article": ARTICLES, "program": PROGRAMS, "territory": TERRITORIES, "owner": {}, "period": {}}
    cuts = {}
    for cut in CUTS:
        parts = {}
        for row in rows:
            for day, amounts in row["periods"].items():
                part = parts.setdefault(day if cut == "period" else row[cut], dict.fromkeys(codes, Fraction(0)))
                for c in codes:
                    part[c] += amounts[c]
        cuts[cut] = [{"code": key, "title": titles[cut].get(key, key), "amounts": _texts(part),
                      # Знаменатель доли — предел выплат своего сценария.
                      "share_pct": {c: text(100 * part[c] / cap[c]) if cap[c] else None for c in codes}}
                     for key, part in sorted(parts.items(), key=lambda x: _order(cut, x[0]))]
    return {"scenarios": codes, "cap": _texts(cap), "totals": _texts(totals),
            "difference": _texts({c: totals[c] - cap[c] for c in codes}), "cuts": cuts,
            "rows": [{**row, "periods": {day: _texts(x) for day, x in row["periods"].items()},
                      "amounts": _texts({c: sum(x[c] for x in row["periods"].values()) for c in codes})}
                     for row in rows]}


def _order(cut, key):
    known = {"article": list(ARTICLES), "program": list(PROGRAMS), "period": [*DATES, NO_DATE]}.get(cut, [])
    return (known.index(key) if key in known else len(known), key)


def _texts(row):
    return {k: text(x) for k, x in row.items()}
