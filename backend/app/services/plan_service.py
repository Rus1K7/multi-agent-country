"""Сервис планов-черновиков."""
from ..adapters import fixtures
from ..adapters.validation import validate_plan_for_save
from ..dao import plans_dao
from ..dao.exceptions import NotFoundError, RevisionConflictError
from ..errors import AppError
from ..utils import int_value, now_iso


def list_plans():
    return plans_dao.list_plans()


def get_plan(plan_id, revision=None):
    plan = plans_dao.get_plan(plan_id, revision)
    if plan is None:
        raise AppError(404, "План не найден.")
    return plan


def create_plan(payload):
    example = payload.get("example")
    try:
        year_number = int_value(payload.get("year"))
    except Exception:
        raise AppError(422, errors=[{"path": "year", "message": "Укажите год плана числом."}])
    year = str(year_number)

    if example == "cash":
        plan = fixtures.cash_plan()
        plan["name"] = payload.get("name") or f"Кассовый пример {year}"
    elif example == "budget":
        plan = fixtures.budget_plan()
        plan["name"] = payload.get("name") or f"Бюджет {year} — учебный пример"
    elif example in (None, ""):
        plan = fixtures.budget_plan()
        plan["selectedScenarios"] = ["S1"]
        plan["name"] = payload.get("name") or f"Черновик {year}"
    else:
        raise AppError(422, errors=[{
            "path": "example",
            "message": "Пример должен быть budget или cash.",
        }])

    plan["year"] = year
    plan["revision"] = 1
    plan["updatedAt"] = now_iso()
    plan.pop("id", None)
    plan_id = plans_dao.insert_plan(plan)
    return plans_dao.get_plan(plan_id)


def save_plan(plan_id, payload):
    revision = payload.get("revision")
    if not isinstance(revision, int) or isinstance(revision, bool):
        raise AppError(422, errors=[{
            "path": "revision",
            "message": "Передайте номер версии revision целым числом.",
        }])
    body = {key: value for key, value in payload.items() if key not in ("revision", "id")}
    errors = validate_plan_for_save(body)
    if errors:
        raise AppError(422, errors=errors)
    try:
        new_revision = plans_dao.update_plan(plan_id, body, revision)
    except NotFoundError:
        raise AppError(404, "План не найден.")
    except RevisionConflictError as exc:
        raise AppError(409, str(exc))
    return {"revision": new_revision}
