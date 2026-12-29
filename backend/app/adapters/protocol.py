"""Протокол решения: разделы с таблицами и запись в CSV.

Протокол обезличен: вместо имён сотрудников стоят должности. Права здесь не проверяются —
на вход приходит только то, что пользователю уже разрешено видеть."""
import csv
import hashlib
import io
import json
import re
from fractions import Fraction

from ..model.portfolio import text

NUMBER = re.compile(r"-?\d+(\.\d+)?")
NEEDS = {"admission": "Медицинский допуск", "readiness": "Готовность", "source": "Источник денег",
         "joint_choice": "Совместный выбор", "supply": "Срок поставки", "cofinancing": "Доля региона",
         "fund": "Капитал фонда", "reserve": "Чрезвычайный резерв", "reserve_approval": "Утверждение резерва",
         "cash": "Деньги к сроку", "rate": "Ключевая ставка"}
DECISIONS = {"allowed": "разрешено", "denied": "отказано", "unknown": "нет ответа", "known": "подтверждено",
             "history": "по истории потерь", "no_history": "истории потерь нет", "needs_approval": "нужно решение"}
LIMITS = {"admission_unknown": "Нет допуска ведомства", "admission_denied": "Ведомство не допустило",
          "source": "Источник не разрешает цель", "source_unknown": "Нет сведений об источнике",
          "committed": "Проект уже оплачивается, убрать нельзя", "estimate_unknown": "Нет сметы или эффекта",
          "incompatible": "Нельзя выбрать вместе", "pair_unknown": "Пересечение групп не проверено",
          "no_volume": "Нет подходящего объёма", "search_incomplete": "Поиск остановлен",
          "service_min": "Гарантированный минимум", "project_limit": "Годовой лимит", "cash_limit": "Касса к сроку",
          "capacity": "Рабочие часы"}
GAPS = {"alpha_budget": "обязательства больше предела выплат", "alpha_cash": "не хватает денег к сроку",
        "alpha_debt": "превышен предел долга", "alpha_resource": "не хватает рабочих часов"}
BUDGET = {"income": "Доходы", "fund": "Перевод из фонда", "opening": "Свободный остаток", "borrowing": "Новые займы",
          "contribution": "Взнос в фонд и удержание", "cap": "Предел выплат", "obligations": "Обязательные выплаты",
          "idle": "Целевые деньги без договоров", "reserve": "Чрезвычайный резерв", "extra": "Помощь сверх резерва",
          "subsidies": "Субсидии регионам", "manual": "Ручная поправка лимита", "limit": "Лимит на проекты"}
CUTS = {"article": "Статья", "owner": "Ведомство", "program": "Программа", "territory": "Территория",
        "period": "Срок"}
POSTS = {"control": "Финансовый контролёр", "government": "Уполномоченный Правительства",
         "parliament": "Уполномоченный Парламента", "signature": "Руководитель Минфина",
         "financing": "Сотрудник Казначейства"}
STATES = {"open": "ждём причину", "overdue": "срок ответа прошёл", "answered": "причина названа",
          "replanned": "план скорректирован", "corrected": "факт исправлен"}
SUBJECTS = {"RATE": "ключевая ставка", "FUND": "инвестиционный фонд", "RESERVE": "чрезвычайный резерв"}
CASH = "CASH-"
UNITS = {"mln": "млн", "hours": "ч", "permission": ""}


def day(value):
    """ГГГГ-ММ-ДД или дата -> ДД.ММ.ГГГГ."""
    return ".".join(reversed(str(value)[:10].split("-"))) if value else None


def moment(value):
    return value and value.strftime("%d.%m.%Y %H:%M UTC")


def fingerprint(value):
    """Контрольная сумма: по ней протокол сверяют с сохранённым расчётом."""
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
                          .encode()).hexdigest()


def subject(code):
    return day(code[len(CASH):]) if code.startswith(CASH) else SUBJECTS.get(code, code)


def choice(projects, volumes=None):
    return " + ".join(f"{k} {volumes[k]['share_pct'].replace('.', ',')} %" if (volumes or {}).get(k, {}).get(
        "share_pct", "100") != "100" else k for k in projects) or "без проектов"


def _section(code, title, columns, rows, note=None):
    return {"code": code, "title": title, "note": note, "columns": columns,
            "rows": [[None if x is None else str(x) for x in row] for row in rows]}


def certainty(run, variants=None):
    """Что именно установлено. Недоказанное так и называется (ТЗ, раздел β6)."""
    if run["preliminary"]:
        return "Не хватает сведений. Расчёт предварительный, утверждать его нельзя."
    if run["gap"]:
        return f"Отбор остановлен: {GAPS.get(run['gap']['rule'], run['gap']['rule'])}."
    if run["result"] == "no_feasible_plan":
        return "Доказано, что допустимого набора нет."
    if run.get("certainty") == "optimal":
        return "Оптимум доказан" + (f": проверены все наборы, их {variants}." if variants else ".")
    if run.get("certainty") == "bounded":
        return "План допустим, но лучший не доказан: поиск остановлен до конца."
    return "Поиск остановлен, результат не доказан."


