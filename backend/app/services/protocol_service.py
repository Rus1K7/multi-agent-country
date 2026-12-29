"""Протокол решения. Собирается при каждом скачивании по нынешним правам, нигде не хранится."""
from datetime import datetime, timezone

from ..adapters import protocol as form
from ..dao import knowledge_dao, processes_dao
from ..dao.database import cursor, snapshot
from ..errors import ApiError
from ..model.portfolio import calculate
from . import aid_service, approval_service, execution_service
from .process_service import _visible_process, load_plan

# Сметы, наборы и баланс видят те же, кто открывает сам расчёт.
DETAILED = ("FINANCE", "CONTROL")
NOTE = ("Данные учебные. Имён сотрудников в протоколе нет, указаны должности. "
        "Состав разделов зависит от прав того, кому он выдан.")


def export(user, run_id):
    if user["agency"] not in approval_service.READERS:
        raise ApiError(403, "forbidden", None, "Протокол доступен участникам бюджетного процесса.")
    with snapshot(user) as conn:
        row = processes_dao.get_run(conn, run_id)
        if row is None:
            raise ApiError(404, "not_found", None, "Расчёт не найден.")
        process = _visible_process(conn, user, processes_dao.public_id(row["process_id"]))
        signed = _allocation(conn, run_id)
        last = row["run"]["run_id"] == len(process.runs)
        full = user["agency"] in DETAILED
        if user["agency"] == "TREASURY" and signed is None:
            raise ApiError(409, "not_signed", None, "Казначейство получает протокол после подписи росписи.")
        if not full and not last:
            raise ApiError(404, "not_found", None, "Расчёт не найден.")
        return _build(conn, user, process, row, signed, last, full)


def _allocation(conn, run_id):
    with cursor(conn) as cur:
        cur.execute("SELECT signed_at, opened_at, replaced_at FROM allocations WHERE run_id = %s", (run_id,))
        return cur.fetchone()


def _build(conn, user, process, row, signed, last, full):
    run, plan = row["run"], load_plan(conn, process.plan_id)
    with cursor(conn) as cur:
        cur.execute("SELECT code, name FROM agencies")
        agencies = {r["code"]: r["name"] for r in cur.fetchall()}
    number = processes_dao.number_of(process.id)
    decisions = [d for d in approval_service.decisions(conn, number) if d["run_id"] == row["id"]]
    now = datetime.now(timezone.utc)
    issued = f"{agencies[user['agency']]}, {form.moment(now)}"
    repeated = None
    if full:
        stored = {k: v for k, v in run["details"].items() if k not in ("payments", "allocation")}
        repeated = calculate(run["snapshot"], process.scenario_codes) == stored
    sections = [form.summary(run, plan=plan, revision=process.revision, run_id=row["id"], repeated=repeated,
                             created_at=row["created_at"], status=_status(process, run, signed, last), issued=issued)]
    executed = execution_service.execution(conn, user, process) if signed else None
    if full and run["details"].get("service"):
        sections.append(form.goals([{**execution_service.passport(run, g), **run["details"]["progress"][g]}
                                    for g in run["snapshot"]["goals"]]))
    elif executed:
        sections.append(form.goals(executed["indicators"]))
    if user["agency"] != "TREASURY":
        sections.append(form.evidence(run, {r["code"]: r for r in process.rules["rules"]},
                                      _norms(conn, process, row["created_at"].date())))
    if full and run["details"].get("variants"):
        sections += [form.sets(run), form.refusals(run, execution_service.INDICATORS)]
    if full and run["snapshot"].get("budget"):
        sections.append(form.budget(run))
    approval = form.approval(approval_service.STEPS, decisions)
    if process.setup["profile"] in ("state_v1","transport_v1"):
        from .chambers import reviews
        chambers = reviews(conn, row["id"])
        approval["rows"][2][0:2] = ["Итог рассмотрения", "Федеральное Собрание"]
        approval["rows"][2:2] = [["Рассмотрение", "Государственная Дума" if c["chamber"]=="DUMA" else "Совет Федерации",
             "принято" if c["verdict"]=="approved" else "возвращён", form.moment(c["created_at"]), c["reason"]]
             for c in chambers]
    sections.append(approval)
    control = next((d["checks"] for d in decisions if d["step"] == "control"), None)
    if full and control:
        sections.append(form.checks(control))
    if run["details"].get("allocation"):
        sections.append(form.allocation(run["details"]["allocation"], agencies, _roster(signed)))
    if executed:
        sections += [form.facts(executed["indicators"]), form.deviations(executed["deviations"], agencies),
                     form.payments(executed["payments"]), form.aid(aid_service.view(conn, user, process))]
    if full:
        sections.append(form.versions(processes_dao.versions(conn, process.plan_id), agencies))
    return {"title": f"Протокол решения по плану № {plan['id']}, версия {process.revision}", "note": NOTE,
            "run_id": row["id"], "process_id": process.id,
            "file_name": f"protocol-plan-{plan['id']}-v{process.revision}-run-{row['id']}.csv",
            # Пустой раздел не выводится: таблица из одних заголовков выглядела бы потерей данных.
            "sections": [s for s in sections if s["rows"]]}


def _norms(conn, process, day):
    """Редакции, действовавшие в день расчёта, а не сегодня."""
    found = {}
    for code in {r["basis_code"] for r in process.rules["rules"] if r.get("basis_code")}:
        known = [n for n in knowledge_dao.norm_versions(conn, code) if n["effective_from"] <= day]
        if known:
            found[code] = known[-1]
    return found


def _status(process, run, signed, last):
    if signed:
        if signed["replaced_at"]:
            return f"Роспись заменена {form.moment(signed['replaced_at'])}"
        return "Роспись подписана и действует" + (", финансирование открыто" if signed["opened_at"] else "")
    if not last:
        return "Расчёт заменён более поздним, не утверждён"
    return {"returned": "Возвращён, не утверждён", "superseded": "План изменён, расчёт не утверждён",
            "failed": "Согласование остановлено, не утверждён"}.get(
        process.status, "Предварительный, не для утверждения" if run["preliminary"] else "Не утверждён")


def _roster(signed):
    if signed is None:
        return "Проект росписи, не подписан."
    return "Роспись действует." if signed["replaced_at"] is None else "Роспись заменена новой версией."
