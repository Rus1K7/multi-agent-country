"""DAO процессов: восстановить Process, сохранить изменения, взять сообщение из очереди."""
from psycopg2.extras import Json

from ..adapters.portfolio_adapter import with_budget
from ..agents.process import Process, load as load_data
from . import execution_dao, knowledge_dao
from .database import cursor

ACTIVE = ("created", "collecting", "waiting", "calculating", "review")
# Новая версия плана останавливает и то, что ещё не подписано.
UNSIGNED = (*ACTIVE, "government_approved", "limits_approved")
ON_APPROVAL = ("review", "government_approved", "limits_approved", "signed", "execution", "returned")
REVIEW_ACCESS = """(p.status = ANY(%s) OR EXISTS (SELECT 1 FROM decisions d WHERE d.process_id = p.id)
                    OR (p.status = 'superseded' AND EXISTS (SELECT 1 FROM process_runs previous
                        WHERE previous.process_id = p.id AND previous.run->>'status' = 'review')))"""
LEASE_SECONDS = 30


def public_id(number):
    return f"p{number}"


def number_of(process_id):
    """Номер из ссылки вида p17 или None."""
    digits = str(process_id)[1:]
    return int(digits) if str(process_id)[:1] == "p" and digits.isdecimal() and len(digits) < 19 else None


