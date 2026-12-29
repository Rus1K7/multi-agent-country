"""Планы expanded_v2, процессы согласования и фоновый исполнитель очереди."""
import hashlib
import json
import logging
import threading

from psycopg2.errors import UniqueViolation
from psycopg2.extras import Json

from ..adapters.portfolio_adapter import ChangeError, apply_changes, with_budget
from ..agents.contract import ANSWERS
from ..agents.facts import change_facts, own_facts, with_defaults
from ..agents.process import APPROVAL, ProcessError, load
from ..dao import knowledge_dao, processes_dao
from ..dao.database import connection, cursor, snapshot
from ..errors import ApiError
from . import approval_service, competition_service

log = logging.getLogger("nordgard.worker")
PROFILE = "expanded_v2"
COORDINATOR = "FINANCE"
MAX_ATTEMPTS = 5
ERRORS = {"unknown_request": 404, "revision_conflict": 409, "on_approval": 409, "invalid_fact": 422}
APPROVERS = ("CONTROL", "GOVERNMENT", "PARLIAMENT")


# ----- повтор запроса -----

def idempotent(user, key, action, body, work):
    """Выполнить изменение один раз. work(conn) -> (код, ответ, действие после записи).

    Ключ и результат записываются одной транзакцией. Параллельный повтор ждёт её
    на уникальном ключе, поэтому второго действия не будет."""
    if not key or len(key) > 200:
        raise ApiError(422, "idempotency_key_required", "Idempotency-Key",
                       "Передайте заголовок Idempotency-Key.")
    digest = hashlib.sha256(json.dumps([action, body], sort_keys=True, ensure_ascii=False)
                            .encode()).hexdigest()
    with connection(user) as conn, cursor(conn) as cur:
        cur.execute("INSERT INTO idempotency_keys (user_id, key, request_hash) VALUES (%s,%s,%s) "
                    "ON CONFLICT DO NOTHING", (user["id"], key, digest))
        if cur.rowcount == 0:
            cur.execute("SELECT request_hash, status, response FROM idempotency_keys "
                        "WHERE user_id = %s AND key = %s", (user["id"], key))
            known = cur.fetchone()
            if known["request_hash"] != digest:
                raise ApiError(409, "idempotency_conflict", "Idempotency-Key",
                               "Этот ключ уже использован для другого запроса.")
            return known["status"], known["response"]
        status, response = work(conn)
        cur.execute("UPDATE idempotency_keys SET status = %s, response = %s "
                    "WHERE user_id = %s AND key = %s", (status, Json(response), user["id"], key))
    wake.set()
    return status, response


def finance_only(user):
    if user["agency"] != COORDINATOR:
        raise ApiError(403, "forbidden", None, "Это действие доступно только Минфину.")


def finance_editor(user):
    """Готовит план один человек, подписывает другой."""
    finance_only(user)
    if user["role"] != "officer":
        raise ApiError(403, "forbidden", None, "План готовит сотрудник Минфина, руководитель его подписывает.")


# ----- планы -----

def load_plan(conn, plan_id, lock=False):
    with cursor(conn) as cur:
        cur.execute("SELECT id, name, year, revision FROM plans WHERE id = %s AND kind = 'portfolio'"
                    + (" FOR UPDATE" if lock else ""), (plan_id,))
        plan = cur.fetchone()
        if plan is None:
            raise ApiError(404, "not_found", None, "План не найден.")
        cur.execute("SELECT profile, inputs, facts FROM plan_revisions "
                    "WHERE plan_id = %s AND revision = %s", (plan_id, plan["revision"]))
        content = cur.fetchone()
        # План, созданный раньше, получает баланс и сведения, которых в нём ещё не было.
        content["inputs"] = with_budget(content["inputs"])
        content["facts"] = with_defaults(content["facts"] or [], load(content["profile"])["facts"])
        return {**plan, **content}


def _store_revision(conn, plan_id, revision, inputs, facts, changes, user, profile, reason=None):
    with conn.cursor() as cur:
        cur.execute("INSERT INTO plan_revisions (plan_id, revision, profile, inputs, facts, changes, "
                    "author_id, reason) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
                    (plan_id, revision, profile, Json(inputs), Json(facts), Json(changes),
                     user["id"], reason))


def new_revision(conn, plan, inputs, facts, changes, user, reason=None):
    """Следующая версия плана. Процессы прежней останавливаются, их расчёты остаются.

    Подписанный план корректирует только Минфин с причиной; ведомство обновляет свои сведения."""
    if reason is None and user["agency"] == COORDINATOR and approval_service.has_active(conn, plan["id"]):
        raise ApiError(422, "reason_required", "reason", "План утверждён. Укажите причину корректировки.")
    revision = plan["revision"] + 1
    with conn.cursor() as cur:
        cur.execute("UPDATE plans SET revision = %s, updated_at = now() WHERE id = %s",
                    (revision, plan["id"]))
    _store_revision(conn, plan["id"], revision, inputs, facts, changes, user, plan["profile"], reason)
    for number in processes_dao.active_for_plan(conn, plan["id"]):
        process = processes_dao.load(conn, number, lock=True)
        process.supersede()
        processes_dao.save(conn, process)
    return revision


