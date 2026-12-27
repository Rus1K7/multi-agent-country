"""Входы профиля expanded_v2 -> snapshot модели portfolio."""
import json
import re
from decimal import Decimal
from fractions import Fraction
from itertools import product
from pathlib import Path

from ..model.alpha import emergency_reserve, fund_transfer
from ..model import cash as schedules
from ..model.cash import least, needs
from ..model.debt import debt_checks, interest, price_growth
from ..model.portfolio import calculate, text
from ..utils import fmt_decimal
from . import obligations
from .obligations import CONTRACTS, DATES, GENERAL, ObligationError

DATA = Path(__file__).resolve().parent.parent / "data"
INPUTS_PATH = DATA / "expanded_inputs.json"
JUNE, YEAR_END = DATES[1:]
AGENCIES = ("HEALTH", "SCIENCE", "EDU", "LABOUR", "TREASURY", "FINANCE")  # владельцы строк реестра


def load_inputs():
    return json.loads(INPUTS_PATH.read_text(encoding="utf-8"))


def load_budget():
    """Плановый баланс: из чего складываются лимиты 150, 148, 129 и 109."""
    return json.loads((DATA / "budget_2027.json").read_text(encoding="utf-8"))


def plan_inputs():
    """Входы нового плана: заявки и баланс."""
    return {**load_inputs(), "budget": load_budget()}


def with_budget(inputs):
    """Входы плана, созданного раньше, получают недостающие части баланса.

    Сохранённое всегда сильнее. Реестр берётся целиком, иначе вернулись бы убранные строки."""
    default, saved = load_budget(), inputs.get("budget") or {}
    return {**inputs, "budget": {**_merge(default, saved),
                                 "obligations": saved.get("obligations", default["obligations"])}}


def _merge(default, saved):
    if not isinstance(default, dict) or not isinstance(saved, dict):
        return saved
    return {**default, **{k: _merge(default[k], v) if k in default else v for k, v in saved.items()}}


# Что можно менять в плане: тип объекта -> поле -> где лежит значение.
EDITABLE = {
    "project": ("hours", "savings", "nominal_cost", "additional_income", "volume"),
    "scenario": ("limit",),
    "resource": ("total",),
    "cash": ("limit",),
    "subsidy": ("terms",),
    "fund": ("share_pct", "ceiling", "approved"),
    "reserve": ("coverage_pct", "approved", "extra"),
    "obligation": ("new", "terms"),
    "debt": ("fixings", "balance_limit", "borrowing_limit", "service_pct"),
    "credit": ("base", "agreed_pct", "index_pct", "pass_pct", "from"),
}
MONTH_START = re.compile(r"2027-(0[1-9]|1[0-2])-01")
MONEY = re.compile(r"\d{1,12}(\.\d{1,6})?")
REGIONS = ("NORTH", "SOUTH")


class ChangeError(ValueError):
    """Правка отклонена. field — номер правки, значение в текст не попадает."""

    def __init__(self, index, message):
        super().__init__(message)
        self.field, self.message = f"changes.{index}", message


