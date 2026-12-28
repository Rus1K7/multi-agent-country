"""Сервис фактических показателей."""
from datetime import date
from decimal import InvalidOperation

from ..dao import facts_dao, runs_dao
from ..errors import AppError
from ..utils import fmt_decimal, parse_decimal, to_iso


def _iso_date(value):
    if not isinstance(value, str):
        return False
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        return False
    return parsed.isoformat() == value


def _indicator_label(indicator, snapshot):
    if indicator == "effect":
        return "Чистый эффект, млн"
    unit = (snapshot.get("service") or {}).get("unit") or ""
    if unit == "пациентов":
        return "Пациенты, получившие услугу"
    return f"Услуга, {unit}".strip(", ")


def _forecast(result, scenario, indicator):
    """Прогноз сохранённого запуска. В ранних версиях охват был общим для всех сценариев."""
    column = "serviceByScenario" if indicator == "service" else "effectByScenario"
    value = None
    scenarios = result.get("scenarioCodes")
    if result.get("status", "ok") == "ok" and (scenarios is None or scenario in scenarios):
        if indicator == "service" and column not in result:
            winner = next((v for v in result.get("variants") or []
                           if v.get("feasible") and v.get("projects") == result.get("selected")), None)
            if winner:
                value = winner.get("patients")
        else:
            value = (result.get(column) or {}).get(scenario)
    try:
        return parse_decimal(value)
    except (InvalidOperation, ValueError):
        name = "услуги" if indicator == "service" else "эффекта"
        raise AppError(422, errors=[{
            "path": "scenario", "message": f"Для сценария нет прогноза {name} в сохранённом расчёте.",
        }]) from None


def add_fact(run_id, payload):
    row = runs_dao.get_run(run_id)
    if row is None:
        raise AppError(404, "Расчёт не найден.")
    result = row["result"] or {}
    snapshot = row["snapshot"] or {}
    errors = []

    indicator = payload.get("indicator")
    if indicator not in ("service", "effect"):
        errors.append({"path": "indicator", "message": "Выберите показатель."})

    scenario = payload.get("scenario")
    if scenario not in (row["scenario_codes"] or []):
        errors.append({
            "path": "scenario",
            "message": "Сценарий не входит в выбранный набор расчёта.",
        })

    territory = (payload.get("territory") or "").strip()
    if not territory:
        errors.append({"path": "territory", "message": "Укажите территорию."})

    date_value = payload.get("date")
    if not _iso_date(date_value):
        errors.append({"path": "date", "message": "Укажите дату факта в формате ГГГГ-ММ-ДД."})

    value_raw = payload.get("value")
    value = None
    try:
        value = parse_decimal(value_raw)
    except Exception:
        errors.append({"path": "value", "message": "Укажите фактическое значение числом."})

    source = (payload.get("source") or "").strip()
    if not source:
        errors.append({"path": "source", "message": "Укажите источник факта."})

    if errors:
        raise AppError(422, errors=errors)

    forecast = _forecast(result, scenario, indicator)
    unit = ((snapshot.get("service") or {}).get("unit") or "") if indicator == "service" else "млн"

    deviation = value - forecast
    value_s = fmt_decimal(value)
    forecast_s = fmt_decimal(forecast)
    deviation_s = fmt_decimal(deviation)

    fact_id, created_at = facts_dao.insert_fact(run_id, {
        "indicator": indicator,
        "indicator_label": _indicator_label(indicator, snapshot),
        "scenario": scenario,
        "territory": territory,
        "date": date_value,
        "value": value_s,
        "forecast": forecast_s,
        "deviation": deviation_s,
        "unit": unit,
        "source": source,
    })
    fact_record = {
        "id": str(fact_id),
        "indicator": indicator,
        "indicatorLabel": _indicator_label(indicator, snapshot),
        "scenario": scenario,
        "territory": territory,
        "date": date_value,
        "value": value_s,
        "forecast": forecast_s,
        "deviation": deviation_s,
        "unit": unit,
        "source": source,
        "createdAt": to_iso(created_at),
    }
    return {
        "forecast": forecast_s,
        "fact": value_s,
        "deviation": deviation_s,
        "fact_record": fact_record,
    }
