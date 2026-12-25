"""Преобразование результата расчётного модуля в RunResult для фронтенда."""
from datetime import date
from decimal import Decimal

from ..utils import fmt_decimal, money_str, parse_decimal
from .plan_adapter import _sum_obligations, cash_series

ZERO = Decimal("0")


def _dec(value):
    return parse_decimal(value)


def _money(value):
    return fmt_decimal(value)


def _plural(number, one, few, many):
    n = abs(int(number))
    if n % 10 == 1 and n % 100 != 11:
        return one
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return few
    return many


def _format_count(value, unit):
    try:
        number = _dec(value)
    except Exception:
        return f"{value} {unit}"
    text = fmt_decimal(number)
    if unit == "пациентов":
        return f"{text} {_plural(number, 'пациент', 'пациента', 'пациентов')}"
    if unit == "ч":
        return f"{text} {_plural(number, 'час', 'часа', 'часов')}"
    return f"{text} {unit}"


def _variant_label(codes):
    if not codes:
        return "Без проектов"
    if len(codes) == 1:
        return f"Только {codes[0]}"
    if len(codes) == 2:
        return f"{codes[0]} и {codes[1]}"
    return ", ".join(codes)


def _scenario_by_code(plan):
    return {s["code"]: s for s in plan["scenarios"]}


def _income_lines(scenario):
    lines = []
    for item in scenario.get("incomes", []):
        if item.get("kind") == "profit_tax":
            amount = (_dec(item.get("base", "0")) * _dec(item.get("ratePct", "0"))
                      * _dec(item.get("collectionPct", "0")) / Decimal(10000))
        else:
            amount = _dec(item.get("amount", "0"))
        line = {
            "id": item.get("id"),
            "name": item.get("name", "Доход"),
            "amount": _money(amount),
        }
        if item.get("note"):
            line["note"] = item["note"]
        lines.append(line)
    return lines


def _scenario_result(plan, scenario, row):
    current_obligations = _sum_obligations(plan, ("current",))
    debt_repayment = _sum_obligations(plan, ("debt",))
    payment_cap_lines = [
        {"label": "Доходы", "amount": row.get("income", "0")},
        {"label": "Перевод из фонда", "amount": money_str(scenario.get("fundTransfer", "0"))},
        {"label": "Свободный остаток", "amount": money_str(scenario.get("carryover", "0"))},
        {"label": "Новые займы", "amount": money_str(scenario.get("newLoans", "0"))},
        {"label": "Взнос в фонд", "amount": _money(-_dec(scenario.get("fundContribution", "0")))},
        {"label": "Удержание", "amount": _money(-_dec(scenario.get("withholding", "0")))},
    ]
    obligation_lines = [
        {"label": "Текущие выплаты по реестру", "amount": current_obligations},
        {"label": "Погашение долга", "amount": debt_repayment},
        {"label": "Проценты по займу", "amount": row.get("interest", "0")},
    ]
    return {
        "scenario": scenario["code"],
        "ratePct": row.get("rate_pct", scenario.get("ratePct")),
        "marginPp": money_str(scenario.get("marginPp", "0")),
        "reviewDate": scenario.get("reviewDate"),
        "income": row.get("income", "0"),
        "paymentCap": row.get("payment_cap", "0"),
        "interest": row.get("interest", "0"),
        "currentObligations": current_obligations,
        "debtRepayment": debt_repayment,
        "obligations": row.get("obligations", "0"),
        "reserve": row.get("reserve", "0"),
        "extraAid": row.get("aid", "0"),
        "limit": row.get("limit", "0"),
        "incomeLines": _income_lines(scenario),
        "paymentCapLines": payment_cap_lines,
        "obligationLines": obligation_lines,
    }


def _variant_effects(plan, codes, project_codes):
    by_code = {p["code"]: p for p in plan.get("projects", [])}
    result = {}
    for scenario_code in codes:
        benefit = ZERO
        cost = ZERO
        for project_code in project_codes:
            forecast = by_code.get(project_code, {}).get("forecasts", {}).get(scenario_code)
            if forecast:
                benefit += _dec(forecast.get("grossBenefit", "0"))
                cost += _dec(forecast.get("cost", "0"))
        result[scenario_code] = _money(benefit - cost)
    return result


