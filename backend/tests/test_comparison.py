"""Сравнение версий и чувствительность выбора: сценарий защиты «с 252 до 240»."""
import json
import random
from fractions import Fraction as F

import pytest

from app.adapters.portfolio_adapter import loans, plan_inputs
from app.agents.process import load
from app.model import sensitivity as model
from app.model.comparison import compare
from app.model.portfolio import calculate
from app.model.sensitivity import sensitivity
from tests.test_alpha import _change, _decided
from tests.test_search import JUNE, _project, _random_task, _task

CODES = ["S0", "S1", "S2", "S3"]
INDICATORS = load("expanded_v2")["indicators"]
SCALES = {g: row["scale"] for g, row in INDICATORS.items()}
RISE = _change("credit:D", "index_pct", "16")


@pytest.fixture(scope="module")
def runs():
    return _decided().runs[-1], _decided(changes=[RISE]).runs[-1]


@pytest.fixture(scope="module")
def limits(runs):
    found = sensitivity(runs[0]["snapshot"], CODES, scales=SCALES, loans=loans(plan_inputs()))
    return found, {(row["code"], row["subject"]): row for row in found["rows"]}


# ----- сравнение -----

def test_defence_scenario_jobs_fall_from_252_to_240(runs):
    shown = compare(*runs, INDICATORS)
    jobs = next(row for row in shown["goals"] if row["goal"] == "jobs")
    assert jobs["forecast"] == {"base": "252", "other": "240", "delta": "-12"} and jobs["unit"] == "человек"
    assert [round(F(jobs["target_pct"][k]), 2) for k in ("base", "other")] == [F("96.92"), F("92.31")]
    # Единственная причина — смета Г. Одна правка во всех сценариях — одна строка.
    assert shown["conditions"] == [{"code": "cost", "subject": "D", "goal": None, "scenario": None,
                                    "base": "46.2", "other": "49.4", "delta": "3.2"}]
    old, new = shown["sets"]
    assert (old["projects"], old["base"]["chosen"], old["other"]["feasible"]) == (["B", "D"], True, True)
    assert round(F(old["other"]["effect"]), 2) == F("14.57") and new["other"]["effect"] == "15"
    assert (new["projects"], new["base"]["effect"], new["other"]["chosen"]) == (["B", "C"], "15", True)
    health = next(row for row in shown["goals"] if row["goal"] == "health")
    assert health["forecast"] == {"base": "9600", "other": "9600", "delta": "0"}


def test_same_version_has_no_differences(runs):
    shown = compare(runs[0], runs[0], INDICATORS)
    assert shown["conditions"] == [] and all(row["rows"] == [] and row["ok"] for row in shown["balance"])
    assert len(shown["sets"]) == 1


def test_balance_explains_the_limit(runs):
    changed = _decided(changes=[_change("scenario:S3", "limit", "108")])
    row = compare(runs[0], changed.runs[-1], INDICATORS)["balance"][CODES.index("S3")]
    assert row["ok"] and [(x["code"], x["effect"]) for x in row["rows"]] == [("manual", "-1")]


def test_broken_balance_is_noticed(runs):
    budget = {**runs[0]["snapshot"]["budget"], "S0": {**runs[0]["snapshot"]["budget"]["S0"], "income": "1"}}
    broken = {**runs[0], "snapshot": {**runs[0]["snapshot"], "budget": budget}}
    assert [row["ok"] for row in compare(runs[0], broken, INDICATORS)["balance"]] == [False, True, True, True]


def test_stopped_choice_can_be_compared(runs):
    stopped = _decided(changes=[_change("debt:LOAN", "borrowing_limit", "70")]).runs[-1]
    shown = compare(runs[0], stopped, INDICATORS)
    jobs = next(row for row in shown["goals"] if row["goal"] == "jobs")
    assert jobs["forecast"] == {"base": "252", "other": None, "delta": None}
    assert shown["sets"] == [{"projects": ["B", "D"], "base": shown["sets"][0]["base"], "other": None}]


# ----- чувствительность -----

def test_thresholds_of_the_training_plan(limits):
    found, rows = limits
    assert (found["chosen"], found["effect"]) == (["B", "D"], "17.5")
    assert found["runner_up"] == {"projects": ["B", "C"], "effect": "15", "gap": "2.5"}
    price = rows["cost", "D"]["up"]
    # 2,5 млн отрыва × 1,05 × 1,04 = 2,73: здесь ничья, дальше лучше Б + В.
    assert (price["holds"], price["changes"], price["delta"]) == ("48.92", "48.93", "2.73")
    assert price["tied"] == [["B", "C"], ["B", "D"]] and price["chosen"] == ["B", "C"]
    assert rows["cost", "D"]["down"]["changes"] is None
    # Та же цена через ставку: 40 млн × (14,83 − 8) % = 2,732.
    assert rows["credit", "D"]["up"]["changes"] == "14.83" and rows["credit", "D"]["up"]["chosen"] == ["B", "C"]
    assert (rows["staff", None]["down"]["holds"], rows["staff", None]["down"]["changes"]) == ("145", "144")
    # Гарантия Б равна минимуму: запаса нет, порог указан в людях.
    health = rows["minimum", "health"]
    assert (health["value"], health["up"]["holds"], health["up"]["changes"]) == ("9000", "9000", "9001")


