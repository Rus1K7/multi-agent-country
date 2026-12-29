"""Миграции: чистая база и база прежней версии приходят к одной схеме.

Каждый файл выполняется один раз в своей транзакции. Повторный запуск безопасен.
"""
from pathlib import Path

from .database import connection

SQL_DIR = Path(__file__).resolve().parents[2] / "sql"
LOCK = 20271  # один запуск миграций за раз, даже если серверов несколько


def _files():
    # Базовая схема и справочник идемпотентны, поэтому подходят и к старой базе.
    return [("001_schema", SQL_DIR / "schema.sql"), ("002_seed", SQL_DIR / "seed.sql"),
            *((path.stem, path) for path in sorted((SQL_DIR / "migrations").glob("*.sql")))]


def migrate():
    """Возвращает список применённых миграций."""
    applied = []
    with connection() as conn, conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_lock(%s)", (LOCK,))
        cur.execute("CREATE TABLE IF NOT EXISTS schema_migrations ("
                    "name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())")
        conn.commit()
        for name, path in _files():
            cur.execute("SELECT 1 FROM schema_migrations WHERE name = %s", (name,))
            if cur.fetchone():
                continue
            cur.execute(path.read_text(encoding="utf-8"))
            if name == "021_state":
                from .state_registry import publish, read
                publish(cur, read())
            cur.execute("INSERT INTO schema_migrations (name) VALUES (%s)", (name,))
            conn.commit()
            applied.append(name)
    return applied  # блокировка снимается вместе с соединением
