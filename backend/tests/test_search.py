"""Делимые проекты, доказательство оптимума и выбор графика: M39, M40, B01–B04."""
import itertools
import random
from fractions import Fraction as F

import pytest

from app.adapters.portfolio_adapter import ChangeError, apply_changes, plan_inputs
from app.model import portfolio
from app.model.effect import joint_output, log2, net_effect, output, real_rate
from app.model.portfolio import calculate
from app.model.search import Budget, best_point, most
from tests.test_alpha import _change, _decided

JUNE, DECEMBER = "2027-06-30", "2027-12-31"


# ----- B01–B04 -----

def test_b01_immediate_payment_is_not_discounted():
    rate = real_rate(F("0.092"), F("0.05"))
    assert rate == F(4, 100)
    assert net_effect([F(8 + 6 - 1)], [rate]) == F("12.5")
    assert net_effect([F(8 + 6 - 1)], [rate], upfront=F(10)) == F("2.5")
    assert net_effect([F(0), F("108.16")], [rate, rate]) == 100  # второй год дисконтируется дважды


def test_b02_without_estimates_there_is_no_winner():
    empty = dict.fromkeys(("S0", "S1", "S2", "S3"))
    changes = [_change(f"project:{k}", "nominal_cost", empty) for k in "ABCD"]
    process = _decided(changes=changes)
    run = process.runs[-1]
    assert (process.status, run["result"], run["chosen"]) == ("waiting", "insufficient_data", [])
    assert run["pending"] == ["A", "B", "C", "D"]
    assert run["details"]["common_limit"] == "109" and run["details"]["spare"]["S0"] == "41"
    pair = next(v for v in run["details"]["variants"] if v["projects"] == ["A"])
    assert "estimate_unknown" in [x["code"] for x in pair["violations"]]


def test_b03_b04_output_and_joint_contribution():
    assert (output(F(4), F(1)), output(F(3), F(3))) == (4, 6)
    assert joint_output(F(4), [F(1), F(3)]) == 6
    assert joint_output(F(4), [F(0), F(3)]) == 0


def test_logarithm_never_promises_more():
    assert [log2(F(x)) for x in (1, 2, 8)] == [0, 1, 3] and log2(F(1, 4)) == -2
    three = log2(F(3))
    assert 0 < F("1.584962500721156181") - three < F(1, 10 ** 14)
    with pytest.raises(ValueError):
        log2(F(0))


# ----- модель -----

def _task(limit="6", projects=None, goals=None, hours=1000, **extra):
    goals = goals or {"g": {"base": "0", "minimum": "0", "target": "100", "ceiling": "100"}}
    return {"scenarios": {"S": {"limit": limit}}, "price_index": "1", "discount_rate": "0",
            "hours": {"total": hours, "committed": 0, "emergency_used": 0, "emergency_reserved": 0},
            "cash": [], "incompatible": [], "unclear_pairs": [],
            "goals": {g: {"unit": g, "weight": None, **row} for g, row in goals.items()},
            "projects": projects or {"P": _project()}, **extra}


def _project(cost="10", effect="20", volume=("10", "0", "1"), hours=0, service=None, **extra):
    """Цена и эффект указаны за полный объём."""
    total = str(F(cost) + F(effect))
    return {"hours": hours, "savings": "0", "cost": {"S": cost}, "income": {"S": total},
            "expected": service or {}, "guaranteed": service or {}, "admission": "allowed",
            "source_allowed": True, "volume": volume and dict(zip(("max", "min", "step"), volume)), **extra}


def test_m39_volume_is_six_and_proved():
    result = calculate(_task(), ["S"])
    assert (result["status"], result["certainty"]) == ("ok", "optimal")
    assert result["volumes"] == {"P": {"volume": "6", "share_pct": "60"}}
    assert (result["worst_effect"], result["cost"]) == ("12", "6")