def apply_changes(inputs, changes):
    """Новая версия входов. Одна запрещённая правка отклоняет весь набор."""
    inputs = json.loads(json.dumps(inputs))
    for i, change in enumerate(changes):
        kind, _, code = change["object"].partition(":")
        field, value = change["field"], change["value"]
        if field not in EDITABLE.get(kind, ()):
            raise ChangeError(i, "Это поле нельзя изменить.")
        if kind == "project" and code in inputs["projects"]:
            if field in ("nominal_cost", "additional_income"):
                if not isinstance(value, dict) or not set(value) <= set(inputs["scenarios"]):
                    raise ChangeError(i, "Укажите значения по сценариям.")
                value = {**inputs["projects"][code][field], **value}
            elif field == "volume":
                value = _volume(value, i)
            inputs["projects"][code][field] = value
        elif kind == "scenario" and inputs.get("income"):
            raise ChangeError(i, "Лимит рассчитан из доходов. Загрузите новую книгу.")
        elif kind == "scenario" and code in inputs["scenarios"]:
            if not isinstance(value, str) or not re.fullmatch(r"-?\d{1,12}(\.\d{1,6})?", value):
                raise ChangeError(i, "Недопустимое значение.")
            inputs["limits"][inputs["scenarios"].index(code)] = value
        elif kind == "resource" and code == "hours":
            inputs["hours"]["total"] = value
        elif kind == "subsidy":
            inputs["subsidies"] = _subsidies(inputs.get("subsidies", {}), code, value, i)
        elif kind == "cash" and code == JUNE:
            inputs["june_limit"] = _money(value, i)
        elif change["object"] in ("fund:FUND", "reserve:RESERVE") and inputs.get("budget"):
            inputs["budget"]["policy"][kind][field] = _policy(kind, field, value, i)
        elif change["object"] == "debt:LOAN" and inputs.get("budget"):
            inputs["budget"]["debt"][field] = _fixings(value, i) if field == "fixings" else (
                _percent(value, i) if field == "service_pct" else _money(value, i))
        elif kind == "credit" and code in (inputs.get("budget") or {}).get("credit", {}):
            inputs["budget"]["credit"][code][field] = (
                _money(value, i) if field == "base" else
                _month(value, i) if field == "from" else _percent(value, i))
        elif kind == "obligation" and inputs.get("budget"):
            try:
                inputs["budget"]["obligations"] = obligations.change(
                    inputs["budget"]["obligations"], code, field, value, AGENCIES)
            except ObligationError as exc:
                raise ChangeError(i, str(exc)) from None
        else:
            raise ChangeError(i, "Такого объекта в плане нет.")
        # Правку проверяет сама модель: типы, единицы и границы описаны в ней.
        # Проверяем все редактируемые колонки, включая не участвующие в отборе.
        validation = {**inputs, "selected_scenarios": inputs["scenarios"]}
        checked = calculate(build_portfolio_snapshot(validation), list(inputs["scenarios"]))
        if checked["status"] == "invalid_input":
            raise ChangeError(i, "Недопустимое значение.")
    return inputs


def _money(value, index):
    if not isinstance(value, str) or not MONEY.fullmatch(value):
        raise ChangeError(index, "Укажите сумму в млн, не меньше нуля.")
    return value


def _volume(value, index):
    """Какой частью можно запустить проект. None — только целиком."""
    if value is None:
        return None
    if not isinstance(value, dict) or set(value) != {"min_pct", "step_pct"}:
        raise ChangeError(index, "Укажите наименьший объём и шаг в процентах.")
    low, step = (Decimal(_percent(value[k], index)) for k in ("min_pct", "step_pct"))
    if not step or (100 - low) / step > 1000:
        raise ChangeError(index, "Шаг объёма — больше нуля и не мельче тысячной части.")
    return value


def _percent(value, index):
    if Decimal(_money(value, index)) > 100:
        raise ChangeError(index, "Процент — от 0 до 100.")
    return value


def _month(value, index):
    if not isinstance(value, str) or not MONTH_START.fullmatch(value):
        raise ChangeError(index, "Дата — первое число месяца 2027 года.")
    return value


def _fixings(value, index):
    """Даты пересмотра купона. Первая — 1 января: ставка на начало года нужна всегда."""
    if not isinstance(value, list) or not 0 < len(value) <= 12:
        raise ChangeError(index, "Укажите даты пересмотра ставки.")
    days = sorted(_month(day, index) for day in value)
    if len(set(days)) != len(days) or days[0] != "2027-01-01":
        raise ChangeError(index, "Даты пересмотра не повторяются и начинаются с 1 января.")
    return days


def _policy(kind, field, value, index):
    """Разрешения парламента и правительства по фонду и резерву."""
    if field in ("share_pct", "coverage_pct"):
        top = 50 if field == "share_pct" else 100
        share = Decimal(_money(value, index))
        if share > top or (field == "coverage_pct" and not share):
            raise ChangeError(index, "Доля дохода фонда — от 0 до 50 %." if field == "share_pct"
                              else "Покрытие — больше 0 и не больше 100 %.")
        return value
    if kind == "fund":
        return _money(value, index)
    if value is None:
        return None
    # Сумма резерва без документа — догадка, а не решение.
    names = {"amount", "basis"} | ({"from"} if field == "extra" else set())
    if not isinstance(value, dict) or set(value) != names:
        raise ChangeError(index, "Укажите сумму, документ и дату, с которой нужны деньги."
                          if field == "extra" else "Укажите сумму и документ.")
    if not isinstance(value["basis"], str) or not 0 < len(value["basis"].strip()) <= 200:
        raise ChangeError(index, "Укажите документ, которым утверждена сумма.")
    if field == "extra" and value["from"] not in DATES:
        raise ChangeError(index, "Дата должна совпадать со сроком кассового плана.")
    return {**value, "amount": _money(value["amount"], index), "basis": value["basis"].strip()}


