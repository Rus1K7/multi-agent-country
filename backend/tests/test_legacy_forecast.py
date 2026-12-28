"""Факт первой версии сверяется с прогнозом расчёта, даже когда введённые данные отличаются."""
import pytest

from app.errors import AppError
from app.services import fact_service
from tests.demo import budget_plan
from tests.test_adapters import _run


def test_fact_reads_the_saved_scenario_and_indicator(monkeypatch):
    codes = ["S1", "S2", "S3", "S4"]
    result = _run(budget_plan(), codes)
    assert result["serviceByScenario"] == dict.fromkeys(codes, 102)
    result["serviceByScenario"]["S2"] = 0
    snapshot = {"service": {"base": "555", "unit": "пациентов"}, "projects": []}
    row = {"scenario_codes": codes, "snapshot": snapshot, "result": result}
    monkeypatch.setattr(fact_service.runs_dao, "get_run", lambda _: row)
    monkeypatch.setattr(fact_service.facts_dao, "insert_fact", lambda *_: (1, "2027-01-02"))
    payload = {"indicator": "service", "scenario": "S2", "territory": "Север",
               "date": "2027-01-01", "value": "99", "source": "Реестр"}
    assert fact_service.add_fact(1, payload)["forecast"] == "0"
    assert fact_service.add_fact(1, {**payload, "indicator": "effect"})["forecast"] == "12"
    del result["serviceByScenario"]["S2"]
    with pytest.raises(AppError) as error:
        fact_service.add_fact(1, payload)
    assert error.value.status_code == 422 and error.value.errors[0]["path"] == "scenario"
    del result["serviceByScenario"]  # исторический запуск
    assert fact_service.add_fact(1, payload)["deviation"] == "-3"
    result["variants"] = []
    with pytest.raises(AppError) as missing:
        fact_service.add_fact(1, payload)
    assert "нет прогноза услуги" in missing.value.errors[0]["message"]