def _worst(effects, codes):
    if not codes:
        return None, None
    worst_value = None
    worst_scenario = None
    for scenario_code in codes:
        value = _dec(effects.get(scenario_code, "0"))
        if worst_value is None or value < worst_value:
            worst_value = value
            worst_scenario = scenario_code
    return _money(worst_value), worst_scenario


def _violation(plan, variant_projects, violation):
    code = violation.get("code")
    service_unit = plan.get("service", {}).get("unit") or "единиц"
    resource_unit = plan.get("resource", {}).get("unit") or "ч"
    project_codes = list(variant_projects)
    if code == "service_min":
        required = fmt_decimal(violation.get("required"))
        actual = fmt_decimal(violation.get("actual"))
        return {
            "code": "service_min",
            "ruleId": "beta_service_min",
            "requirement": required,
            "available": actual,
            "unit": service_unit,
            "message": f"Услугу получат {_format_count(actual, service_unit)} при минимуме {required}.",
            "projectCodes": project_codes,
        }
    if code == "project_limit":
        required = fmt_decimal(violation.get("required"))
        available = fmt_decimal(violation.get("available"))
        return {
            "code": "project_limit",
            "ruleId": "beta_project_limit",
            "requirement": required,
            "available": available,
            "unit": "млн",
            "message": f"Стоимость {required} млн при общем лимите {available} млн.",
            "projectCodes": project_codes,
        }
    if code == "capacity":
        required = fmt_decimal(violation.get("required"))
        available = fmt_decimal(violation.get("available"))
        return {
            "code": "capacity",
            "ruleId": "alpha_capacity",
            "requirement": required,
            "available": available,
            "unit": resource_unit,
            "message": f"Нужно {_format_count(required, resource_unit)} при доступных {_format_count(available, resource_unit)}.",
            "projectCodes": project_codes,
        }
    project = violation.get("project")
    message = (f"Проект {project} не может использовать разрешённый источник средств."
               if project else "Нарушено условие источника финансирования.")
    return {
        "code": "source",
        "ruleId": "beta_source",
        "requirement": "1",
        "available": "0",
        "unit": "permission",
        "message": message,
        "projectCodes": project_codes,
    }


def _variant(plan, codes, variant):
    project_codes = list(variant.get("projects", []))
    effects = _variant_effects(plan, codes, project_codes)
    worst_effect, worst_scenario = _worst(effects, codes)
    by_code = {p["code"]: p for p in plan.get("projects", [])}
    increment = ZERO
    for project_code in project_codes:
        project = by_code.get(project_code)
        if project:
            increment += _dec(project.get("serviceIncrement", "0"))
    violations = [_violation(plan, project_codes, v) for v in variant.get("violations", [])]
    return {
        "key": "none" if not project_codes else "+".join(project_codes),
        "projects": project_codes,
        "label": _variant_label(project_codes),
        "feasible": bool(variant.get("feasible")),
        "cost": fmt_decimal(variant.get("cost", "0")),
        "hours": fmt_decimal(variant.get("required_hours", variant.get("hours", 0))),
        "patients": variant.get("patients", 0),
        "effects": effects,
        "worstEffect": worst_effect,
        "worstScenario": worst_scenario,
        "violations": violations,
        "serviceIncrement": fmt_decimal(increment) if increment != increment.to_integral_value()
        else int(increment),
    }