def _subsidies(known, code, terms, index):
    """Условия субсидии региону или None, чтобы её убрать."""
    rest = {k: v for k, v in known.items() if k != code}
    if terms is None:
        return rest
    if not re.fullmatch(r"SUB-[A-Z0-9]{1,10}", code):
        raise ChangeError(index, "Код субсидии: SUB- и до 10 букв или цифр.")
    if not isinstance(terms, dict) or set(terms) != {"full_cost", "share_pct", "region", "source_code"}:
        raise ChangeError(index, "Укажите стоимость, долю региона, регион и источник.")
    cost, share = str(terms["full_cost"]), terms["share_pct"]
    if not re.fullmatch(r"\d{1,9}(\.\d{1,6})?", cost) or not Decimal(cost):
        raise ChangeError(index, "Полная стоимость должна быть больше нуля.")
    if type(share) is not int or not 0 <= share <= 100:
        raise ChangeError(index, "Доля региона — целое число от 0 до 100.")
    if terms["region"] not in REGIONS or terms["source_code"] not in ("S-HEALTH", "S-SCIENCE", "S-EDU"):
        raise ChangeError(index, "Неизвестный регион или источник.")
    return {**rest, code: {**terms, "full_cost": cost}}


SOURCE = {"allowed": True, "denied": False, "unknown": None}


def _strictest(*decisions):
    """Отказ сильнее ожидания, ожидание сильнее согласия."""
    return next((d for d in ("denied", "unknown") if d in decisions), "allowed")


