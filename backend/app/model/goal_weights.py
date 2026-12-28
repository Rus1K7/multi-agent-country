"""β2, формула (6). Правительство утверждает всю версию сразу.

Десятичные значения нужны для отображения. При сравнении (11а) воспроизводим
точные дроби по исходным баллам, а не по округлённым десятичным значениям.
"""
from copy import deepcopy
from fractions import Fraction

from .nordgard_model import check, field, integer, money
from .numbers import number, text


def _features(goal, service, row):
    path = f"criteria.{goal}"
    keys = {"importance", "consequence", "days_left", "horizon_days", "scale_width", "demand", "unmet"}
    check(isinstance(row, dict) and not row.keys() - keys, path)

    def count(key):
        return integer(field(row, key, path), f"{path}.{key}")

    def points(key):
        value = count(key)
        check(value <= 4, f"{path}.{key}")
        return Fraction(value, 4)

    def indicator(key):
        # В файле услуг величины целые, в снимке расчёта — десятичные строки.
        value = field(service, key, f"goals.{goal}")
        return Fraction(money(str(value) if type(value) is int else value, f"goals.{goal}.{key}"))

    horizon = count("horizon_days")
    check(horizon > 0, f"{path}.horizon_days")
    width = number(row, "scale_width", path)
    check(width > 0, f"{path}.scale_width")
    demand, unmet = count("demand"), count("unmet")
    check(unmet <= demand, f"{path}.unmet")
    gap = indicator("target") - indicator("base")
    direction = service.get("direction", "more")
    check(direction in ("more", "less"), f"goals.{goal}.direction")
    if direction == "less":
        gap = -gap
    return {
        "importance": points("importance"),
        "consequence": points("consequence"),
        "urgency": max(Fraction(0), 1 - Fraction(count("days_left"), horizon)),
        "gap": min(Fraction(1), max(Fraction(0), gap / width)),
        "demand": Fraction(unmet, demand) if demand else Fraction(0),
    }


def _calculate(services, criteria, version):
    check(integer(version, "version") > 0, "version")
    check(isinstance(services, dict) and services, "goals")
    check(isinstance(criteria, dict) and not criteria.keys() - services.keys(), "criteria")
    features = {g: _features(g, service, field(criteria, g, "criteria")) for g, service in services.items()}
    scores = {g: sum(values.values()) / 5 for g, values in features.items()}
    total = sum(scores.values())
    weights = {g: score / total if total else Fraction(0) for g, score in scores.items()}

    def display(values):
        return {key: text(v) for key, v in values.items()}

    return dict(version=version, criteria=deepcopy(criteria), weights=display(weights), scores=display(scores),
                features={g: display(values) for g, values in features.items()}), weights


def calculate_weights(services, criteria, version):
    """Версия с исходными сведениями, нормированными признаками, баллами и весами."""
    return _calculate(services, criteria, version)[0]


def approved_weights(services, approved):
    """Проверить целостность версии и вернуть её точные веса для расчёта."""
    expected, weights = _calculate(services, field(approved, "criteria", "goal_weights"),
                                  field(approved, "version", "goal_weights"))
    check(approved == expected, "goal_weights")
    return weights