def _distribution(plan, codes, selected):
    rows = []
    by_code = {p["code"]: p for p in plan.get("projects", [])}
    for project_code in selected:
        project = by_code.get(project_code)
        if not project:
            continue
        costs = []
        for scenario_code in codes:
            forecast = project.get("forecasts", {}).get(scenario_code)
            if forecast:
                costs.append(_dec(forecast.get("cost", "0")))
        cost = max(costs) if costs else ZERO
        schedule = project.get("schedule") or []
        if not schedule:
            schedule = [{"date": plan.get("service", {}).get("date"), "sharePct": "100"}]
        for cell in schedule:
            share = _dec(cell.get("sharePct", "0"))
            if share <= 0:
                continue
            rows.append({
                "projectCode": project["code"],
                "projectName": project.get("name", ""),
                "agency": project.get("agency", ""),
                "budgetArticle": project.get("budgetArticle", ""),
                "territory": project.get("territory", ""),
                "date": cell.get("date"),
                "amount": _money(cost * share / Decimal(100)),
            })
    return rows


def _budget_gap(plan, codes, alpha):
    worst = min(codes, key=lambda code: _dec(alpha[code]["limit"]))
    row = alpha[worst]
    required = (_dec(row["obligations"]) + _dec(row["reserve"]) + _dec(row["extraAid"]))
    available = _dec(row["paymentCap"])
    gap = required - available
    message = (f"В сценарии {worst} обязательства, резерв и помощь требуют "
               f"{_money(required)} млн при пределе выплат {_money(available)} млн. "
               f"Не хватает {_money(gap)} млн.")
    return {
        "kind": "budget",
        "scenario": worst,
        "required": _money(required),
        "available": _money(available),
        "gap": _money(gap),
        "ruleId": "alpha_budget_gap",
        "message": message,
    }


def _resource_gap(plan):
    resource = plan.get("resource", {})
    required = _dec(resource.get("committed", "0")) + _dec(resource.get("emergencyReserved", "0"))
    available = _dec(resource.get("total", "0"))
    gap = required - available
    unit = resource.get("unit") or "ч"
    message = (f"Требуется {_format_count(required, unit)} мощности, доступно "
               f"{_format_count(available, unit)}. Не хватает {_format_count(gap, unit)}.")
    return {
        "kind": "resource",
        "required": _money(required),
        "available": _money(available),
        "gap": _money(gap),
        "ruleId": "alpha_resource_gap",
        "message": message,
    }


def _cash_result(plan, model_result):
    dates, fixed, interest, requested, _ = cash_series(plan)
    available = [money_str(x) for x in plan["cash"]["cumulativeAvailable"]]
    fixed_s = [fmt_decimal(x) for x in fixed]
    interest_s = [fmt_decimal(x) for x in interest]
    requested_s = [fmt_decimal(x) for x in requested]
    status = model_result.get("status", "ok")

    if status == "cash_gap":
        approved = ["0" for _ in dates]
        totals = [fixed[i] + interest[i] for i in range(len(dates))]
    else:
        approved = [fmt_decimal(x) for x in model_result.get("flexible_approved", [])]
        if len(approved) < len(dates):
            approved += ["0"] * (len(dates) - len(approved))
        totals = [fixed[i] + interest[i] + _dec(approved[i]) for i in range(len(dates))]

    total_by_date = [fmt_decimal(x) for x in totals]
    cumulative_payments = []
    running = ZERO
    for value in totals:
        running += value
        cumulative_payments.append(fmt_decimal(running))

    gap_info = None
    if status == "cash_gap":
        gap_date = model_result.get("date")
        try:
            display_date = date.fromisoformat(gap_date).strftime("%d.%m.%Y")
        except (TypeError, ValueError):
            display_date = str(gap_date)
        required = fmt_decimal(model_result.get("required", "0"))
        available_value = fmt_decimal(model_result.get("available", "0"))
        gap_value = fmt_decimal(model_result.get("gap", "0"))
        message = (f"К {display_date} требуется {required} млн обязательных выплат, "
                   f"доступно {available_value} млн. Не хватает {gap_value} млн.")
        gap_info = {
            "kind": "cash",
            "date": gap_date,
            "required": required,
            "available": available_value,
            "gap": gap_value,
            "ruleId": model_result.get("rule", "alpha_cash"),
            "message": message,
        }

    cash_result = {
        "dates": dates,
        "cumulativeAvailable": available,
        "cumulativeRequired": cumulative_payments,
        "fixedByDate": fixed_s,
        "flexibleByDate": approved,
        "interestByDate": interest_s,
        "totalByDate": total_by_date,
        "cumulativePayments": cumulative_payments,
        "flexibleRequested": requested_s,
        "flexibleApproved": approved,
        "status": "cash_gap" if status == "cash_gap" else "ok",
    }
    if gap_info:
        cash_result["gap"] = gap_info
    message = gap_info["message"] if gap_info else "Кассовый план выполним: выплаты обеспечены накопленной кассой."
    return cash_result, gap_info, message