def summary(run, *, plan, revision, run_id, created_at, status, issued, repeated=None):
    variants = run["details"].get("variants")
    rows = [
        ("План", f"№ {plan['id']}, {plan['year']} год"), ("Версия плана", revision),
        ("Расчёт", f"№ {run_id}, {moment(created_at)}"), ("Состояние", status),
        ("Выбран набор", choice(run["chosen"], run.get("volumes")) if not run["gap"] and run.get("effect") is not None
         else "нет"),
        ("Худший эффект, млн", run["effect"]), ("Худший сценарий", run.get("worst_scenario")),
        ("Нужно на проекты, млн", run.get("reserve")), ("Нужно рабочих часов", run.get("hours")),
        ("Что установлено", certainty(run, variants and len(variants)))]
    if run.get("certainty") == "bounded":
        rows += [("Больше этого эффекта получить нельзя, млн", run["bound"]),
                 ("Разрыв до границы, млн", run["details"].get("bound_gap"))]
    if run["waiting_for"]:
        rows.append(("Не подтверждено", ", ".join(
            f"{NEEDS.get(n['kind'], n['kind'])}: {subject(n['subject'])}" for n in run["waiting_for"])))
    versions = run["versions"]
    source = run["snapshot"].get("provenance")
    if source:
        rows += [("Профиль", source["profile"]), ("Сценарии", ", ".join(source["scenarios"])),
                 ("Версия алгоритма", source["algorithm"]), ("Версия данных", source["data"])]
        if source["weights"] is not None:
            rows.append(("Версия весов целей", source["weights"]))
        if source["income_import"] is not None:
            rows.append(("Партия доходов", source["income_import"]))
    rows += [("Версия базы знаний", versions["knowledge"]), ("Версия правил", versions["rules"]),
             ("Версия прав обмена", versions["policy"]), ("Версия сведений", versions["facts"]),
             ("Контрольная сумма входа", fingerprint(run["snapshot"])),
             ("Контрольная сумма результата", fingerprint(run["details"]))]
    if repeated is not None:
        rows.append(("Повторный расчёт по тому же входу", "совпал" if repeated else "НЕ СОВПАЛ"))
    return _section("summary", "Решение", ["Поле", "Значение"], [*rows, ("Кому выдан", issued)])


def goals(rows):
    return _section("goals", "Показатели", ["Показатель", "Единица", "Минимум", "Гарантия", "Прогноз", "Цель",
                                            "Доля цели, %"],
                    [[r["title"], r["unit"], r["minimum"], r["guaranteed"], r["forecast"], r["target"],
                      r.get("target_pct")] for r in rows])


def evidence(run, rules, norms):
    """Основания: предмет, решение ведомства, правило и действовавшая тогда редакция нормы."""
    rows = []
    for item in run["evidence"]:
        rule = rules.get(item["decided_by"], {})
        norm = norms.get(rule.get("basis_code"))
        decision = DECISIONS.get(item["decision"], item["decision"])
        if item["kind"] == "cash":
            decision = {"allowed": "хватает", "denied": "не хватает"}.get(item["decision"], decision)
        rows.append([subject(item["subject"]), NEEDS.get(item["kind"], item["kind"]), decision, item["decided_by"],
                     rule.get("version"), norm and norm["title"], norm and norm["clause"], norm and norm["version"]])
    return _section("evidence", "Основания", ["Предмет", "Вопрос", "Решение", "Правило", "Версия правила", "Норма",
                                              "Пункт", "Редакция нормы"], rows)


def sets(run):
    rows = sorted(run["details"]["variants"], key=lambda v: (not v["feasible"], -float(v["worst_effect"])))
    return _section("sets", "Все наборы", ["Набор", "Цена, млн", "Часы", "Худший эффект, млн", "Сценарий", "Итог"], [
        [choice(v["projects"], v.get("volumes")), v["cost"], v["required_hours"], v["worst_effect"],
         v["worst_scenario"], "отклонён" if not v["feasible"] else
         "выбран" if v["projects"] == run["chosen"] else "допустим"] for v in rows])


def refusals(run, indicators):
    """Каждая причина отдельной строкой: разрывы разных сроков не складываются.

    Показатель назван по паспорту и переведён в натуральные единицы."""
    rows = []
    for v in run["details"]["variants"]:
        for x in v["violations"]:
            goal = indicators.get(x.get("goal"), {})
            about = x.get("project") or " + ".join(x.get("projects") or []) or goal.get("title") or x.get("goal")
            rows.append([choice(v["projects"]), LIMITS.get(x["code"], x["code"]), about,
                         *(x.get(k) and text(Fraction(x[k]) * goal.get("scale", 1))
                           for k in ("required", "available", "gap")),
                         goal.get("unit") or UNITS.get(x["unit"], x["unit"]), day(x.get("date"))])
    return _section("refusals", "Почему наборы отклонены", ["Набор", "Ограничение", "Предмет", "Нужно", "Есть",
                                                            "Не хватает", "Единица", "Срок"], rows)


