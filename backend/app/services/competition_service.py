"""Условия конкурса и версии весов целей, утверждённые Правительством."""
from psycopg2.extras import Json

from ..adapters.portfolio_adapter import plan_inputs
from ..dao.database import connection, cursor
from ..errors import ApiError
from ..model.goal_weights import calculate_weights
from ..model.nordgard_model import Invalid

REPORT = "report_v2"


def conditions(conn, body):
    inputs = plan_inputs()
    codes = body.get("scenario_codes")
    if codes is not None:
        if not codes or len(set(codes)) != len(codes) or not set(codes) <= set(inputs["scenarios"]):
            raise ApiError(422, "invalid_request", "scenario_codes", "Выберите разные сценарии от S0 до S3.")
        # Сохраняем исходную шкалу из четырёх столбцов, отдельно — выбранные для сравнения.
        inputs["selected_scenarios"] = [c for c in inputs["scenarios"] if c in codes]
    version = body.get("weights_version")
    if body.get("profile") == REPORT:
        if version is not None:
            raise ApiError(422, "invalid_request", "weights_version", "В отчётном профиле только одна цель.")
        inputs["projects"] = {c: inputs["projects"][c] for c in ("A", "B")}
        inputs["services"] = {"health": inputs["services"]["health"]}
        inputs["incompatible"] = []
        inputs["version"] = "report_2"
    elif version is not None:
        with conn.cursor() as cur:
            cur.execute("SELECT content FROM goal_weight_versions WHERE version = %s", (version,))
            row = cur.fetchone()
        if row is None:
            raise ApiError(422, "invalid_request", "weights_version", "Выберите утверждённую версию весов.")
        inputs["goal_weights"] = row[0]
    return inputs


def _government(user):
    if (user["agency"], user["role"]) != ("GOVERNMENT", "signatory"):
        raise ApiError(403, "forbidden", None, "Веса целей утверждает Правительство.")


def weights(user):
    if user["agency"] not in ("GOVERNMENT", "FINANCE", "CONTROL"):
        raise ApiError(403, "forbidden", None, "Для кабинета недоступны условия конкурса.")
    with connection() as conn, cursor(conn) as cur:
        cur.execute("SELECT version, content, reason, approved_at FROM goal_weight_versions "
                    "ORDER BY version DESC")
        return {"items": cur.fetchall(), "services": plan_inputs()["services"]}


def preview(user, criteria):
    _government(user)
    try:
        # Номер присваивается при публикации. Предпросмотр не создаёт версию.
        return calculate_weights(plan_inputs()["services"], criteria, 1)
    except Invalid as exc:
        raise ApiError(422, "invalid_request", str(exc),
                       "Проверьте баллы, ширину шкалы, срок и долю неудовлетворённого спроса.") from None


def approve(conn, user, body):
    data = preview(user, body["criteria"])
    with conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(20273)")
        cur.execute("SELECT coalesce(max(version), 0) FROM goal_weight_versions")
        if cur.fetchone()[0] != body["based_on"]:
            raise ApiError(409, "revision_conflict", "based_on", "Уже утверждены новые веса. Обновите список.")
        reason = body["reason"].strip()
        if not reason:
            raise ApiError(422, "invalid_request", "reason", "Укажите основание утверждения.")
        cur.execute("SELECT nextval(pg_get_serial_sequence('goal_weight_versions', 'version'))")
        data["version"] = cur.fetchone()[0]
        cur.execute("INSERT INTO goal_weight_versions (version, content, reason, author_id) "
                    "VALUES (%s, %s, %s, %s)", (data["version"], Json(data), reason, user["id"]))
    return 201, data