def same_revision(plan, revision):
    if plan["revision"] != revision:
        raise ApiError(409, "revision_conflict", "revision",
                       "План изменён. Откройте актуальную версию.")


def list_plans(user):
    columns = "id, name, year, revision" if user["agency"] == COORDINATOR else "id, year, revision"
    with connection() as conn, cursor(conn) as cur:
        cur.execute(f"SELECT {columns} FROM plans WHERE kind = 'portfolio' "
                    "ORDER BY id DESC LIMIT 50")
        return {"items": cur.fetchall()}


def get_plan(user, plan_id):
    """Минфин видит сметы и лимиты, ведомство — только свои сведения."""
    with snapshot() as conn:
        plan = load_plan(conn, plan_id)
    shown = {k: plan[k] for k in ("id", "year", "revision", "profile")}
    shown["facts"] = own_facts(plan["facts"], user["agency"])
    if user["agency"] == COORDINATOR:
        shown.update(name=plan["name"], inputs=plan["inputs"])
    return shown


def create_plan(user, key, body):
    finance_editor(user)

    def work(conn):
        profile = body.get("profile", PROFILE)
        inputs = competition_service.conditions(conn, body)
        default = "Отчёт 2027, два проекта" if profile == "report_v2" else "Учебный план 2027, четыре проекта"
        with conn.cursor() as cur:
            cur.execute("INSERT INTO plans (year, name, kind, revision) "
                        "VALUES (2027, %s, 'portfolio', 1) RETURNING id",
                        (body["name"] or default,))
            plan_id = cur.fetchone()[0]
        if profile in ("state_v1", "transport_v1"):
            with cursor(conn) as cur:
                cur.execute("SELECT p.id,p.title,p.effective::text,u.name AS author FROM country_priorities p "
                            "JOIN users u ON u.id=p.author WHERE p.effective<=DATE '2027-01-03' "
                            "ORDER BY p.effective DESC,p.id DESC LIMIT 1")
                priority = cur.fetchone()
                if priority:
                    inputs["country_priority"] = dict(priority)
        _store_revision(conn, plan_id, 1, inputs, load(profile)["facts"], [], user, profile)
        return 201, {"id": plan_id, "revision": 1}
    return idempotent(user, key, "plans.create", body, work)


def change_plan(user, key, plan_id, body):
    """Минфин меняет сметы и лимиты, ведомство — только свои сведения."""
    def work(conn):
        plan = load_plan(conn, plan_id, lock=True)
        same_revision(plan, body["revision"])
        inputs, facts = plan["inputs"], plan["facts"]
        try:
            if user["agency"] == COORDINATOR:
                finance_editor(user)
                inputs = apply_changes(inputs, body["changes"])
            else:
                facts = change_facts(facts, body["changes"], user["agency"])
        except ChangeError as exc:
            raise ApiError(422, "invalid_change", exc.field, exc.message) from None
        revision = new_revision(conn, plan, inputs, facts, body["changes"], user, _reason(body))
        return 200, {"id": plan_id, "revision": revision}
    return idempotent(user, key, f"plans.change:{plan_id}", body, work)


def _reason(body):
    return (body.get("reason") or "").strip() or None


# ----- процессы -----

def start(user, key, plan_id, body):
    finance_editor(user)

    def work(conn):
        plan = load_plan(conn, plan_id, lock=True)
        same_revision(plan, body["revision"])
        if body["profile"] != plan["profile"]:
            raise ApiError(422, "invalid_request", "profile", "План создан в другом профиле.")
        if plan["inputs"].get("selected_scenarios", body["scenario_codes"]) != body["scenario_codes"]:
            raise ApiError(422, "invalid_request", "scenario_codes", "Набор сценариев отличается от версии плана.")
        if not set(body["scenario_codes"]) <= set(plan["inputs"]["scenarios"]) or len(
                set(body["scenario_codes"])) != len(body["scenario_codes"]):
            raise ApiError(422, "invalid_request", "scenario_codes", "Проверьте набор сценариев.")
        if plan["profile"] == "transport_v1" and body["knowledge_version"] < 2:
            raise ApiError(422,"invalid_request","knowledge_version","Для Минтранса нужна версия со связями поставки.")
        if body["knowledge_version"] > knowledge_dao.latest(conn):
            raise ApiError(422, "invalid_request", "knowledge_version",
                           "Такой версии базы знаний нет.")
        try:
            process = processes_dao.create(conn, plan, body["scenario_codes"],
                                           body["knowledge_version"], user["id"])
        except UniqueViolation:
            raise ApiError(409, "process_exists", None,
                           "Согласование по этой версии плана уже есть. Чтобы начать новое, "
                           "измените план.") from None
        process.start()
        processes_dao.save(conn, process)
        return 202, {"process_id": process.id, "status": process.status,
                     "location": f"/api/v2/processes/{process.id}"}
    return idempotent(user, key, f"processes.start:{plan_id}", body, work)


