"""Тесты с PostgreSQL идут в отдельной временной базе и не трогают рабочую."""
import os
import uuid
from contextlib import contextmanager
from urllib.parse import urlsplit

import psycopg2
import pytest

from app.config import database_url
from app.dao import health
from app.dao.migrations import migrate


@contextmanager
def temporary_database():
    """Новая пустая база на том же сервере. После проверки удаляется."""
    server, name = database_url(), f"nordgard_test_{uuid.uuid4().hex[:12]}"

    def admin(sql):
        conn = psycopg2.connect(server)
        conn.autocommit = True
        try:
            with conn.cursor() as cur:
                cur.execute(sql)
        finally:
            conn.close()

    admin(f'CREATE DATABASE "{name}"')
    previous = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = urlsplit(server)._replace(path=f"/{name}").geturl()
    try:
        yield
    finally:
        if previous is None:
            del os.environ["DATABASE_URL"]
        else:
            os.environ["DATABASE_URL"] = previous
        admin(f'DROP DATABASE "{name}" WITH (FORCE)')


@pytest.fixture(scope="session", autouse=True)
def test_database():
    if not health():
        yield  # тесты с базой пропустят себя сами
        return
    with temporary_database():
        migrate()
        yield
