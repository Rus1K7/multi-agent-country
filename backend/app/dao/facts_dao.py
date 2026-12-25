"""DAO фактических показателей (facts)."""
from ..utils import number_to_str, to_db_number, to_iso
from .database import connection, cursor


def insert_fact(run_id, fact):
    with connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """INSERT INTO facts
                   (run_id, indicator, indicator_label, scenario, territory, date, value,
                    forecast, deviation, unit, source)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   RETURNING id, created_at""",
                (
                    run_id, fact["indicator"], fact.get("indicator_label"),
                    fact["scenario"], fact["territory"], fact["date"],
                    to_db_number(fact["value"]), to_db_number(fact["forecast"]),
                    to_db_number(fact["deviation"]), fact.get("unit"), fact["source"],
                ),
            )
            fact_id, created_at = cur.fetchone()
            return fact_id, created_at


def _row_to_fact(row):
    return {
        "id": str(row["id"]),
        "indicator": row["indicator"],
        "indicatorLabel": row["indicator_label"] or "",
        "scenario": row["scenario"],
        "territory": row["territory"],
        "date": row["date"].isoformat() if row["date"] else "",
        "value": number_to_str(row["value"]) or "0",
        "forecast": number_to_str(row["forecast"]) or "0",
        "deviation": number_to_str(row["deviation"]) or "0",
        "unit": row["unit"] or "",
        "source": row["source"] or "",
        "createdAt": to_iso(row["created_at"]),
    }


def list_facts(run_id):
    with connection() as conn:
        with cursor(conn) as cur:
            cur.execute("SELECT * FROM facts WHERE run_id = %s ORDER BY id", (run_id,))
            rows = cur.fetchall()
    return [_row_to_fact(row) for row in rows]