def respond(user, key, process_id, body):
    def work(conn):
        process = _visible_process(conn, user, process_id, lock=True)
        try:
            event_id = process.respond(user["agency"], body)
        except ProcessError as exc:
            # Опоздавший ответ остаётся в журнале, поэтому запись нужна и при отказе.
            processes_dao.save(conn, process)
            return ERRORS[exc.code], {"error": [exc.code, exc.field, exc.message]}
        processes_dao.save(conn, process)
        return 202, {"event_id": event_id, "status": process.status}
    status, response = idempotent(user, key, f"processes.respond:{process_id}", body, work)
    if "error" in response:
        raise ApiError(status, *response["error"])
    return status, response


def _visible_process(conn, user, process_id, lock=False, *, include_escalation=False):
    """Процесс или 404. О чужом процессе не сообщаем, что он есть."""
    number = processes_dao.number_of(process_id)
    process = processes_dao.load(conn, number, lock) if number else None
    if process is None or not (
            user["agency"] == process.coordinator
            or any(user["agency"] in (e["sender"], e["recipient"]) for e in process.events)
            or (user["agency"] in APPROVERS and processes_dao.ready_for_review(conn, number))
            or (include_escalation and user["agency"] == "CONTROL" and
                any(e["kind"] == "escalated" and e.get("to") == "CONTROL" for e in process.journal))):
        raise ApiError(404, "not_found", None, "Процесс не найден.")
    return process


def list_processes(user):
    with connection() as conn:
        rows = processes_dao.visible(conn, user["agency"], user["agency"] == COORDINATOR,
                                     user["agency"] in APPROVERS)
    return {"items": [{
        "process_id": processes_dao.public_id(r["id"]), "status": r["status"],
        "updated_at": r["updated_at"], "revision": r["revision"],
        # Название плана принадлежит Минфину.
        **({"plan_id": r["plan_id"], "plan_name": r["name"]}
           if user["agency"] == COORDINATOR else {})} for r in rows]}


def get_process(user, process_id):
    with snapshot(user) as conn:
        process = _visible_process(conn, user, process_id, include_escalation=True)
        current = load_plan(conn, process.plan_id)["revision"] if user["agency"] == COORDINATOR else None
        ids = processes_dao.run_ids(conn, processes_dao.number_of(process.id))
        allowed = user["agency"] in approval_service.READERS and (
            user["agency"] != "CONTROL" or processes_dao.ready_for_review(conn, processes_dao.number_of(process.id)))
        approval = approval_service.state(conn, process, user) if allowed else None
    view = process.view(user["agency"])
    asked = {e["event_id"]: e for e in view["events"]}
    shown = {
        "process_id": process.id, "plan_id": process.plan_id, "revision": process.revision,
        "status": process.status, "reason": process.reason, "agency": user["agency"],
        "busy": bool(process.queue), "started_at": process.started_at,
        "knowledge_version": process.knowledge_version,
        **({"registry_version":process.setup["registry_version"]} if "registry_version" in process.setup else {}),
        "conclusions": process.states.get(user["agency"], {}).get("projects", {}),
        "tasks": [{"request_id": task, "sender": asked[task]["sender"],
                   "type": asked[task]["type"],
                   "escalated": process.waits[task]["escalated"], **asked[task]["payload"]}
                  for task in view["tasks"]],
    }
    # Отвеченный вопрос можно исправить, пока согласование не закончено.
    if process.status not in ("superseded", "failed", *APPROVAL):
        shown["answered"] = [
            {"request_id": e["event_id"], "type": e["type"], "sender": e["sender"], "escalated": False,
             **e["payload"]} for e in view["events"]
            if e["type"] in ANSWERS and e["recipient"] == user["agency"]
            and e["event_id"] not in view["tasks"]]
    if "runs" in view:
        shown["runs"] = [_run_summary(run, ids[run["run_id"]]) for run in view["runs"]]
    if current is not None:
        shown["plan_revision"] = current  # после возврата Минфин готовит новую версию
    if approval:
        shown["approval"] = approval
        final = process.runs[-1]
        if user["agency"] in APPROVERS:
            shown["runs"] = [_run_summary(final, ids[final["run_id"]])]
        # Казначейство получает роспись только после подписи.
        if user["agency"] != "TREASURY" or process.status in ("signed", "execution"):
            shown["allocation"] = final["details"].get("allocation")
    return shown