def build_portfolio_snapshot(inputs, admissions=None, goal="health", scale=100, *,
                             readiness=None, sources=None, conflicts=None, supply=None,
                             accepted=None, subsidies=None, fund=None, emergency=None,
                             cash=None, rate=None, executed=None):
    """Решения ведомств переводятся в ограничения модели.

    admissions — допуск с гарантией: {"B": {"decision": "allowed", "guaranteed": 9000}}.
    readiness, sources и conflicts — решения по проектам {"D": "denied"} и парам
    {"C+D": "denied"}. Без sources и conflicts берутся условия из самих входов.
    supply — решения о сроке поставки. accepted — принятые результаты {"B": 1}: до приёмки
    вклад в науку не учитывается. subsidies — решения по субсидиям, их федеральная часть
    вычитается из лимита один раз, до отбора проектов.
    fund и emergency — отчёты управляющего фондом и службы ЧС, cash — ответы Казначейства о
    целевых деньгах по срокам, rate — решение ЦБ о ставке. Без них берётся плановый баланс.
    executed — что уже оплачено по прежней росписи: {"B": {"2027-06-30": "28.35"}}.
    scale переводит людей в единицу модели (сотни пациентов)."""
    admissions, readiness, supply = admissions or {}, readiness or {}, supply or {}
    if conflicts is None:
        conflicts = {"+".join(pair): "denied" for pair in inputs["incompatible"]}
    goals = {code: {key: str(row[key]) for key in ("base", "minimum", "target", "ceiling")}
             | {"unit": row["unit"], "weight": row.get("weight")}
             for code, row in inputs["services"].items()}
    projects = {}
    for code, row in inputs["projects"].items():
        expected = {g: str(x) for g, x in row["service_increment"].items()}
        if (accepted or {}).get(code):
            expected["science"] = str(accepted[code])
        guaranteed = dict(expected)
        decision = _strictest(admissions.get(code, {}).get("decision"), readiness.get(code),
                              supply.get(code))
        if code in admissions:
            guaranteed[goal] = "0"
            if admissions[code].get("guaranteed") is not None:
                level = Decimal(admissions[code]["guaranteed"]) / scale
                guaranteed[goal] = fmt_decimal(level - Decimal(goals[goal]["base"]))
        growth = _growth((inputs.get("budget") or {}).get("credit", {}).get(code))
        projects[code] = {
            "hours": row["hours"],
            "savings": row["savings"],
            "cost": {c: x if x is None or not growth else text(Fraction(x) + growth)
                     for c, x in row["nominal_cost"].items()},
            "volume": {"max": "100", "min": row["volume"]["min_pct"], "step": row["volume"]["step_pct"]}
            if row.get("volume") else None,
            "growth": text(growth),
            "income": dict(row["additional_income"]),
            "expected": expected,
            "guaranteed": guaranteed,
            "admission": decision,
            "source_allowed": (row.get("source_allowed", True) if sources is None
                               else SOURCE[sources.get(code, "unknown")]),
        }
    funded = [_subsidy(code, terms, (subsidies or {}).get(code, {}))
              for code, terms in sorted(inputs.get("subsidies", {}).items())]
    federal = sum((Fraction(s["federal"]) for s in funded), Fraction(0))
    alpha = _alpha(inputs, fund, emergency, cash, rate, federal, executed or {})
    return {
        # Начатый проект из новой версии не выпадает: пересчитывается только свободная часть.
        "executed": executed or {},
        "committed": sorted(set(executed or {}) & set(projects)),
        "scenarios": {code: {"limit": limit} for code, limit in alpha["limits"].items()},
        "budget": alpha["budget"],
        "fund": alpha["fund"],
        "reserve": alpha["reserve"],
        "calendar": alpha["calendar"],
        "payments": alpha["payments"],
        "schedules": alpha["schedules"],
        "debt": alpha["debt"],
        "subsidies": funded,
        "unconfirmed": alpha["unconfirmed"] + [s["code"] for s in funded
                                               if s["decision"] == "unknown"],
        "price_index": inputs["price_index"],
        "discount_rate": inputs["discount_rate"],
        "hours": {**inputs["hours"], **alpha["hours"]},
        "cash": [{"date": JUNE, "share": inputs["june_share"], "limit": alpha["june"]}],
        "incompatible": [p.split("+") for p, d in conflicts.items() if d == "denied"],
        "unclear_pairs": [p.split("+") for p, d in conflicts.items() if d == "unknown"],
        "goals": goals,
        **({"goal_weights": inputs["goal_weights"]} if "goal_weights" in inputs else {}),
        "projects": projects,
    }


def _subsidy(code, terms, answer):
    """Кто сколько платит. До ответа региона из лимита вычитается плановая федеральная часть."""
    decision, cost = answer.get("decision", "unknown"), Decimal(terms["full_cost"])
    required = cost * terms["share_pct"] / 100
    if decision == "denied":
        regional, federal = Decimal(answer["regional"]), Decimal(0)
    elif decision == "allowed":
        regional = Decimal(answer["regional"])
        federal = cost - regional
    else:
        regional = None
        federal = cost - required
    return {"code": code, "decision": decision, "region": terms["region"],
            "full_cost": terms["full_cost"], "share_pct": terms["share_pct"],
            "regional": None if regional is None else fmt_decimal(regional),
            "shortage": fmt_decimal(required - regional) if decision == "denied" else None,
            "federal": fmt_decimal(federal)}


def contract_needs(inputs):
    """Сколько целевых денег нужно к каждому сроку. Об этом спрашивают Казначейство."""
    register = inputs["budget"]["obligations"]
    lines = [ways[0] for ways in obligations.choices(register, CONTRACTS)]
    return {day: text(x) for day, x in zip(DATES, needs(lines, 3))}