@pytest.mark.parametrize("limit, volume, expected", [
    ("10", ("10", "0", "1"), "10"), ("100", ("10", "0", "1"), "10"),
    ("6.5", ("10", "0", "1"), "6"), ("6.5", ("10", "0", "0.5"), "6.5"),
    ("6", ("10", "0", "4"), "4"),       # 8 уже не помещается, между шагами останавливаться нельзя
    ("6", ("10", "6", "1"), "6"), ("6", ("10", "1", "3"), "4"),
    ("5.99", ("10", "6", "1"), None),   # наименьший объём запуска не проходит
    ("0", ("10", "0", "1"), None)])
def test_m39_borders_and_rounding(limit, volume, expected):
    result = calculate(_task(limit, {"P": _project(volume=volume)}), ["S"])
    assert result.get("volumes", {}).get("P", {}).get("volume") == expected
    assert result["status"] == "ok"  # без проекта план тоже допустим
    if expected is None:
        row, = [v for v in result["variants"] if v["projects"] == ["P"]]
        assert [x["code"] for x in row["violations"]] == ["project_limit"]


def test_m39_without_proof_optimum_is_not_declared(monkeypatch):
    # Два проекта спорят за деньги и часы: одной коробкой такую задачу не решить.
    projects = {"P": _project("7", "9", ("100", "0", "1"), hours=90),
                "R": _project("9", "8", ("100", "0", "1"), hours=40)}
    task = _task("11", projects, hours=100)
    full = calculate(task, ["S"])
    assert full["certainty"] == "optimal"
    monkeypatch.setattr(portfolio, "SEARCH_LIMIT", 3)
    cut = calculate(task, ["S"])
    assert (cut["status"], cut["certainty"]) == ("search_incomplete", "bounded")
    assert F(cut["worst_effect"]) <= F(full["worst_effect"]) <= F(cut["bound"])
    assert F(cut["bound_gap"]) == F(cut["bound"]) - F(cut["worst_effect"]) > 0
    # Обычный перебор целых проектов предел шагов не задевает.
    monkeypatch.setattr(portfolio, "SEARCH_LIMIT", 0)
    whole = calculate(_task("20", {"P": _project(volume=None), "R": _project(volume=None)}), ["S"])
    assert (whole["status"], whole["certainty"], whole["selected"]) == ("ok", "optimal", ["P", "R"])


def test_guarantee_and_limit_can_disagree_about_volume():
    # Гарантии нужно не меньше 8 единиц, денег хватает на 6.
    goals = {"g": {"base": "0", "minimum": "8", "target": "10", "ceiling": "10"}}
    result = calculate(_task("6", {"P": _project(service={"g": "10"})}, goals), ["S"])
    assert result["status"] == "no_feasible_plan"
    row = result["variants"][-1]
    assert [x["code"] for x in row["violations"]] == ["no_volume"]
    enough = calculate(_task("8", {"P": _project(service={"g": "10"})}, goals), ["S"])
    assert enough["volumes"]["P"]["volume"] == "8"


def test_equal_money_with_different_volumes_needs_weights():
    goals = {g: {"base": "0", "minimum": "0", "target": "10", "ceiling": "10"} for g in "gh"}
    flat = {"P": _project(effect="0", service={"g": "10", "h": "10"})}
    result = calculate(_task("6", flat, goals), ["S"])
    assert (result["status"], result["missing"]) == ("insufficient_data", ["goal_weights"])
    for row in goals.values():
        row["weight"] = "0.5"
    chosen = calculate(_task("6", flat, goals), ["S"])
    assert chosen["volumes"]["P"]["volume"] == "6"  # деньги равны, целей закрыто больше


def test_tie_between_volumes_of_one_set():
    """Без проекта гарантии нет, а любой объём от 3 до 6 даёт те же деньги."""
    goals = {g: {"base": "0", "minimum": "3", "target": "10", "ceiling": "10"} for g in "gh"}
    flat = {"P": _project(effect="0", service={"g": "10", "h": "10"})}
    result = calculate(_task("6", flat, goals), ["S"])
    assert (result["missing"], result["tied"]) == (["goal_weights"], [["P"]])
    # Цели уже достигнуты: сравнивать нечего, поэтому берётся меньшая сумма.
    reached = {"g": {"base": "0", "minimum": "3", "target": "0", "ceiling": "10"}}
    cheap = calculate(_task("6", {"P": _project(effect="0", service={"g": "10"})}, reached), ["S"])
    assert (cheap["status"], cheap["volumes"]["P"]["volume"], cheap["cost"]) == ("ok", "3", "3")