def test_threshold_is_confirmed_by_a_new_plan():
    """Пороги ставки проверяет обычный путь: правка плана и полное согласование."""
    chosen = [_decided(changes=[_change("credit:D", "index_pct", x)]).runs[-1]["chosen"] for x in ("14.82", "14.83")]
    assert chosen == [["B", "D"], ["B", "C"]]


def test_thresholds_agree_with_a_full_scan(monkeypatch):
    """На случайных задачах порог сверен с проверкой каждого шага диапазона."""
    monkeypatch.setattr(model, "CENT", F(1))
    rng, checked = random.Random(7), 0
    while checked < 60:
        task = _random_task(rng)
        codes = list(task["scenarios"])
        found = sensitivity(task, codes)
        if found is None:
            continue
        base = calculate(task, codes)
        plan = model._plan(base)
        rows = list(model._conditions(task, base, {}, {}))
        for row, shown in rng.sample(list(zip(rows, found["rows"])), 3):
            for name, sign, room in (("down", -1, row["value"] - row["low"]), ("up", 1, row["high"] - row["value"])):
                first = next((n for n in range(1, int(room / row["step"]) + 1) if model._plan(
                    calculate(row["shift"](sign * n * row["step"]), codes)) != plan), None)
                expected = None if first is None else row["value"] + sign * first * row["step"]
                got = shown[name]["changes"]
                assert (got and F(got)) == expected, (row["code"], row["subject"], name)
        checked += 1


def test_unproved_search_gives_no_threshold(monkeypatch):
    task = _task(limit="6", projects={"A": _project()})
    assert sensitivity(task, ["S"]) is not None
    real = model.calculate
    calls = []

    def limited(snapshot, codes):
        calls.append(1)
        return real(snapshot, codes) if len(calls) == 1 else {**real(snapshot, codes), "certainty": "bounded"}
    monkeypatch.setattr(model, "calculate", limited)
    rows = {row["code"]: row for row in sensitivity(task, ["S"])["rows"]}
    assert rows["cost"]["up"] == rows["limit"]["down"] == {"checked": None, "changes": None}


def test_no_projects_and_no_solution_are_different():
    """Лучше ничего не делать, пока минимум услуги это допускает."""
    task = _task(projects={"A": _project(effect="-1", volume=None, service={"g": "0"})})
    found = sensitivity(task, ["S"])
    least = next(row for row in found["rows"] if row["code"] == "minimum")
    assert found["chosen"] == [] and (least["up"]["changes"], least["up"]["effect"]) == ("1", None)


def test_preliminary_choice_has_no_thresholds():
    first = _decided().runs[0]
    assert first["preliminary"] and calculate(first["snapshot"], CODES)["status"] == "insufficient_data"
    assert sensitivity(first["snapshot"], CODES) is None


def test_committed_project_cannot_leave(runs):
    """Начатый проект не уступит место, поэтому подорожание упирается в лимит."""
    snapshot = {**runs[0]["snapshot"], "committed": ["D"]}
    row = next(r for r in sensitivity(snapshot, CODES, scales=SCALES)["rows"]
               if (r["code"], r["subject"]) == ("cost", "D"))
    # 109 − 56,7 = 52,3: дальше Б + Г не помещается, а без Б нет гарантии наблюдения.
    assert (row["up"]["holds"], row["up"]["changes"], row["up"]["effect"]) == ("52.3", "52.31", None)


def test_minimum_is_counted_in_people(runs):
    """Гарантия Б 9 600 при минимуме 9 000: запас 600 человек, а не 6 сотен по одному."""
    snapshot = json.loads(json.dumps(runs[0]["snapshot"]))
    snapshot["projects"]["B"]["guaranteed"]["health"] = "16"
    row = next(r for r in sensitivity(snapshot, CODES, scales=SCALES)["rows"]
               if (r["code"], r["subject"]) == ("minimum", "health"))
    assert (row["up"]["holds"], row["up"]["changes"]) == ("9600", "9601")


def test_cash_threshold_with_several_schedules():
    """Проекту нужно 5 млн к июню, лучший график оставляет 8: можно потерять ровно 3."""
    task = _task("10", {"P": _project(volume=None)}, cash=[{"date": JUNE, "share": "0.5", "limit": "8"}],
                 schedules=[{"left": {JUNE: "2"}}, {"left": {JUNE: "8"}}])
    row = next(r for r in sensitivity(task, ["S"])["rows"] if r["code"] == "cash")
    assert (row["value"], row["down"]["holds"], row["down"]["changes"]) == ("8", "5", "4.99")


def test_scenarios_are_shown_apart_when_they_differ(runs):
    changed = json.loads(json.dumps(runs[0]))
    changed["snapshot"]["projects"]["D"]["cost"]["S2"] = "47"
    row, = compare(runs[0], changed, INDICATORS)["conditions"]
    assert (row["code"], row["scenario"], row["delta"]) == ("cost", "S2", "0.8")