def _alpha(inputs, fund, emergency, cash, rate, federal, executed):
    """Лимиты проектов и касса по срокам: (Б1), (К1), (1).

    Лимит, заданный вручную, остаётся в силе: расхождение с балансом показано строкой manual."""
    limits = {c: Fraction(x) for c, x in zip(inputs["scenarios"], inputs["limits"])}
    if "selected_scenarios" in inputs:
        # У кассы, годовых ограничений и отбора должен быть один набор сценариев.
        limits = {c: limits[c] for c in inputs["selected_scenarios"] if c in limits}
    budget = inputs.get("budget")
    if budget is None:  # план прежней версии: баланса в нём нет
        return {"limits": {c: text(x - federal) for c, x in limits.items()}, "budget": None,
                "fund": None, "reserve": None, "calendar": [], "unconfirmed": [], "hours": {},
                "june": inputs["june_limit"], "payments": None, "debt": None,
                "schedules": []}
    plan, policy = inputs.get("income") or budget, budget["policy"]
    money = {k: Fraction(plan["parameters"][k]) for k in (
        "opening_balance", "borrowing", "fund_contribution", "current_payments", "repayment")}
    coupons = _coupons(inputs, plan, budget["debt"], rate)
    coupons = {code: coupons[code] for code in limits}
    due_interest = {c: sum(row["amount"] for row in rows) for c, rows in coupons.items()}
    transfers = {c: _transfer(fund, policy["fund"], c, plan["scenarios"][c]) for c in limits}
    reserve = _reserve(emergency, policy["reserve"])
    extra = policy["reserve"]["extra"]
    aid = Fraction(extra["amount"]) if extra else Fraction(0)

    register = budget["obligations"]
    contracts = [ways[0] for ways in obligations.choices(register, CONTRACTS, executed)]
    options = [list(lines) for lines in product(*obligations.choices(register, GENERAL, executed))]
    general = options[0]  # графики по заявкам ведомств
    tied, silent = _tied(budget["cash"], cash)
    due, latest = needs(contracts, 3), needs(general, 3)
    withheld = Fraction(budget["cash"]["withheld"])
    other = [Fraction(budget["cash"]["other"][day]) for day in DATES[:2]]
    # Остальные текущие выплаты: сводная сумма без договоров, расписанных в реестре.
    rest = money["current_payments"] - Fraction(budget["cash"]["detail"])
    spent = [other[0], sum(other), rest]
    early = _early_income(inputs, budget)
    manual_june = Fraction(inputs["june_limit"]) - Fraction(budget["cash"]["june_limit"])

    rows, days = {}, {day: [] for day in DATES}
    for code, base in limits.items():
        row = plan["scenarios"][code]
        kept = Fraction(row["reserve"]) if reserve["amount"] is None else reserve["amount"]
        year_end = money["repayment"] + due_interest[code]
        income = [early[0], sum(early), Fraction(row["income"])]
        manual = [Fraction(0), manual_june, base - Fraction(row["limit"])]
        for t, day in enumerate(DATES):
            last = t == len(DATES) - 1
            item = {
                "total": money["opening_balance"] - withheld + income[t] + (
                    transfers[code]["total"] + money["borrowing"]
                    - money["fund_contribution"] + withheld if last else 0),
                "tied": tied[t], "obligations": spent[t] + latest[t] + (year_end if last else 0),
                "reserve": kept, "extra": aid if extra and extra["from"] <= day else Fraction(0),
                "subsidies": federal if last else Fraction(0), "manual": manual[t]}
            item["left"] = item["total"] + item["manual"] - sum(
                item[k] for k in ("tied", "obligations", "reserve", "extra", "subsidies"))
            days[day].append((item["left"], code, item))
        signed = sum(line.total for line in contracts)
        rows[code] = {
            "income": Fraction(row["income"]), "fund": transfers[code]["total"],
            "opening": money["opening_balance"], "borrowing": money["borrowing"],
            "contribution": money["fund_contribution"], "cap": item["total"],
            "obligations": item["obligations"] + signed, "idle": tied[-1] - signed,
            "reserve": kept, "extra": aid, "subsidies": federal, "manual": manual[-1],
            "limit": item["left"]}

    # К каждому сроку сначала проверяются целевые деньги, затем общая касса худшего сценария.
    calendar, worst = [], {}
    for t, day in enumerate(DATES):
        if day not in silent:
            calendar.append({"date": day, "source": CONTRACTS, "need": text(due[t]),
                             "total": text(tied[t]), "left": text(tied[t] - due[t]),
                             "codes": [line.code for line in contracts if least(line)[t] > 0]})
        left, code, item = min(days[day], key=lambda x: x[:2])
        worst[day] = left
        calendar.append({"date": day, "source": GENERAL, "scenario": code,
                         "codes": [line.code for line in general if least(line)[t] > 0],
                         **{k: text(x) for k, x in item.items()}})
    unconfirmed = [code for code, unclear in (
        ("RATE", rate is not None and rate["decision"] == "unknown"),
        ("FUND", fund is not None and fund["decision"] == "unknown"),
        ("RESERVE", emergency is not None and reserve["amount"] is None)) if unclear]
    return {
        "limits": {c: row["limit"] for c, row in _texts(rows).items()}, "budget": _texts(rows),
        "fund": None if fund is None else {
            "decision": fund["decision"], "capital_gap": fund.get("capital_gap"),
            **{key: {c: text(t[key]) for c, t in transfers.items()} for key in ("future", "total")}},
        "reserve": {k: text(x) if isinstance(x, Fraction) else x for k, x in reserve.items()},
        "calendar": calendar, "june": text(worst[JUNE]),
        "unconfirmed": unconfirmed + [f"CASH-{day}" for day in silent],
        "debt": {
            "coupons": {c: [{"from": row["from"], "rate_pct": text(row["rate"] * 100),
                             "amount": text(row["amount"])} for row in rows]
                        for c, rows in coupons.items()},
            "checks": [{k: text(x) if isinstance(x, Fraction) else x for k, x in row.items()}
                       for row in debt_checks(
                opening=Fraction(budget["debt"]["opening"]), borrowing=money["borrowing"],
                repayment=money["repayment"],
                balance_limit=Fraction(budget["debt"]["balance_limit"]),
                borrowing_limit=Fraction(budget["debt"]["borrowing_limit"]),
                service={c: money["repayment"] + x for c, x in due_interest.items()},
                incomes={c: Fraction(plan["scenarios"][c]["income"]) for c in limits},
                share=Fraction(budget["debt"]["service_pct"]) / 100)]},
        # Касса строк реестра до проектов, нарастающим итогом, и сами строки.
        "payments": _payments(inputs, register, executed, tied, [
            worst[day] + latest[t] for t, day in enumerate(DATES)]),
        # Свободная касса при каждом сочетании разрешённых графиков.
        "schedules": [] if len(options) == 1 else [
            {"left": {day: text(worst[day] + latest[t] - need)
                      for t, (day, need) in enumerate(zip(DATES, needs(lines, 3)))}} for lines in options],
        "hours": {key: emergency[name] for key, name in (
            ("emergency_used", "hours_used"), ("emergency_reserved", "hours_reserved"))
            if emergency and emergency.get(name) is not None}}