def test_b03_b04_inside_the_choice():
    goals = {"g": {"base": "80", "minimum": "80", "target": "100", "ceiling": "95"}}
    parts = {"A": _project("1", "5", None, queues="1", curves={"g": "4"}),
             "B": _project("1", "5", None, queues="3", curves={"g": "3"})}
    joint = [{"goal": "g", "factor": "4", "projects": ["A", "B"]}]
    result = calculate(_task("6", parts, goals, joint=joint), ["S"])
    level = {"".join(v["projects"]): v["service"]["g"]["forecast"] for v in result["variants"]}
    assert level == {"": "80", "A": "84", "B": "86", "AB": "95"}  # 96 ограничено потолком


# ----- сверка с независимым полным перебором -----

def _random_task(rng):
    goals = {g: {"base": "0", "minimum": str(rng.choice((0, 0, 2))), "target": "10", "ceiling": "12",
                 "weight": str(rng.randint(1, 3))} for g in "gh"}
    projects = {}
    for code in "PRT"[:rng.randint(1, 3)]:
        full = rng.randint(3, 6)
        row = _project(str(rng.randint(1, 9)), "0", rng.choice((
            None, (str(full), str(rng.randint(0, 2)), rng.choice(("1", "2"))))), rng.randint(0, 9),
            {g: str(rng.randint(-2, 8)) for g in "gh"})
        price = int(row["cost"]["S"])
        row["cost"]["Z"] = str(price + rng.randint(0, 2))
        row["income"] = {s: str(price + rng.randint(-3, 9)) for s in "SZ"}
        projects[code] = row
    task = _task(str(rng.randint(2, 16)), projects, goals, rng.randint(3, 18))
    task["scenarios"]["Z"] = {"limit": str(rng.randint(2, 16))}
    task["cash"] = [{"date": JUNE, "share": "0.5", "limit": str(rng.randint(1, 8))}]
    if len(projects) > 1 and rng.random() < 0.3:
        task["incompatible"] = [list(projects)[:2]]
    if rng.random() < 0.4:  # несколько разрешённых графиков, часть из них не сходится
        task["schedules"] = [{"left": {JUNE: str(rng.randint(-2, 8))}} for _ in range(rng.randint(2, 3))]
    return task


def _brute(task):
    """Все объёмы всех проектов подряд, без деления и границ."""
    rows, options = task["projects"], []
    for row in rows.values():
        shares = [F(0)]
        if row["volume"] is None:
            shares.append(F(1))
        else:
            full, low, step = (F(row["volume"][k]) for k in ("max", "min", "step"))
            shares += [(low + i * step) / full for i in range(100) if 0 < low + i * step <= full]
        options.append(shares)
    best = None
    june = [F(row["left"][JUNE]) for row in task.get("schedules", [])] or [F(task["cash"][0]["limit"])]
    if max(june) < 0:
        return "gap"
    for shares in itertools.product(*options):
        run = dict(zip(rows, shares))
        if any(all(run[k] for k in pair) for pair in task["incompatible"]):
            continue
        amounts = tuple(run[k] * max(map(F, rows[k]["cost"].values())) for k in rows)
        cost, level = sum(amounts), {}
        for g, goal in task["goals"].items():
            level[g] = min(F(goal["ceiling"]), sum(run[k] * F(rows[k]["expected"][g]) for k in rows))
        if (cost > min(F(s["limit"]) for s in task["scenarios"].values())
                or cost / 2 > max(june)
                or sum(run[k] * rows[k]["hours"] for k in rows) > task["hours"]["total"]
                or any(level[g] < F(goal["minimum"]) for g, goal in task["goals"].items())):
            continue
        worst = min(sum(run[k] * (F(rows[k]["income"][s]) - F(rows[k]["cost"][s])) for k in rows)
                    for s in "SZ")
        weights = {g: F(goal["weight"]) for g, goal in task["goals"].items()}
        score = sum(w * max(F(0), min(F(1), level[g] / 10)) for g, w in weights.items()) / sum(weights.values())
        key = (-worst, -score, cost, amounts)
        if best is None or key < best[0]:
            best = key, {k: x for k, x in run.items() if x}
    return best


