"""Реестр рисков: своё ведомству целиком, чужое Минфину только сводкой."""
from pydantic import ValidationError

from ..agents.risks import METHOD, Risk, assess
from ..dao import risks_dao
from ..dao.database import connection
from ..errors import ApiError
from .process_service import COORDINATOR, idempotent


def _shown(row):
    return {**row["risk"], "version": row["version"], "updated_at": row["created_at"],
            "assessment": assess(row["risk"])}


def list_risks(user):
    with connection() as conn:
        own = [_shown(r) for r in risks_dao.latest(conn, user["agency"])]
        result = {"method": METHOD, "items": own}
        if user["agency"] == COORDINATOR:
            # Первичная карточка остаётся у владельца.
            result["shared"] = [{
                "agency": r["agency_code"], "code": r["code"],
                "project_code": r["risk"]["project_code"], "summary": r["risk"]["shared_summary"],
                **{k: v for k, v in assess(r["risk"]).items() if k in ("score", "reaction")}}
                for r in risks_dao.latest(conn) if r["agency_code"] != COORDINATOR
                and r["risk"]["shared_summary"]]
    return result


def risk_history(user, code):
    with connection() as conn:
        rows = risks_dao.history(conn, user["agency"], code)
    if not rows:
        raise ApiError(404, "not_found", None, "Риск не найден.")
    return {"items": [_shown(r) for r in rows]}


def save_risk(user, key, body, version):
    """version — версия, которую человек видел. 0 — новый риск."""
    try:
        risk = Risk.model_validate(body).model_dump()
    except ValidationError as exc:
        first = exc.errors(include_input=False)[0]
        field = None if first["type"] == "extra_forbidden" else (
            ".".join(map(str, first["loc"])) or None)
        text = str(first.get("ctx", {}).get("error", "")) if not first["loc"] else ""
        raise ApiError(422, "invalid_risk", field,
                       f"Проверьте риск: {text}." if text else "Проверьте поля риска.") from None

    def work(conn):
        known = risks_dao.history(conn, user["agency"], risk["code"])
        current = known[-1]["version"] if known else 0
        if current != version or not risks_dao.add(conn, user["agency"], risk, version + 1,
                                                    user["id"]):
            raise ApiError(409, "revision_conflict", "version",
                           "Риск уже изменён. Откройте актуальную версию.")
        return 201, {"code": risk["code"], "version": version + 1, "assessment": assess(risk)}
    return idempotent(user, key, f"risks.save:{version}", risk, work)
