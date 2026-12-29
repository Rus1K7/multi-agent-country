"""Загрузка доходов: проверка, предпросмотр и публикация новой версией плана."""
import hashlib

from ..adapters.income_import import (REGISTER, BookError, apply_income, compare, content_hash,
                                      read_book)
from ..dao import imports_dao
from ..dao.database import connection, snapshot
from ..errors import ApiError
from .process_service import finance_editor, finance_only, idempotent, load_plan, new_revision, same_revision


def upload(user, key, plan_id, file_name, content):
    """Проверить книгу и сохранить отчёт. План при этом не меняется."""
    finance_editor(user)
    try:
        report = read_book(content)
    except BookError as exc:
        raise ApiError(422, "invalid_file", "file", str(exc)) from None
    digest = hashlib.sha256(content).hexdigest()
    meaning = content_hash(report["data"]) if report["data"] else None
    name = file_name.replace("\\", "/").rsplit("/", 1)[-1].strip()[:200] or "Без имени"

    def work(conn):
        load_plan(conn, plan_id, lock=True)
        known = imports_dao.find(conn, plan_id, digest, meaning)
        if known:
            return 200, {"id": known["id"], "status": known["status"], "repeated": True}
        import_id = imports_dao.add(conn, plan_id, name, digest, meaning, report, user["id"])
        return 201, {"id": import_id, "status": "checked" if meaning else "rejected",
                     "repeated": False}
    return idempotent(user, key, "imports.upload", {"plan": plan_id, "file": digest}, work)


def _found(conn, import_id):
    row = imports_dao.get(conn, import_id)
    if row is None:
        raise ApiError(404, "not_found", None, "Загрузка не найдена.")
    return row


def get_import(user, import_id):
    finance_only(user)
    with snapshot(user) as conn:
        row = _found(conn, import_id)
        plan = load_plan(conn, row["plan_id"])
    current, data = plan["inputs"].get("income"), row["data"]
    return {
        **{k: row[k] for k in ("id", "plan_id", "file_name", "file_sha256", "status", "errors",
                               "warnings", "created_at", "published_revision")},
        "sheet": REGISTER, "rows": len(data["rows"]) if data else 0,
        "scenarios": data["scenarios"] if data else None,
        "changes": compare(current, data) if data else None,
        "plan_revision": plan["revision"],
        "in_use": bool(current and current["import_id"] == row["id"])}


def list_imports(user, plan_id):
    finance_only(user)
    with connection(user) as conn:
        load_plan(conn, plan_id)
        return {"items": imports_dao.for_plan(conn, plan_id)}


def publish(user, key, import_id, body):
    """Вся партия становится новой версией плана либо не меняется ничего."""
    finance_editor(user)

    def work(conn):
        row = _found(conn, import_id)
        plan = load_plan(conn, row["plan_id"], lock=True)
        same_revision(plan, body["revision"])
        if row["status"] == "rejected":
            raise ApiError(422, "import_has_errors", None,
                           "В книге есть ошибки. Исправьте их и загрузите книгу снова.")
        current = plan["inputs"].get("income")
        if current and current["import_id"] == import_id:
            return 200, {"id": plan["id"], "revision": plan["revision"], "changed": False}
        inputs = apply_income(plan["inputs"], row["data"], import_id)
        revision = new_revision(conn, plan, inputs, plan["facts"], [{"import_id": import_id}], user,
                                f"Загружена книга доходов № {import_id}")
        imports_dao.mark_published(conn, import_id, revision)
        return 200, {"id": plan["id"], "revision": revision, "changed": True}
    return idempotent(user, key, f"imports.publish:{import_id}", body, work)
