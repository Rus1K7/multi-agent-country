"""Подключение к PostgreSQL (psycopg2, без ORM)."""
from contextlib import contextmanager

import psycopg2
import psycopg2.extras

from ..config import database_url


@contextmanager
def connection():
    conn = psycopg2.connect(database_url())
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@contextmanager
def snapshot():
    """Чтение несколькими запросами в одном снимке базы. Без него между запросами
    успевает записаться чужой шаг, и части процесса оказываются из разных моментов."""
    with connection() as conn:
        conn.set_session(isolation_level="REPEATABLE READ", readonly=True)
        yield conn


def cursor(conn):
    return conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)


def health():
    try:
        with connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                cur.fetchone()
        return True
    except Exception:
        return False