def _budget_result(plan, codes, model_result):
    scenarios = _scenario_by_code(plan)
    alpha = {}
    for code in codes:
        row = model_result["alpha"][code]
        alpha[code] = _scenario_result(plan, scenarios[code], row)

    variants = [_variant(plan, codes, variant) for variant in model_result.get("variants", [])]
    selected = list(model_result.get("selected", []))
    status = model_result["status"]
    limits = {code: fmt_decimal(value) for code, value in model_result.get("limits", {}).items()}
    common_limit = model_result.get("common_limit")
    if common_limit is not None:
        common_limit = fmt_decimal(common_limit)

    effect_by_scenario = {}
    winner = None
    if status == "ok":
        winner = next((v for v in variants
                       if v["projects"] == selected and v["feasible"]), None)
        if winner:
            effect_by_scenario = dict(winner["effects"])

    worst_effect = None
    worst_scenario = None
    if status == "ok":
        worst_effect = model_result.get("worst_effect")
        worst_scenario = model_result.get("worst_scenario")
        if worst_effect is not None:
            worst_effect = fmt_decimal(worst_effect)

    balances = {}
    if status == "ok":
        balances = {code: fmt_decimal(value)
                    for code, value in model_result.get("balances", {}).items()}

    gap = None
    if status == "budget_gap":
        gap = _budget_gap(plan, codes, alpha)
    elif status == "resource_gap":
        gap = _resource_gap(plan)

    if status == "no_feasible_plan":
        message = "Ни один вариант не проходит ограничения. Уточните заявки или условия."
    elif gap is not None:
        message = gap["message"]
    elif not selected:
        message = "Допустимый пустой набор: расходы на новые проекты не требуются."
    else:
        noun = "проект" if len(selected) == 1 else "набор"
        message = f"Выбран {noun} {', '.join(selected)}."

    result = {
        "status": status,
        "scenarioCodes": list(codes),
        "limits": limits,
        "commonLimit": common_limit,
        "alpha": alpha,
        "selected": selected,
        "effectByScenario": effect_by_scenario,
        "worstEffect": worst_effect,
        "worstScenario": worst_scenario,
        "balances": balances,
        "variants": variants,
        "distribution": _distribution(plan, codes, selected) if status == "ok" else [],
        "message": message,
        "emptyFeasible": next((v for v in variants if not v["projects"] and v["feasible"]), None),
    }
    if gap is not None:
        result["gap"] = gap
    return result


def model_to_run_result(plan, codes, model_result):
    """Возвращает (result, errors). При ошибке входа result=None и заполнен errors."""
    if model_result.get("status") == "invalid_input":
        errors = []
        for item in model_result.get("errors", []):
            path = item.get("path", "snapshot")
            errors.append({"path": path, "message": f"Проверьте поле {path}."})
        if not errors:
            errors.append({"path": "snapshot", "message": "Проверьте входные данные расчёта."})
        return None, errors

    if plan.get("kind") == "cash":
        cash_result, gap, message = _cash_result(plan, model_result)
        status = model_result.get("status", "ok")
        result = {
            "status": status,
            "scenarioCodes": list(codes),
            "limits": {},
            "commonLimit": None,
            "alpha": {},
            "selected": [],
            "effectByScenario": {},
            "worstEffect": None,
            "worstScenario": None,
            "balances": {},
            "variants": [],
            "distribution": [],
            "cash": cash_result,
            "message": message,
        }
        if gap is not None:
            result["gap"] = gap
        return result, None

    return _budget_result(plan, codes, model_result), None
