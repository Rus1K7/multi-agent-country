"""DAO запусков (runs)."""
import json

from ..utils import int_value, to_db_number, to_iso
from .database import connection, cursor
from .exceptions import NotFoundError, RevisionConflictError


def insert_run(plan_id, revision, algorithm_version, scenario_codes, status,
               snapshot, result, common_limit, selected, worst_effect, worst_scenario):
    with connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT revision FROM plans WHERE id = %s FOR UPDATE", (plan_id,))
            row = cur.fetchone()
            if not row:
                raise NotFoundError("План не найден.")
            if row[0] != int(revision):
                raise RevisionConflictError(
                    "Версия плана устарела. Загрузите актуальные данные и повторите расчёт."
                )
            cur.execute(
                """INSERT INTO runs
                   (plan_id, revision, algorithm_version, scenario_codes, status, snapshot,
                    result, common_limit, selected, worst_effect, worst_scenario)
                   VALUES (%s,%s,%s,%s::jsonb,%s,%s::jsonb,%s::jsonb,%s,%s::jsonb,%s,%s)
                   RETURNING id, created_at""",
                (
                    plan_id, int(revision), algorithm_version,
                    json.dumps(list(scenario_codes), ensure_ascii=False),
                    status,
                    json.dumps(snapshot, ensure_ascii=False),
                    json.dumps(result, ensure_ascii=False),
                    to_db_number(common_limit),
                    json.dumps(list(selected or []), ensure_ascii=False),
                    to_db_number(worst_effect),
                    worst_scenario,
                ),
            )
            run_id, created_at = cur.fetchone()
            return run_id, created_at


def get_run(run_id):
    with connection() as conn:
        with cursor(conn) as cur:
            cur.execute("SELECT * FROM runs WHERE id = %s", (run_id,))
            row = cur.fetchone()
            if not row:
                return None
            return {
                "id": row["id"],
                "plan_id": row["plan_id"],
                "revision": row["revision"],
                "created_at": to_iso(row["created_at"]),
                "algorithm_version": row["algorithm_version"],
                "scenario_codes": row["scenario_codes"] or [],
                "status": row["status"],
                "snapshot": row["snapshot"],
                "result": row["result"],
            }


def list_runs(plan_id):
    with connection() as conn:
        with cursor(conn) as cur:
            cur.execute(
                """SELECT r.id, r.plan_id, r.revision, r.created_at, r.status,
                          r.scenario_codes, r.result,
                          (SELECT count(*) FROM facts f WHERE f.run_id = r.id) AS facts_count
                   FROM runs r
                   WHERE r.plan_id = %s
                   ORDER BY r.created_at DESC, r.id DESC""",
                (plan_id,),
            )
            rows = cur.fetchall()
    items = []
    for row in rows:
        result = row["result"] or {}
        items.append({
            "run_id": row["id"],
            "plan_id": row["plan_id"],
            "revision": row["revision"],
            "created_at": to_iso(row["created_at"]),
            "status": row["status"],
            "scenario_codes": row["scenario_codes"] or [],
            "common_limit": result.get("commonLimit"),
            "selected": result.get("selected") or [],
            "worst_effect": result.get("worstEffect"),
            "worst_scenario": result.get("worstScenario"),
            "facts_count": row["facts_count"],
        })
    return items
