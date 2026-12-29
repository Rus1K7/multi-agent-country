"""DAO реестра рисков. Версии только добавляются."""
from psycopg2.extras import Json

from .database import cursor

LATEST = ("SELECT DISTINCT ON (agency_code, code) agency_code, code, version, risk, created_at "
          "FROM risks {where} ORDER BY agency_code, code, version DESC")


def latest(conn, agency):
    with cursor(conn) as cur:
        cur.execute(LATEST.format(where="WHERE agency_code = %s"), (agency,))
        return cur.fetchall()


def summaries(conn):
    with cursor(conn) as cur:
        cur.execute("SELECT * FROM shared_risk_summary ORDER BY agency, code")
        return cur.fetchall()


def history(conn, agency, code):
    with cursor(conn) as cur:
        cur.execute("SELECT version, risk, created_at FROM risks "
                    "WHERE agency_code = %s AND code = %s ORDER BY version", (agency, code))
        return cur.fetchall()


def add(conn, agency, risk, version, user_id):
    """False — такая версия уже есть: кто-то сохранил риск раньше."""
    with conn.cursor() as cur:
        cur.execute("INSERT INTO risks (agency_code, code, version, risk, author_id) "
                    "VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                    (agency, risk["code"], version, Json(risk), user_id))
        return cur.rowcount == 1
