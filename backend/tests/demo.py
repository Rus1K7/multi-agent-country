"""Доступ к учебным планам в формате Plan (те же данные, что отдаёт POST /plans)."""
import copy
import json
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "app" / "data"


def _load(name):
    return copy.deepcopy(json.loads((DATA_DIR / name).read_text(encoding="utf-8")))


def budget_plan():
    return _load("budget_plan.json")


def cash_plan():
    return _load("cash_plan.json")