def _run_summary(run, run_id):
    return {**{k: v for k, v in run.items() if k not in ("snapshot", "details")},
            "run_id": run_id, "number": run["run_id"]}


def get_events(user, process_id, after):
    """Своя часть журнала после курсора. Чтение ничего не запускает."""
    with snapshot() as conn:
        process = _visible_process(conn, user, process_id, include_escalation=True)
        rows = processes_dao.journal_page(conn, processes_dao.number_of(process.id), after)
    if rows is None:
        raise ApiError(422, "invalid_request", "after", "Неизвестный курсор.")
    view = process.view(user["agency"])
    mine = {row["seq"] for row in view["journal"]}
    payloads = {e["event_id"]: e["payload"] for e in view["events"]}
    items = []
    for row in rows:
        entry = row["entry"]
        if entry["seq"] not in mine:
            continue
        item = {k: v for k, v in entry.items() if k != "seq"}
        if entry["kind"] == "delivered":
            item["payload"] = payloads.get(entry["event_id"], {})
        items.append({"cursor": row["cursor"], **item})
    return {"items": items, "next": items[-1]["cursor"] if items else after,
            "status": process.status, "busy": bool(process.queue)}


def get_run(user, run_id):
    if user["agency"] != "CONTROL":  # финконтроль читает доказательства в пределах мандата
        finance_only(user)
    with connection() as conn:
        row = processes_dao.get_run(conn, run_id)
        if row and user["agency"] == "CONTROL" and not processes_dao.ready_for_review(conn, row["process_id"]):
            row = None
    if row is None:
        raise ApiError(404, "not_found", None, "Расчёт не найден.")
    return {**_run_summary(row["run"], row["id"]), "created_at": row["created_at"],
            "process_id": processes_dao.public_id(row["process_id"]),
            "snapshot": row["run"]["snapshot"], "details": row["run"]["details"]}


# ----- исполнитель -----

wake = threading.Event()


def process_one():
    """Обработать одно сообщение. False — очередь пуста или занята другими.

    Взятие и обработка — разные транзакции. Если исполнитель остановится между
    ними, сообщение вернётся в очередь после истечения аренды."""
    with connection() as conn:
        return _deliver_one(conn)


def _deliver_one(conn):
    with conn:
        delivery = processes_dao.take(conn)
    if delivery is None:
        return False
    with conn:
        process = processes_dao.load(conn, delivery["process_id"], lock=True)
        if not processes_dao.still_mine(conn, delivery):
            return True
        if delivery["attempts"] > MAX_ATTEMPTS:
            process.fail("handler_error")
            processes_dao.save(conn, process)
            return True
        if delivery["attempts"] > 1:
            process.note_redelivery(delivery["attempts"])
        if len(process.queue) > 1:
            # Отбор происходит только после последней доставки.
            process.step()
            processes_dao.save(conn, process, done=delivery["id"])
            return True
    # Снимок уже прочитан целиком. Поиск портфеля не держит ни блокировок,
    # ни открытой транзакции. При сбое аренда вернёт сообщение исполнителю.
    process.step()
    with conn:
        if processes_dao.current_step(conn, delivery, process.state_version):
            processes_dao.save(conn, process, done=delivery["id"])
    return True


def tick():
    """Просроченные ожидания: повтор запроса или передача вопроса человеку."""
    with connection() as conn:
        overdue = processes_dao.overdue(conn)
    for number in overdue:
        with connection() as conn:
            process = processes_dao.load(conn, number, lock=True)
            process.tick()
            processes_dao.save(conn, process)


def run_pending():
    # Соединение одно на серию, транзакции по-прежнему отдельные на каждое сообщение.
    with connection() as conn:
        while _deliver_one(conn):
            pass


class Worker(threading.Thread):
    """Фоновый поток сервера. Несколько серверов делят одну очередь."""

    def __init__(self, pause=1.0):
        super().__init__(name="nordgard-worker", daemon=True)
        self.pause = pause
        self._stopping = threading.Event()

    def run(self):
        while not self._stopping.is_set():
            wake.clear()
            try:
                tick()
                run_pending()
                from .state_service import tick as status_tick
                status_tick()
            except Exception as exc:  # поток обязан пережить сбой базы и обработчика
                # Текст ошибки может содержать данные ведомства, в лог идёт только тип.
                log.error("Сбой исполнителя: %s", type(exc).__name__)
            wake.wait(self.pause)

    def stop(self):
        self._stopping.set()
        wake.set()
        self.join(timeout=5)
