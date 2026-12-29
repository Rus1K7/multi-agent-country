"""DAO загруженных партий."""
from psycopg2.extras import Json

from .database import cursor


def find(conn, plan_id, file_sha256, content_hash):
    """Та же книга или другая книга с тем же содержанием."""
    with cursor(conn) as cur:
        cur.execute("SELECT id, status FROM imports WHERE plan_id = %s "
                    "AND (file_sha256 = %s OR content_hash = %s) ORDER BY id LIMIT 1",
                    (plan_id, file_sha256, content_hash))
        return cur.fetchone()


def add(conn, plan_id, file_name, file_sha256, content_hash, report, user_id):
    with conn.cursor() as cur:
        cur.execute(
            """INSERT INTO imports (plan_id, file_name, file_sha256, content_hash, status, errors,
                                    warnings, data, author_id)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
            (plan_id, file_name, file_sha256, content_hash,
             "checked" if report["data"] else "rejected", Json(report["errors"]),
             Json(report["warnings"]), Json(report["data"]) if report["data"] else None, user_id))
        return cur.fetchone()[0]


def get(conn, import_id):
    with cursor(conn) as cur:
        cur.execute("SELECT * FROM imports WHERE id = %s", (import_id,))
        return cur.fetchone()


def for_plan(conn, plan_id):
    with cursor(conn) as cur:
        cur.execute("SELECT id, file_name, status, created_at, published_revision FROM imports "
                    "WHERE plan_id = %s ORDER BY id DESC LIMIT 50", (plan_id,))
        return cur.fetchall()


def mark_published(conn, import_id, revision):
    with conn.cursor() as cur:
        cur.execute("UPDATE imports SET status = 'published', published_revision = %s, "
                    "published_at = now() WHERE id = %s", (revision, import_id))
