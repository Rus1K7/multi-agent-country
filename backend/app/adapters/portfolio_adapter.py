"""Входы профиля expanded_v2 -> snapshot модели portfolio."""
import json
import re
from decimal import Decimal
from pathlib import Path

from ..model.portfolio import calculate
from ..utils import fmt_decimal

INPUTS_PATH = Path(__file__).resolve().parent.parent / "data" / "expanded_inputs.json"
JUNE = "2027-06-30"


def load_inputs():
    return json.loads(INPUTS_PATH.read_text(encoding="utf-8"))


# Что можно менять в плане: тип объекта -> поле -> где лежит значение.
EDITABLE = {
    "project": ("hours", "savings", "nominal_cost", "additional_income"),
    "scenario": ("limit",),
    "resource": ("total",),
    "cash": ("limit",),
    "subsidy": ("terms",),
}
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
            inputs["june_limit"] = value
        else:
            raise ChangeError(i, "Такого объекта в плане нет.")
        # Правку проверяет сама модель: типы, единицы и границы описаны в ней.
        checked = calculate(build_portfolio_snapshot(inputs), list(inputs["scenarios"]))
        if checked["status"] == "invalid_input":
            raise ChangeError(i, "Недопустимое значение.")
    return inputs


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
                             accepted=None, subsidies=None):
    """Решения ведомств переводятся в ограничения модели.

    admissions — допуск с гарантией: {"B": {"decision": "allowed", "guaranteed": 9000}}.
    readiness, sources и conflicts — решения по проектам {"D": "denied"} и парам
    {"C+D": "denied"}. Без sources и conflicts берутся условия из самих входов.
    supply — решения о сроке поставки. accepted — принятые результаты {"B": 1}: до приёмки
    вклад в науку не учитывается. subsidies — решения по субсидиям, их федеральная часть
    вычитается из лимита один раз, до отбора проектов.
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
        projects[code] = {
            "hours": row["hours"],
            "savings": row["savings"],
            "cost": dict(row["nominal_cost"]),
            "income": dict(row["additional_income"]),
            "expected": expected,
            "guaranteed": guaranteed,
            "admission": decision,
            "source_allowed": (row.get("source_allowed", True) if sources is None
                               else SOURCE[sources.get(code, "unknown")]),
        }
    funded = [_subsidy(code, terms, (subsidies or {}).get(code, {}))
              for code, terms in sorted(inputs.get("subsidies", {}).items())]
    federal = sum((Decimal(s["federal"]) for s in funded), Decimal(0))
    return {
        "scenarios": {code: {"limit": fmt_decimal(Decimal(limit) - federal)}
                      for code, limit in zip(inputs["scenarios"], inputs["limits"])},
        "subsidies": funded,
        "unconfirmed": [s["code"] for s in funded if s["decision"] == "unknown"],
        "price_index": inputs["price_index"],
        "discount_rate": inputs["discount_rate"],
        "hours": dict(inputs["hours"]),
        "cash": [{"date": JUNE, "share": inputs["june_share"], "limit": inputs["june_limit"]}],
        "incompatible": [p.split("+") for p, d in conflicts.items() if d == "denied"],
        "unclear_pairs": [p.split("+") for p, d in conflicts.items() if d == "unknown"],
        "goals": goals,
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