def _texts(rows):
    return {code: {k: text(x) for k, x in row.items()} for code, row in rows.items()}


def _coupons(inputs, plan, debt, report):
    """Проценты по займу в каждом сценарии.

    Базовый сценарий идёт по решениям ЦБ. В остальных задана ставка стресса, и она
    не бывает мягче уже опубликованной."""
    planned = {c: Fraction(plan["scenarios"][c]["rate"]) for c in inputs["scenarios"]}
    base = planned[inputs["scenarios"][0]]
    if report and report["decision"] == "known":
        published = [("", Fraction(report["rate_pct"]) / 100)]
        if report.get("next_rate_pct") is not None:
            published.append((report["effective"], Fraction(report["next_rate_pct"]) / 100))
    else:
        published = [("", base)]
    return {code: interest(
        Fraction(plan["parameters"]["debt"]), Fraction(plan["parameters"]["margin"]),
        [(day, max(x, stress) if stress > base else x) for day, x in published], debt["fixings"])
        for code, stress in planned.items()}


def loans(inputs):
    """{проект: (процент по кредиту подрядчика, прирост цены при другом проценте)}."""
    return {code: (Fraction(terms["index_pct"]),
                   lambda pct, terms=terms: _growth({**terms, "index_pct": pct}))
            for code, terms in ((inputs.get("budget") or {}).get("credit") or {}).items()}


def _growth(terms):
    if terms is None:
        return Fraction(0)
    agreed, current, passed = (Fraction(terms[k]) / 100 for k in ("agreed_pct", "index_pct", "pass_pct"))
    return price_growth(Fraction(terms["base"]), agreed, current, passed, terms["from"])