def budget(run):
    rows = run["snapshot"]["budget"]
    return _section("budget", "Откуда лимит на проекты", ["Млн", *rows],
                    [[title, *(row.get(key) for row in rows.values())] for key, title in BUDGET.items()])


def approval(steps, decisions):
    """Все ступени по порядку. Непройденная ступень так и показана."""
    done = {row["step"]: row for row in decisions}
    rows = []
    for step in steps:
        row = done.get(step.code)
        rows.append([step.title[0].upper() + step.title[1:], POSTS[step.code], "решения нет" if row is None else
                     "принято" if row["verdict"] == "approved" else "возвращён",
                     row and moment(row["created_at"]), row and row["reason"]])
    return _section("approval", "Утверждение", ["Ступень", "Должность", "Решение", "Когда", "Причина"], rows)


def checks(rows):
    return _section("checks", "Сверка финконтроля", ["Проверка", "Итог", "Замечание"],
                    [[r["title"], "сошлось" if r["ok"] else "НЕ СОШЛОСЬ", r["note"] or None] for r in rows])


def allocation(content, agencies, note):
    codes, rows = content["scenarios"], []
    for cut, title in CUTS.items():
        for part in content["cuts"][cut]:
            name = (agencies.get(part["code"], part["code"]) if cut == "owner" else
                    ("без даты" if part["code"] == "NONE" else day(part["code"])) if cut == "period" else part["title"])
            rows.append([title, name, *(part["amounts"][c] for c in codes)])
    rows += [["Итог", title, *(content[key][c] for c in codes)] for title, key in (
        ("Сумма росписи", "totals"), ("Предел выплат", "cap"), ("Расхождение", "difference"))]
    return _section("allocation", "Роспись", ["Разрез", "Строка, млн", *codes], rows,
                    f"{note} Каждый разрез делит одну и ту же сумму, итоги разрезов не складывают.")


def facts(indicators):
    return _section("facts", "Факты", ["Показатель", "Единица", "Период", "Прогноз на год", "Факт", "Документ",
                                       "Запись"],
                    [[r["title"], r["unit"], f["period"], r["forecast"], f["value"], f["evidence"],
                      "действует" if f["effective"] else "исправлена"] for r in indicators for f in r["facts"]])


def deviations(rows, agencies):
    return _section("deviations", "Отклонения", ["Ведомство", "Отклонение", "Правило", "Состояние", "Причина", "Мера",
                                                 "Срок меры"],
                    [[agencies.get(r["agency"], r["agency"]), r["explanation"], r["rule_code"], STATES[r["status"]],
                      r["reason"], r["measure"], day(r["measure_due"])] for r in rows])


def payments(data):
    return _section("payments", "Платежи", ["Код", "Строка росписи", "Срок", "По росписи, млн", "Оплачено, млн"],
                    [[r["code"], r["title"], day(due), amount, r["paid"].get(due, "0")]
                     for r in data["rows"] for due, amount in r["planned"].items()
                     if amount != "0" or due in r["paid"]])


def aid(data):
    titles = {row["code"]: row["title"] for row in data["sources"]}
    return _section("aid", "Помощь при чрезвычайных ситуациях", [
        "Событие", "Источник", "Срок", "Требование, млн", "Принято, млн", "Разрешено, млн", "Выплачено, млн",
        "Не покрыто, млн"], [[c["event"], titles.get(c["source"], c["source"]), day(c["due"]), c["amount"], c["accepted"],
                              c["authority"], c["paid"], c["uncovered"]] for c in data["claims"]])


def versions(rows, agencies):
    return _section("versions", "Версии плана", ["Версия", "Создана", "Кто изменил", "Причина корректировки",
                                                 "Набор", "Худший эффект, млн"],
                    [[r["revision"], moment(r["created_at"]), agencies.get(r["agency"], r["agency"]), r["reason"],
                      r["run"] and choice(r["run"]["chosen"], r["run"].get("volumes")),
                      r["run"] and r["run"]["effect"]] for r in rows])


def to_csv(protocol):
    """Для русского Excel: точка с запятой, запятая в дробях, BOM."""
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    writer.writerow([protocol["title"]])
    writer.writerow([protocol["note"]])
    for section in protocol["sections"]:
        writer.writerows([[], [section["title"]]])
        if section["note"]:
            writer.writerow([_cell(section["note"])])
        writer.writerow(section["columns"])
        writer.writerows([_cell(x) for x in row] for row in section["rows"])
    return "\ufeff" + out.getvalue()


def _cell(value):
    if value is None:
        return ""
    if NUMBER.fullmatch(value):
        return value.replace(".", ",")
    # Текст, введённый человеком, не должен стать формулой в таблице.
    return "'" + value if value[:1] in ("=", "+", "-", "@", "\t", "\r") else value
