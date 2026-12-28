"""Подключение к PostgreSQL (psycopg2, без ORM)."""
from contextlib import contextmanager

import psycopg2
import psycopg2.extras

from ..config import database_url


@contextmanager
def connection(user=None, *, readonly=False):
    conn = psycopg2.connect(database_url())
    try:
        if readonly:
            conn.set_session(isolation_level="REPEATABLE READ", readonly=True)
        if user is not None:
            # Контекст задаёт проверенный сеанс, не тело запроса. Действует до конца транзакции.
            with conn.cursor() as cur:
                cur.execute("SELECT set_config('ng.agency', %s, true), set_config('ng.user_id', %s, true)",
                            (user["agency"], str(user["id"])))
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@contextmanager
def snapshot(user=None):
    """Чтение несколькими запросами в одном снимке базы. Без него между запросами
    успевает записаться чужой шаг, и части процесса оказываются из разных моментов."""
    with connection(user, readonly=True) as conn:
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