def _tied(plan, answers):
    """Целевые деньги по срокам и даты, о которых Казначейство ещё не ответило."""
    amounts, silent = [], []
    for day in DATES:
        answer = (answers or {}).get(day)
        if answer and answer.get("available") is not None:
            amounts.append(Fraction(answer["available"]))
        else:
            amounts.append(Fraction(plan["tied"][day]))
            if answers is not None:
                silent.append(day)
    return amounts, silent


def _early_income(inputs, budget):
    """Доходы первых двух сроков. Они одинаковы во всех сценариях: ставка и прибыль
    меняют только поступления второго полугодия."""
    if inputs.get("income"):
        return [sum(Fraction(row["calendar"][t]) for row in inputs["income"]["rows"]) for t in (0, 1)]
    return [Fraction(budget["cash"]["income"][day]) for day in DATES[:2]]


def _payments(inputs, register, executed, tied, general):
    def lines(source):
        return [{"code": ways[0].code, "total": text(ways[0].total), "wish": list(map(text, ways[0].wish)),
                 "ways": [{"low": list(map(text, way.low)), "high": list(map(text, way.high))}
                          for way in ways]} for ways in obligations.choices(register, source, executed)]
    free = lines(GENERAL)
    return {
        # Зависит ли график от выбранных проектов.
        "movable": any(len(row["ways"]) > 1 or row["ways"][0]["low"] != row["ways"][0]["high"] for row in free),
        "sources": [
            {"code": CONTRACTS, "projects": ["0", "0", "0"], "limits": list(map(text, tied)),
             "lines": lines(CONTRACTS)},
            {"code": GENERAL, "projects": ["0", inputs["june_share"], "1"], "limits": list(map(text, general)),
             "lines": free}]}


def payment_plan(inputs, snapshot, result):
    """График по строкам реестра после выбора проектов. None, если кассы не хватает.

    График выбирают последним: сначала узнают, каким проектам нужны деньги к сроку."""
    payments = snapshot["payments"]
    found = payments and schedules.payment_plan(payments, Fraction(result.get("cost") or 0))
    if not found:
        return None
    plans, moved = found
    register = inputs["budget"]["obligations"]
    return {"moved": text(moved), "lines": [
        {"code": row["code"], "title": register[row["code"]]["title"], "source": source["code"],
         "total": row["total"], "amounts": dict(zip(DATES, map(text, plans[row["code"]]))),
         "wish": dict(zip(DATES, row["wish"])),
         "moved": text(sum(abs(x - Fraction(w)) for x, w in zip(plans[row["code"]], row["wish"])))}
        for source in payments["sources"] for row in source["lines"]]}


def _transfer(report, policy, code, planned):
    """Перевод фонда за год в сценарии. Нет сведений — нет и будущего перевода."""
    if report is None:
        total = Fraction(planned["fund_transfer"])
        return {"future": total, "total": total}
    paid = Fraction(report.get("paid") or 0)
    if report["decision"] != "allowed":
        return {"future": Fraction(0), "total": paid}
    return fund_transfer(
        assets=Fraction(report["net_assets"]), rate=Fraction(report["real_return_pct"]) / 100,
        liquidity=Fraction(report["liquidity"]), paid=paid,
        share=Fraction(policy["share_pct"]) / 100, ceiling=Fraction(policy["ceiling"]),
        approved=Fraction(policy["approved"]),
        stopped=code in (report.get("stressed_scenarios") or []))


def _reserve(report, policy):
    """Сумма резерва и то, на чём она держится. amount=None — решения пока нет."""
    if report is None or report["decision"] == "unknown":
        return {"basis": "plan", "amount": None}
    old = Fraction(report["old_claims"])
    if report["decision"] == "history":
        losses = [Fraction(x) for x in report["losses"]]
        amount = emergency_reserve(old, losses, Fraction(policy["coverage_pct"]) / 100)
        return {"basis": "history", "amount": amount, "old_claims": old, "new_losses": amount - old,
                "years": len(losses), "coverage_pct": policy["coverage_pct"]}
    approved = policy["approved"]
    if approved is None:
        return {"basis": "needs_approval", "amount": None, "old_claims": old}
    new = Fraction(approved["amount"])
    return {"basis": "approved", "amount": old + new, "old_claims": old, "new_losses": new,
            "document": approved["basis"]}
