"""Преобразование Plan (формат фронтенда) в snapshot расчётного модуля."""
from ..utils import int_value, money_str, parse_decimal, fmt_decimal


def _scenarios(plan):
    return {s["code"]: s for s in plan["scenarios"]}


def _profit_tax(scenario):
    for item in scenario.get("incomes", []):
        if item.get("kind") == "profit_tax":
            return item
    return None


def _obligation_cost(obligation, categories):
    if obligation.get("category") not in categories:
        return parse_decimal("0")
    volume = parse_decimal(obligation.get("volume", "0"))
    tariff = parse_decimal(obligation.get("tariff", "0"))
    fixed = parse_decimal(obligation.get("fixed", "0"))
    return volume * tariff + fixed


def _sum_obligations(plan, categories):
    total = parse_decimal("0")
    for obligation in plan.get("obligations", []):
        total += _obligation_cost(obligation, categories)
    return fmt_decimal(total)


def has_funding_source(project):
    return bool(str(project.get("fundingSource") or "").strip())


def build_budget_snapshot(plan, codes):
    scenarios = _scenarios(plan)
    first = scenarios[codes[0]]
    profit_tax = _profit_tax(first)

    income_items = {}
    for item in first.get("incomes", []):
        if item.get("kind") != "profit_tax":
            income_items[item["id"]] = money_str(item.get("amount", "0"))

    scenario_map = {}
    for code, scenario in scenarios.items():
        item = _profit_tax(scenario)
        scenario_map[code] = {
            "rate_pct": money_str(scenario.get("ratePct")),
            "profit_base": money_str(item.get("base", "0")) if item else "0",
            "fund_transfer": money_str(scenario.get("fundTransfer")),
            "reserve": money_str(scenario.get("reserve")),
            "aid": money_str(scenario.get("extraAid")),
            "effective_date": scenario.get("reviewDate"),
        }

    projects = []
    for project in plan.get("projects", []):
        cost = {}
        gross = {}
        for code in codes:
            forecast = project["forecasts"][code]
            cost[code] = money_str(forecast["cost"])
            gross[code] = money_str(forecast["grossBenefit"])
        projects.append({
            "code": project["code"],
            "cost": cost,
            "hours": int_value(project["hours"]),
            "patients": int_value(project["serviceIncrement"]),
            "gross_benefit": gross,
            "source_allowed": has_funding_source(project),
        })

    resource = plan["resource"]
    service = plan["service"]
    previous_rate = first.get("previousRatePct")
    if previous_rate in (None, ""):
        previous_rate = first.get("ratePct")

    return {
        "example": "budget",
        "year": int_value(plan["year"]),
        "income_items": income_items,
        "tax_pct": money_str(profit_tax.get("ratePct", "0")) if profit_tax else "0",
        "collection_pct": money_str(profit_tax.get("collectionPct", "0")) if profit_tax else "0",
        "opening_balance": money_str(first.get("carryover")),
        "borrowing": money_str(first.get("newLoans")),
        "fund_contribution": money_str(first.get("fundContribution")),
        "withheld": money_str(first.get("withholding")),
        "debt": money_str(first.get("debt")),
        "margin_pp": money_str(first.get("marginPp")),
        "initial_rate_pct": money_str(previous_rate),
        "current_payments": _sum_obligations(plan, ("current",)),
        "repayment": _sum_obligations(plan, ("debt",)),
        "hours": int_value(resource["total"]),
        "committed_hours": int_value(resource["committed"]),
        "emergency_used": 0,
        "emergency_reserved": int_value(resource["emergencyReserved"]),
        "scenarios": scenario_map,
        "projects": projects,
        "base_patients": int_value(service["base"]),
        "min_patients": int_value(service["minimum"]),
        "target_patients": int_value(service["target"]),
        "discount_rate": "0",
    }


def cash_series(plan):
    """Платежи по датам календаря. Дата вне календаря — ошибка, а не пропуск платежа:
    такие планы отклоняет validate_for_run."""
    dates = list(plan["cash"]["dates"])
    by_date = {d: i for i, d in enumerate(dates)}
    fixed = [parse_decimal("0") for _ in dates]
    interest = [parse_decimal("0") for _ in dates]
    requested = [parse_decimal("0") for _ in dates]
    allowed_dates = None

    for obligation in plan.get("obligations", []):
        kind = obligation.get("paymentKind")
        if kind == "flexible":
            if allowed_dates is None and obligation.get("allowedDates"):
                allowed_dates = list(obligation["allowedDates"])
            for cell_date, amount in (obligation.get("requested") or {}).items():
                requested[by_date[cell_date]] += parse_decimal(amount)
            continue
        if kind not in ("fixed", "interest"):
            continue
        target = fixed if kind == "fixed" else interest
        for cell in obligation.get("schedule", []):
            target[by_date[cell["date"]]] += parse_decimal(cell["amount"])

    if allowed_dates:
        first_index = min(by_date[d] for d in allowed_dates if d in by_date)
    else:
        first_index = len(dates) - 1
    return dates, fixed, interest, requested, first_index


def build_cash_snapshot(plan, codes):
    dates, fixed, interest, requested, first_index = cash_series(plan)
    return {
        "example": "cash",
        "dates": dates,
        "cumulative_cash": [money_str(x) for x in plan["cash"]["cumulativeAvailable"]],
        "fixed": [fmt_decimal(x) for x in fixed],
        "interest": [fmt_decimal(x) for x in interest],
        "flexible_requested": [fmt_decimal(x) for x in requested],
        "first_flexible_index": first_index,
    }


def build_snapshot(plan, codes):
    if plan.get("kind") == "cash":
        return build_cash_snapshot(plan, codes)
    return build_budget_snapshot(plan, codes)