def create(conn, plan, scenario_codes, knowledge_version, user_id):
    with conn.cursor() as cur:
        cur.execute("SELECT nextval(pg_get_serial_sequence('processes', 'id'))")
        number = cur.fetchone()[0]
        # Процесс хранит свою копию связей: публикация новой версии его не изменит.
        edges = knowledge_dao.edges(conn, knowledge_version, routed=True)
        rules = knowledge_dao.active_rules(conn)
        if plan["profile"] == "transport_v1":
            from ..agents.transport import profile
            try:
                options = profile(base_edges=edges, base_rules=rules, graph_version=knowledge_version)
            except StopIteration:
                from ..errors import ApiError
                raise ApiError(422, "invalid_request", "knowledge_version",
                               "В выбранной версии графа нет поставщика мастерской проекта C.") from None
        else:
            options = dict(setup={**load_data(plan["profile"]), "edges": edges}, rules=rules)
        if plan["profile"] in ("state_v1","transport_v1"):
            cur.execute("SELECT version FROM org_versions WHERE active")
            options["setup"]["registry_version"] = cur.fetchone()[0]
        options["setup"].update(facts=plan["facts"], executed=execution_dao.paid(conn, plan["id"]))
        process = Process(public_id(number), plan["id"], plan["revision"], **options,
                          scenario_codes=scenario_codes, knowledge_version=knowledge_version,
                          inputs=plan["inputs"], auto=False)
        config = {"setup": {**process.setup, "facts": []}, "rules": process.rules,
                  "policies": process.policies}
        cur.execute(
            """INSERT INTO processes (id, plan_id, revision, scenario_codes, knowledge_version,
                                      config, status, cursor, author_id)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (number, plan["id"], plan["revision"], Json(process.scenario_codes),
             knowledge_version, Json(config), process.status, Json({}), user_id))
    return process


def load(conn, number, lock=False):
    """Process в том виде, в каком его сохранили, или None."""
    with cursor(conn) as cur:
        cur.execute("SELECT p.*, r.inputs FROM processes p JOIN plan_revisions r "
                    "USING (plan_id, revision) WHERE p.id = %s" + (" FOR UPDATE OF p" if lock else ""),
                    (number,))
        row = cur.fetchone()
        if row is None:
            return None

        def rows(sql):
            cur.execute(sql, (number,))
            return cur.fetchall()

        process = Process(public_id(number), row["plan_id"], row["revision"],
                          scenario_codes=row["scenario_codes"],
                          knowledge_version=row["knowledge_version"],
                          # Те же входы, с которыми процесс создан: без этого план прежней
                          # версии потерял бы баланс при первом чтении.
                          inputs=with_budget(row["inputs"]),
                          auto=False, _private_snapshot=True, **row["config"])
        process.state_version = row["state_version"]
        state = row["cursor"]
        process.status, process.reason = row["status"], row["reason"]
        # До этапа 2 хранились только коды проектов, которым нужен медицинский допуск.
        process.required = [need if isinstance(need, dict) else {"kind": "admission", "subject": need}
                            for need in state.get("required", [])]
        process.paths = state.get("paths", {})
        process.confirmations = state.get("confirmations", [])
        process.started_at = row["created_at"]
        process.fact_version = state.get("fact_version", 1)
        process.issued, process.hops = state.get("issued", 0), state.get("hops", 0)
        process.recalculate = state.get("recalculate", False)
        process.applied = {(a, r): v for a, r, v in state.get("applied", [])}
        process.facts = [r["fact"] for r in rows(
            "SELECT fact FROM process_facts WHERE process_id = %s ORDER BY seq")]
        process.states = {r["agency_code"]: r["state"] for r in rows(
            "SELECT agency_code, state FROM agent_states WHERE process_id = %s")}
        # Десериализованные данные принадлежат только этому процессу.
        # При сохранении пропускаем неизменные состояния, как и в условии SQL ниже.
        process.stored_steps = {name:s["step"] for name,s in process.states.items()}
        process.events = [r["event"] for r in rows(
            "SELECT event FROM process_events WHERE process_id = %s ORDER BY seq")]
        process.journal = [r["entry"] for r in rows(
            "SELECT entry FROM process_journal WHERE process_id = %s ORDER BY seq")]
        process.runs = [r["run"] for r in rows(
            "SELECT run FROM process_runs WHERE process_id = %s ORDER BY number")]
        process.waits = {r["request_id"]: {k: r[k] for k in ("deadline", "attempt", "escalated")}
                         for r in rows("SELECT * FROM process_waits WHERE process_id = %s")}
        process.queue.extend({"id": r["id"], "event": r["event"]} for r in rows(
            "SELECT id, event FROM deliveries WHERE process_id = %s "
            "AND status IN ('queued', 'processing') ORDER BY id"))
        return process


def save(conn, process, done=None):
    """Записать всё, что изменилось. Журнал, факты, события и расчёты только дополняются.

    done — номер доставки, которую обработал этот шаг."""
    number = number_of(process.id)
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE processes SET status = %s, reason = %s, cursor = %s, updated_at = now() "
            "WHERE id = %s",
            (process.status, process.reason, Json({
                "required": process.required, "confirmations": process.confirmations, "paths": process.paths, "fact_version": process.fact_version,
                "issued": process.issued, "hops": process.hops,
                "recalculate": process.recalculate,
                "applied": [[a, r, v] for (a, r), v in process.applied.items()]}), number))

        def append(table, column, items, extra=(), values=lambda item: ()):
            cur.execute(f"SELECT count(*) FROM {table} WHERE process_id = %s", (number,))
            stored = cur.fetchone()[0]
            columns = ", ".join(("process_id", "seq" if table != "process_runs" else "number",
                                 column, *extra))
            marks = ", ".join(["%s"] * (3 + len(extra)))
            for seq, item in enumerate(items[stored:], stored + 1):
                cur.execute(f"INSERT INTO {table} ({columns}) VALUES ({marks})",
                            (number, seq, Json(item), *values(item)))

        append("process_facts", "fact", process.facts, ("owner_code",), lambda f: (f["owner"],))
        append("process_events", "event", process.events, ("event_id", "sender", "recipient"),
               lambda e: (e["event_id"], e["sender"], e["recipient"]))
        append("process_journal", "entry", process.journal)
        append("process_runs", "run", process.runs)

        for agency, state in process.states.items():
            if getattr(process, "stored_steps", {}).get(agency) == state["step"]:
                continue
            cur.execute(
                """INSERT INTO agent_states (process_id, agency_code, step, state)
                   VALUES (%s,%s,%s,%s)
                   ON CONFLICT (process_id, agency_code) DO UPDATE
                   SET step = EXCLUDED.step, state = EXCLUDED.state, updated_at = now()
                   WHERE agent_states.step <> EXCLUDED.step""",
                (number, agency, state["step"], Json(state)))

        cur.execute("DELETE FROM process_waits WHERE process_id = %s", (number,))
        for request_id, wait in process.waits.items():
            cur.execute("INSERT INTO process_waits VALUES (%s,%s,%s,%s,%s)",
                        (number, request_id, wait["deadline"], wait["attempt"], wait["escalated"]))

        if done is not None:
            cur.execute("UPDATE deliveries SET status = 'done', finished_at = now(), "
                        "lease_until = NULL WHERE id = %s", (done,))
        kept = [item["id"] for item in process.queue if item["id"] is not None]
        cur.execute("UPDATE deliveries SET status = 'cancelled', finished_at = now() "
                    "WHERE process_id = %s AND status IN ('queued', 'processing') "
                    "AND NOT id = ANY(%s)", (number, kept))
        for item in process.queue:
            if item["id"] is None:
                cur.execute("INSERT INTO deliveries (process_id, event) VALUES (%s,%s) RETURNING id",
                            (number, Json(item["event"])))
                item["id"] = cur.fetchone()[0]


def take(conn):
    """Взять следующее сообщение в аренду. Внутри процесса порядок сохраняется."""
    with cursor(conn) as cur:
        cur.execute(
            """UPDATE deliveries SET status = 'processing', attempts = attempts + 1,
                      lease_until = now() + make_interval(secs => %s)
               WHERE id = (
                   SELECT d.id FROM deliveries d
                   WHERE (d.status = 'queued' OR (d.status = 'processing' AND d.lease_until < now()))
                     AND NOT EXISTS (SELECT 1 FROM deliveries e
                                     WHERE e.process_id = d.process_id AND e.id < d.id
                                       AND e.status IN ('queued', 'processing'))
                   ORDER BY d.id FOR UPDATE SKIP LOCKED LIMIT 1)
               RETURNING id, process_id, attempts""", (LEASE_SECONDS,))
        return cur.fetchone()


def still_mine(conn, delivery):
    """Аренда могла истечь, и сообщение взял другой исполнитель."""
    with conn.cursor() as cur:
        cur.execute("SELECT 1 FROM deliveries WHERE id = %s AND status = 'processing' "
                    "AND attempts = %s", (delivery["id"], delivery["attempts"]))
        return cur.fetchone() is not None


def current_step(conn, delivery, version):
    """Запись возможна только для того же состояния и той же попытки доставки."""
    with conn.cursor() as cur:
        cur.execute("SELECT state_version FROM processes WHERE id = %s FOR UPDATE",
                    (delivery["process_id"],))
        current = cur.fetchone()
        cur.execute("SELECT 1 FROM deliveries WHERE id = %s AND status = 'processing' "
                    "AND attempts = %s FOR UPDATE", (delivery["id"], delivery["attempts"]))
        if not cur.fetchone():
            return False  # отменено либо уже обрабатывается другой попыткой
        if current == (version,):
            return True
        # Пришёл ответ или изменились условия. Пересчитать с актуальными данными.
        cur.execute("UPDATE deliveries SET status = 'queued', lease_until = NULL "
                    "WHERE id = %s", (delivery["id"],))
        return False


def overdue(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT DISTINCT w.process_id FROM process_waits w "
                    "JOIN processes p ON p.id = w.process_id "
                    "WHERE w.deadline <= now() AND NOT w.escalated AND p.status = ANY(%s)",
                    (list(ACTIVE),))
        return [row[0] for row in cur.fetchall()]


def active_for_plan(conn, plan_id):
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM processes WHERE plan_id = %s AND status = ANY(%s) ORDER BY id",
                    (plan_id, list(UNSIGNED)))
        return [row[0] for row in cur.fetchall()]


def visible(conn, agency, coordinator, approver=False):
    """Координатор видит все процессы, утверждающие — дошедшие до проверки, остальные — свои."""
    with cursor(conn) as cur:
        cur.execute(
            f"""SELECT p.id, p.plan_id, p.revision, p.status, p.updated_at, plans.name
               FROM processes p JOIN plans ON plans.id = p.plan_id
               WHERE %s OR EXISTS (SELECT 1 FROM process_events e WHERE e.process_id = p.id
                                   AND %s IN (e.sender, e.recipient))
                     OR (%s = 'CONTROL' AND EXISTS (
                         SELECT 1 FROM process_journal j WHERE j.process_id = p.id
                         AND j.entry->>'kind' = 'escalated' AND j.entry->>'to' = 'CONTROL'))
                     OR (%s AND {REVIEW_ACCESS})
               ORDER BY p.id DESC LIMIT 50""", (coordinator, agency, agency, approver, list(ON_APPROVAL)))
        return cur.fetchall()


def ready_for_review(conn, number):
    """Мандат на расчёт не выдаётся одним лишь сообщением о конфликте правил."""
    with conn.cursor() as cur:
        cur.execute(f"SELECT 1 FROM processes p WHERE p.id = %s AND {REVIEW_ACCESS}",
                    (number, list(ON_APPROVAL)))
        return cur.fetchone() is not None


def journal_page(conn, number, after):
    """Строки журнала после курсора. None — такого курсора в этом процессе нет."""
    with cursor(conn) as cur:
        start = 0
        if after:
            cur.execute("SELECT seq FROM process_journal WHERE process_id = %s "
                        "AND cursor::text = %s", (number, after))
            row = cur.fetchone()
            if row is None:
                return None
            start = row["seq"]
        cur.execute("SELECT cursor::text AS cursor, entry FROM process_journal "
                    "WHERE process_id = %s AND seq > %s ORDER BY seq", (number, start))
        return cur.fetchall()


def run_ids(conn, number):
    with conn.cursor() as cur:
        cur.execute("SELECT number, id FROM process_runs WHERE process_id = %s", (number,))
        return dict(cur.fetchall())


def versions(conn, plan_id, review_only=False):
    """Версии плана от первой к последней и последний расчёт каждой. Без расчёта run_id пустой."""
    with cursor(conn) as cur:
        cur.execute(
            f"""SELECT r.revision, r.reason, r.changes, r.created_at, u.name AS author, u.agency_code AS agency,
                      p.id AS process_id, p.status, last.id AS run_id, last.run
               FROM plan_revisions r LEFT JOIN users u ON u.id = r.author_id
               LEFT JOIN processes p ON p.plan_id = r.plan_id AND p.revision = r.revision
               LEFT JOIN LATERAL (SELECT id, run FROM process_runs WHERE process_id = p.id
                                  ORDER BY number DESC LIMIT 1) last ON true
               WHERE r.plan_id = %s AND (NOT %s OR {REVIEW_ACCESS}) ORDER BY r.revision""",
            (plan_id, review_only, list(ON_APPROVAL)))
        return cur.fetchall()


def get_run(conn, run_id):
    with cursor(conn) as cur:
        cur.execute("SELECT r.id, r.process_id, r.run, r.created_at, p.plan_id, p.revision FROM process_runs r "
                    "JOIN processes p ON p.id = r.process_id WHERE r.id = %s", (run_id,))
        return cur.fetchone()
