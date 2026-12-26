"""Входы профиля expanded_v2 -> snapshot модели portfolio."""
import json
from decimal import Decimal
from pathlib import Path

from ..utils import fmt_decimal

INPUTS_PATH = Path(__file__).resolve().parent.parent / "data" / "expanded_inputs.json"
JUNE = "2027-06-30"


def load_inputs():
    return json.loads(INPUTS_PATH.read_text(encoding="utf-8"))


def build_portfolio_snapshot(inputs, admissions=None, goal="health", scale=100):
    """admissions — решения о допуске по проектам, которым оно нужно:
    {"B": {"decision": "allowed", "guaranteed": 9000}}. Гарантия берётся только
    из подтверждения. scale переводит людей в единицу модели (сотни пациентов)."""
    admissions = admissions or {}
    goals = {code: {key: str(row[key]) for key in ("base", "minimum", "target", "ceiling")}
             | {"unit": row["unit"], "weight": row.get("weight")}
             for code, row in inputs["services"].items()}
    projects = {}
    for code, row in inputs["projects"].items():
        # Прирост науки учитывается только после приёмки, поэтому здесь его нет.
        expected = {g: str(x) for g, x in row["service_increment"].items()}
        guaranteed = dict(expected)
        decision = "allowed"
        if code in admissions:
            decision = admissions[code]["decision"]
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
            "source_allowed": row.get("source_allowed", True),
        }
    return {
        "scenarios": {code: {"limit": limit}
                      for code, limit in zip(inputs["scenarios"], inputs["limits"])},
        "price_index": inputs["price_index"],
        "discount_rate": inputs["discount_rate"],
        "hours": dict(inputs["hours"]),
        "cash": [{"date": JUNE, "share": inputs["june_share"], "limit": inputs["june_limit"]}],
        "incompatible": [list(pair) for pair in inputs["incompatible"]],
        "goals": goals,
        "projects": projects,
    }
