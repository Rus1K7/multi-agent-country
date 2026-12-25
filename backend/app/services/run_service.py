"""Сервис запусков расчёта и истории."""
import copy

from ..adapters.plan_adapter import build_snapshot
from ..adapters.result_adapter import model_to_run_result
from ..adapters.validation import validate_for_run
from ..dao import facts_dao, plans_dao, runs_dao
from ..dao.exceptions import NotFoundError, RevisionConflictError
from ..errors import AppError
from ..model.nordgard_model import calculate
from ..utils import now_iso

ALGORITHM_VERSION = "nordgard_model.py"


def _assemble_run(row, facts):
    result = row["result"] or {}
    response = {
        "run_id": row["id"],
        "plan_id": row["plan_id"],
        "revision": row["revision"],
        "created_at": row["created_at"],
        "scenario_codes": row["scenario_codes"],
        "status": row["status"],
        "snapshot": row["snapshot"],
        "facts": facts,
    }
    response.update(result)
    response["scenario_codes"] = row["scenario_codes"]
    response["scenarioCodes"] = row["scenario_codes"]
    response["status"] = row["status"]
    return response


def get_run(run_id):
    row = runs_dao.get_run(run_id)
    if row is None:
        raise AppError(404, "Расчёт не найден.")
    return _assemble_run(row, facts_dao.list_facts(run_id))


def list_runs(plan_id):
    if plans_dao.get_plan(plan_id) is None:
        raise AppError(404, "План не найден.")
    return {"items": runs_dao.list_runs(plan_id)}


def run_plan(plan_id, payload):
    plan = plans_dao.get_plan(plan_id)
    if plan is None:
        raise AppError(404, "План не найден.")
    revision = payload.get("revision")
    codes = payload.get("scenario_codes") or []
    if plan["revision"] != revision:
        raise AppError(409, "Версия плана устарела. Загрузите актуальные данные и повторите расчёт.")

    errors = validate_for_run(plan, codes)
    if errors:
        raise AppError(422, errors=errors)

    model_snapshot = build_snapshot(plan, codes)
    try:
        model_result = calculate(model_snapshot, list(codes))
    except Exception:
        raise AppError(500, "Ошибка расчётного модуля. Расчёт не сохранён.")

    result, model_errors = model_to_run_result(plan, codes, model_result)
    if model_errors:
        raise AppError(422, errors=model_errors)

    snapshot = copy.deepcopy(plan)
    snapshot["selectedScenarios"] = list(codes)
    snapshot["revision"] = revision
    snapshot["updatedAt"] = now_iso()

    try:
        run_id, _ = runs_dao.insert_run(
            plan_id=plan_id,
            revision=revision,
            algorithm_version=ALGORITHM_VERSION,
            scenario_codes=codes,
            status=result["status"],
            snapshot=snapshot,
            result=result,
            common_limit=result.get("commonLimit"),
            selected=result.get("selected"),
            worst_effect=result.get("worstEffect"),
            worst_scenario=result.get("worstScenario"),
        )
    except NotFoundError:
        raise AppError(404, "План не найден.")
    except RevisionConflictError as exc:
        raise AppError(409, str(exc))

    return get_run(run_id)


def copy_run(run_id):
    row = runs_dao.get_run(run_id)
    if row is None:
        raise AppError(404, "Расчёт не найден.")
    snapshot = copy.deepcopy(row["snapshot"] or {})
    snapshot.pop("id", None)
    snapshot["name"] = f"{snapshot.get('name') or 'План'} (копия)"
    snapshot["revision"] = 1
    snapshot["updatedAt"] = now_iso()
    snapshot["selectedScenarios"] = list(row["scenario_codes"] or snapshot.get("selectedScenarios") or [])
    plan_id = plans_dao.insert_plan(snapshot)
    return plans_dao.get_plan(plan_id)