def test_search_agrees_with_brute_force():
    rng, solved, empty = random.Random(11), 0, 0
    for _ in range(300):
        task = _random_task(rng)
        result, expected = calculate(task, ["S", "Z"]), _brute(task)
        if expected in (None, "gap"):
            assert result["status"] == ("cash_gap" if expected else "no_feasible_plan")
            empty += 1
            continue
        key, run = expected
        assert (result["status"], result["certainty"]) == ("ok", "optimal")
        shares = {k: F(1) for k in result["selected"]} | {
            k: F(v["share_pct"]) / 100 for k, v in result.get("volumes", {}).items()}
        assert result["selected"] == sorted(run) and all(abs(shares[k] - run[k]) < F(1, 10 ** 9) for k in run)
        assert abs(F(result["worst_effect"]) + key[0]) < F(1, 10 ** 9)
        solved += 1
    assert solved > 150 and empty > 20


def test_volume_uses_the_most_generous_schedule():
    task = _task("60", {"P": _project("100", "100", ("100", "0", "1"))},
                 cash=[{"date": JUNE, "share": "0.5", "limit": "2"}],
                 schedules=[{"left": {JUNE: "2"}}, {"left": {JUNE: "23.5"}}])
    result = calculate(task, ["S"])
    assert (result["volumes"]["P"]["volume"], result["certainty"]) == ("47", "optimal")


def test_relaxed_bound_is_never_too_low():
    rng = random.Random(3)
    for _ in range(200):
        n = rng.randint(1, 3)
        gains, weights, spans = ([F(rng.randint(lo, 6)) for _ in range(n)] for lo in (-3, 0, 0))
        slack = F(rng.randint(0, 9))
        exact = max(sum(g * x for g, x in zip(gains, point)) for point in itertools.product(
            *(range(int(s) + 1) for s in spans)) if sum(w * x for w, x in zip(weights, point)) <= slack)
        assert most(gains, weights, spans, slack) >= exact


def test_large_search_is_quick_and_deterministic():
    rng = random.Random(5)
    projects = {k: _project(str(rng.randint(20, 40)), str(rng.randint(10, 30)), ("100", "0", "1"),
                            rng.randint(20, 60)) for k in "PRTU"}
    task = _task("47", projects, hours=71)
    first = calculate(task, ["S"])
    assert first["selected"] and first == calculate(task, ["S"])


def test_search_stops_at_the_budget():
    steps = Budget(5)
    key, point, bound = best_point([(0, 1000)], lambda p: (abs(p[0] - 333),),
                                   lambda a, b: (0,), steps)
    assert bound == (0,) and key == (abs(point[0] - 333),) and steps.left == -1


# ----- согласование -----

def _repair(kind="options", **schedule):
    return {"title": "Ремонт", "agency": "HEALTH", "basis": "Договор № 3", "source": "GENERAL",
            "quantity": "0", "tariff": "0", "fixed": "20",
            "schedule": {"kind": kind, "values": {JUNE: "20"}, **schedule}}


def _m40(schedule, june="40"):
    """Касса на июнь 40, из них 20 просит ремонт. Проект А требует 33,6 и даёт +10."""
    return _decided(changes=[
        _change("obligation:RP-3", "new", schedule), _change(f"cash:{JUNE}", "limit", june),
        _change("scenario:S3", "limit", "150")])


def _amounts(run, code="RP-3"):
    return next(list(x["amounts"].values()) for x in run["details"]["payments"]["lines"] if x["code"] == code)


