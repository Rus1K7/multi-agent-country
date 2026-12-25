"""Учебные примеры budget и cash (канонический формат Plan для фронтенда)."""
import copy
import json
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"


def load_fixture(name):
    path = DATA_DIR / name
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def budget_plan():
    return copy.deepcopy(load_fixture("budget_plan.json"))


def cash_plan():
    return copy.deepcopy(load_fixture("cash_plan.json"))
