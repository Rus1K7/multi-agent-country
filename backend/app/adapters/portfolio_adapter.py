"""Входы профиля expanded_v2 -> snapshot модели portfolio."""
import json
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
}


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
            inputs["limits"][inputs["scenarios"].index(code)] = value
        elif kind == "resource" and code == "hours":
            inputs["hours"]["total"] = value
        elif kind == "cash" and code == JUNE:
            inputs["june_limit"] = value
        else:
            raise ChangeError(i, "Такого объекта в плане нет.")
        # Правку проверяет сама модель: типы, единицы и границы описаны в ней.
        checked = calculate(build_portfolio_snapshot(inputs), list(inputs["scenarios"]))
        if checked["status"] == "invalid_input":
            raise ChangeError(i, "Недопустимое значение.")
    return inputs


SOURCE = {"allowed": True, "denied": False, "unknown": None}


def _strictest(*decisions):
    """Отказ сильнее ожидания, ожидание сильнее согласия."""
    return next((d for d in ("denied", "unknown") if d in decisions), "allowed")


def build_portfolio_snapshot(inputs, admissions=None, goal="health", scale=100, *,
                             readiness=None, sources=None, conflicts=None):
    """Решения ведомств переводятся в ограничения модели.

    admissions — допуск с гарантией: {"B": {"decision": "allowed", "guaranteed": 9000}}.
    readiness, sources и conflicts — решения по проектам {"D": "denied"} и парам
    {"C+D": "denied"}. Без sources и conflicts берутся условия из самих входов.
    scale переводит людей в единицу модели (сотни пациентов)."""
    admissions, readiness = admissions or {}, readiness or {}
    if conflicts is None:
        conflicts = {"+".join(pair): "denied" for pair in inputs["incompatible"]}
    goals = {code: {key: str(row[key]) for key in ("base", "minimum", "target", "ceiling")}
             | {"unit": row["unit"], "weight": row.get("weight")}
             for code, row in inputs["services"].items()}
    projects = {}
    for code, row in inputs["projects"].items():
        # Прирост науки учитывается только после приёмки, поэтому здесь его нет.
        expected = {g: str(x) for g, x in row["service_increment"].items()}
        guaranteed = dict(expected)
        decision = _strictest(admissions.get(code, {}).get("decision"), readiness.get(code))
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
    return {
        "scenarios": {code: {"limit": limit}
                      for code, limit in zip(inputs["scenarios"], inputs["limits"])},
        "price_index": inputs["price_index"],
        "discount_rate": inputs["discount_rate"],
        "hours": dict(inputs["hours"]),
        "cash": [{"date": JUNE, "share": inputs["june_share"], "limit": inputs["june_limit"]}],
        "incompatible": [p.split("+") for p, d in conflicts.items() if d == "denied"],
        "unclear_pairs": [p.split("+") for p, d in conflicts.items() if d == "unknown"],
        "goals": goals,
        "projects": projects,
    }
