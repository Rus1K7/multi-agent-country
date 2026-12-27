"""DAO каталога показателей: уточнённые паспорта и ряды значений."""
from psycopg2.extras import Json

from .database import cursor
from .execution_dao import effective


def passports(conn):
    """{код: последняя версия паспорта}."""
    with cursor(conn) as cur:
        cur.execute("SELECT DISTINCT ON (code) code, version, status, base::text, minimum::text, target::text, "
                    "ceiling::text, source, reason FROM indicator_passports ORDER BY code, version DESC")
        return {row["code"]: row for row in cur.fetchall()}


def add_passport(conn, code, version, body, user_id):
    with conn.cursor() as cur:
        cur.execute("INSERT INTO indicator_passports (code, version, status, base, minimum, target, ceiling, source, "
                    "reason, author_id) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                    (code, version, body["status"], body["base"], body["minimum"], body["target"], body["ceiling"],
                     body["source"], body["reason"], user_id))
        return cur.rowcount == 1


def values(conn, codes):
    """Действующие записи показателей."""
    with cursor(conn) as cur:
        cur.execute("SELECT v.id, v.code, v.period, v.kind, v.parts, v.evidence, v.corrects, v.created_at "
                    "FROM indicator_values v WHERE v.code = ANY(%s) AND "
                    + effective("v").format(table="indicator_values") + " ORDER BY v.code, v.period, v.kind", (codes,))
        return cur.fetchall()


def value(conn, value_id):
    with cursor(conn) as cur:
        cur.execute("SELECT v.*, NOT " + effective("v").format(table="indicator_values") + " AS replaced "
                    "FROM indicator_values v WHERE v.id = %s", (value_id,))
        return cur.fetchone()


def add_value(conn, code, body, user_id):
    with conn.cursor() as cur:
        cur.execute("INSERT INTO indicator_values (code, period, kind, parts, evidence, corrects, author_id) "
                    "VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id",
                    (code, body["period"], body["kind"], Json(body["parts"]), body["evidence_code"], body["corrects"],
                     user_id))
        row = cur.fetchone()
        return row and row[0]