def test_m40_schedule_and_project_are_chosen_together():
    run = _m40(_repair(options=[{DECEMBER: "20"}])).runs[-1]
    assert [row["left"][JUNE] for row in run["snapshot"]["schedules"]] == ["20", "40"]
    assert (run["chosen"], run["effect"]) == (["A"], "10.00")
    assert _amounts(run) == ["0", "0", "20"]
    # Только заявленный график: в июне остаётся 20, проекта нет.
    assert _m40(_repair("amounts")).runs[-1]["chosen"] == []


def test_request_is_kept_when_it_does_not_hurt():
    run = _m40(_repair(options=[{DECEMBER: "20"}, {JUNE: "10", DECEMBER: "10"}]), june="75").runs[-1]
    assert _amounts(run) == ["0", "20", "0"] and run["details"]["payments"]["moved"] == "20"
    # Из двух подходящих выбран ближайший к заявке: 10 + 10, а не 0 + 20.
    run = _m40(_repair(options=[{DECEMBER: "20"}, {JUNE: "10", DECEMBER: "10"}]), june="45").runs[-1]
    assert (run["chosen"], _amounts(run)) == (["A"], ["0", "10", "10"])


def test_gap_remains_only_if_no_schedule_fits():
    one = _m40(_repair(options=[{DECEMBER: "20"}]), june="10").runs[-1]
    assert one["result"] != "cash_gap"  # декабрьский график спасает июнь
    none = _m40(_repair(options=[{JUNE: "15", DECEMBER: "5"}]), june="10").runs[-1]
    assert (none["result"], none["gap"]["amount"], none["gap"]["date"], none["gap"]["codes"]) == (
        "cash_gap", "5", JUNE, ["RP-3"])


@pytest.mark.parametrize("row, text", [
    (_repair(options=[]), "от одного до четырёх"), (_repair(options=[{DECEMBER: "20"}] * 5), "четырёх"),
    (_repair(options=[{DECEMBER: "19"}]), "График 2"), (_repair(options=[{"2027-05-01": "20"}]), "четырёх"),
    (_repair(), "График: доли"), (_repair("amounts", options=[{DECEMBER: "20"}]), "График: доли"),
    ({**_repair(options=[{DECEMBER: "20"}]), "source": "CONTRACTS"}, "только для общей кассы")])
def test_wrong_schedule_options(row, text):
    with pytest.raises(ChangeError, match=text):
        apply_changes(plan_inputs(), [_change("obligation:RP-3", "new", row)])


def test_too_many_schedule_combinations():
    row = _repair(options=[{DECEMBER: "20"}, {JUNE: "1", DECEMBER: "19"}, {JUNE: "2", DECEMBER: "18"}])
    changes = [_change(f"obligation:RP-{i}", "new", row) for i in range(1, 5)]
    assert apply_changes(plan_inputs(), changes[:3])
    with pytest.raises(ChangeError, match="больше 64"):
        apply_changes(plan_inputs(), changes)


def test_divisible_project_in_the_plan():
    """А частями: к Б добавляется столько А, сколько позволяют деньги и часы."""
    whole = _decided().runs[-1]
    assert whole["volumes"] is None and whole["certainty"] == "optimal"
    run = _decided(changes=[_change("project:A", "volume", {"min_pct": "20", "step_pct": "5"})]).runs[-1]
    assert run["result"] == "ok" and run["certainty"] == "optimal"
    ab = next(v for v in run["details"]["variants"] if v["projects"] == ["A", "B"])
    # 109 − 56,7 = 52,3 млн это 77,8 % проекта А, ближайший шаг снизу — 75 %.
    assert ab["feasible"] and ab["volumes"]["A"]["share_pct"] == "75"
    assert (ab["cost"], ab["required_hours"]) == ("107.1", 120)


@pytest.mark.parametrize("value", [
    {}, {"min_pct": "20"}, {"min_pct": "20", "step_pct": "0"}, {"min_pct": "101", "step_pct": "1"},
    {"min_pct": "0", "step_pct": "0.01"}, {"min_pct": 20, "step_pct": "5"}, "20"])
def test_wrong_volumes_are_rejected(value):
    with pytest.raises(ChangeError):
        apply_changes(plan_inputs(), [_change("project:A", "volume", value)])
