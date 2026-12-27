"""β6. Независимая сверка плана перед утверждением.

Формулы записаны заново и не берут функции отбора: ошибка в нём здесь не повторится.
Оптимальность проверяет повторный расчёт, а этот модуль — допустимость, эффект и роспись.
"""
from fractions import Fraction as F

TOLERANCE = F(1, 10 ** 9)  # дроби записаны с десятью знаками


def _close(left, right):
    return abs(F(left) - F(right)) <= TOLERANCE


def verify(snapshot, result, allocation):
    """[{"code", "title", "ok", "note"}] — что проверено и что не сошлось."""
    checks = []

    def add(code, title, ok, note=""):
        checks.append({"code": code, "title": title, "ok": bool(ok), "note": "" if ok else note})

    add("result", "Есть окончательный результат", result.get("status") == "ok",
        "Расчёт не закончен или победителя нет.")
    add("optimal", "Лучший план доказан", result.get("certainty") == "optimal",
        "Поиск остановлен до доказательства, а допуск не утверждён.")
    if result.get("status") != "ok" or allocation is None:
        add("allocation", "Роспись составлена", False, "Повторите расчёт: росписи у него нет.")
        return checks

    codes, chosen, rows = list(result["limits"]), result["selected"], allocation["rows"]
    projects = {k: snapshot["projects"][k] for k in chosen}
    share = {k: F((result.get("volumes") or {}).get(k, {}).get("share_pct", 100)) / 100 for k in chosen}
    cost = sum((share[k] * max(F(p["cost"][c]) for c in codes) for k, p in projects.items()), F(0))
    add("cost", "Сумма проектов", _close(cost, result["cost"]), "Сумма проектов не совпала с расчётом.")
    add("permissions", "Допуски, источники и совместимость",
        all(p["admission"] == "allowed" and p["source_allowed"] is True for p in projects.values())
        and not any(set(pair) <= set(chosen) for pair in snapshot["incompatible"] + snapshot["unclear_pairs"])
        and not result["pending"], "Выбран проект без допуска или остались вопросы без ответа.")

    index, discount = F(snapshot["price_index"]), F(snapshot["discount_rate"])
    effects = {c: sum((share[k] * (F(p["income"][c]) + F(p["savings"]) - F(p["cost"][c]) / index)
                       for k, p in projects.items()), F(0)) / (1 + discount) for c in codes}
    add("effect", "Худший эффект по сценариям", _close(min(effects.values()), result["worst_effect"]),
        "Эффект не совпал с расчётом.")
    add("limit", "Годовой предел в каждом сценарии",
        all(cost <= F(snapshot["scenarios"][c]["limit"]) for c in codes), "Проекты дороже предела.")
    hours = snapshot["hours"]
    free = hours["total"] - hours["committed"] - hours["emergency_used"] - hours["emergency_reserved"]
    add("hours", "Рабочие часы", sum((share[k] * p["hours"] for k, p in projects.items()), F(0)) <= free,
        "Часов не хватает.")
    levels = {g: F(goal["base"]) + sum((share[k] * F(p["guaranteed"].get(g, 0)) for k, p in projects.items()), F(0))
              for g, goal in snapshot["goals"].items()}
    add("guarantees", "Гарантии услуг", all(levels[g] >= F(goal["minimum"]) for g, goal in snapshot["goals"].items()),
        "Гарантированный уровень ниже минимума.")
    add("debt", "Пределы долга", all(F(x["need"]) <= F(x["limit"]) for x in snapshot["debt"]["checks"]),
        "Превышен предел долга.")

    # Платежи и проекты вместе не должны обгонять поступления ни к одному сроку.
    days = sorted({day for row in allocation["rows"] for day in row["periods"] if day[0] == "2"})
    calendar = {row["date"]: row for row in snapshot["calendar"] if row["source"] == "GENERAL"}
    late = []
    for day in days:
        for c in codes:
            paid = sum((F(x[c]) for row in allocation["rows"] for d, x in row["periods"].items()
                        if d <= day and d[0] == "2"), F(0))
            held = F(calendar[day]["reserve"]) + F(calendar[day]["extra"])
            income = F(snapshot["budget"][c]["cap"]) if day == days[-1] else F(calendar[day]["total"])
            if paid + held > income:
                late.append(day)
    add("cash", "Касса к каждому сроку", not late, f"Не хватает денег к {', '.join(sorted(set(late)))}.")

    # Что уже оплачено по прежней росписи, новая обязана вместить к тем же срокам.
    lost = []
    for code, paid in (snapshot.get("executed") or {}).items():
        row = next((r for r in rows if r["code"] == code), {"periods": {}})
        for day in paid:
            done = sum((F(x) for d, x in paid.items() if d <= day), F(0))
            fits = min((sum((F(x[c]) for d, x in row["periods"].items() if d <= day and d[0] == "2"), F(0))
                        for c in codes))
            if done > fits and code not in lost:
                lost.append(code)
    add("executed", "Оплаченное сохранено", not lost, f"Новая роспись не вмещает уже оплаченное: {', '.join(lost)}.")

    manual = [c for c in codes if F(snapshot["budget"][c]["manual"])]
    moved = [day for day, row in calendar.items() if F(row["manual"])]
    add("sources", "Лимиты следуют из баланса", not manual and not moved,
        "Лимит или касса исправлены вручную. Утвердить можно только план, который следует из источников.")
    add("owners", "У каждой суммы один владелец и одна статья",
        all(row["owner"] and row["article"] for row in rows) and len({r["code"] for r in rows}) == len(rows),
        "Есть строка без владельца, без статьи или с повторным кодом.")
    spent = sum((F(row["amounts"][codes[0]]) for row in rows if row["code"] in chosen), F(0))
    totals = {c: sum((F(x[c]) for row in rows for x in row["periods"].values()), F(0)) for c in codes}
    add("balance", "Роспись равна пределу выплат",
        _close(spent, cost) and all(_close(totals[c], snapshot["budget"][c]["cap"]) for c in codes),
        "Сумма росписи не равна пределу выплат.")
    add("cuts", "Каждый разрез делит одну и ту же сумму",
        all(_close(sum((F(part["amounts"][c]) for part in cut), F(0)), totals[c])
            for cut in allocation["cuts"].values() for c in codes), "Разрезы росписи не сходятся.")
    return checks
