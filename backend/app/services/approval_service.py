"""Утверждение плана: кто, в каком порядке и на каком основании.

Финконтроль повторяет расчёт, правительство согласует, парламент утверждает пределы,
руководитель Минфина подписывает роспись, Казначейство открывает финансирование."""
from collections import namedtuple

from psycopg2.extras import Json

from ..dao import processes_dao
from ..dao.database import connection, cursor, snapshot
from ..errors import ApiError
from ..model.control import verify
from ..model.portfolio import calculate

Step = namedtuple("Step", "code agency role before after title")
STEPS = (
    Step("control", "CONTROL", "officer", "review", "review", "проверка финконтроля"),
    Step("government", "GOVERNMENT", "signatory", "review", "government_approved", "согласование правительства"),
    Step("parliament", "PARLIAMENT", "signatory", "government_approved", "limits_approved",
         "утверждение пределов парламентом"),
    Step("signature", "FINANCE", "signatory", "limits_approved", "signed", "подпись руководителя Минфина"),
    Step("financing", "TREASURY", "officer", "signed", "execution", "открытие финансирования"),
)
READERS = ("FINANCE", "CONTROL", "GOVERNMENT", "PARLIAMENT", "TREASURY")


def step_of(user):
    return next((s for s in STEPS if (s.agency, s.role) == (user["agency"], user["role"])), None)


def decide(user, key, run_id, body):
    from .process_service import idempotent  # process_service показывает состояние утверждения

    step = step_of(user)
    if step is None:
        raise ApiError(403, "forbidden", None, "Утверждение не входит в ваши полномочия.")
    verdict, reason = body["verdict"], (body["reason"] or "").strip()
    if verdict == "returned" and step.code == "financing":
        raise ApiError(403, "forbidden", "verdict", "Подписанную роспись Казначейство только исполняет.")
    if verdict == "returned" and len(reason) < 3:
        raise ApiError(422, "reason_required", "reason", "Укажите причину возврата.")

    def work(conn):
        number = _process_of(conn, run_id)
        process = processes_dao.load(conn, number, lock=True)
        if step.code == "parliament" and process.setup["profile"] in ("state_v1","transport_v1"):
            raise ApiError(403, "chambers_required", None, "Итог формируется по решениям двух палат.")
        done = decisions(conn, number)
        _check_turn(conn, step, process, number, run_id, done)
        run, checks = process.runs[-1], []
        if verdict == "approved" and step.code == "control":
            checks = [*control_checks(process), aid_check(conn, process)]
            failed = [row for row in checks if not row["ok"]]
            if failed:
                raise ApiError(409, "control_failed", None, "Проверка не пройдена. "
                               + " ".join(row["note"] for row in failed))
        with conn.cursor() as cur:
            cur.execute("INSERT INTO decisions (process_id, run_id, step, verdict, reason, checks, author_id) "
                        "VALUES (%s,%s,%s,%s,%s,%s,%s)",
                        (number, run_id, step.code, verdict, reason or None, Json(checks), user["id"]))
            if verdict == "approved" and step.code == "signature":
                _sign(conn, cur, process, number, run_id, run, user)
            if verdict == "approved" and step.code == "financing":
                cur.execute("UPDATE allocations SET opened_by = %s, opened_at = now() "
                            "WHERE run_id = %s AND replaced_at IS NULL", (user["id"], run_id))
        process.decide(step.after if verdict == "approved" else "returned", reason or None,
                       agency=user["agency"], step=step.code, verdict=verdict, run_id=run["run_id"])
        processes_dao.save(conn, process)
        return 201, {"status": process.status, "step": step.code, "verdict": verdict}
    return idempotent(user, key, f"runs.decide:{run_id}", body, work)


def _process_of(conn, run_id):
    row = processes_dao.get_run(conn, run_id)
    if row is None:
        raise ApiError(404, "not_found", None, "Расчёт не найден.")
    return row["process_id"]


def _check_turn(conn, step, process, number, run_id, done):
    """Пропустить ступень нельзя, как и решить по устаревшему расчёту."""
    if process.status in ("superseded", "failed", "returned"):
        raise ApiError(409, "revision_conflict", None, "Этот план уже не действует. Откройте новую версию.")
    if process.queue or not process.runs or processes_dao.run_ids(conn, number)[len(process.runs)] != run_id:
        raise ApiError(409, "stale_run", None, "Появились новые сведения. Откройте последний расчёт.")
    passed = {row["step"] for row in done if row["run_id"] == run_id}
    if step.code in passed:
        raise ApiError(409, "already_decided", None, "Решение по этому расчёту уже принято.")
    waiting = next_step(process, passed)
    if waiting is None:
        raise ApiError(409, "not_ready", None, "Расчёт ещё не готов к утверждению.")
    if waiting.code != step.code:
        raise ApiError(409, "not_ready", None, f"Сначала нужна {waiting.title}."
                       if waiting.code != "government" else "Сначала нужно согласование правительства.")


def next_step(process, passed):
    """Чьего решения ждёт план. None — ждать нечего."""
    if process.status == "review":
        run = process.runs[-1] if process.runs else None
        if run is None or run["preliminary"] or run["result"] != "ok":
            return None
        return STEPS[1] if "control" in passed else STEPS[0]
    return next((s for s in STEPS[2:] if s.before == process.status), None)


def control_checks(process):
    """Повторить расчёт по подтверждённым входам и сверить его с сохранённым."""
    run = process.runs[-1]
    stored = {k: v for k, v in run["details"].items() if k not in ("payments", "allocation")}
    fresh = process.rebuild()
    again = calculate(run["snapshot"], process.scenario_codes)
    return [
        {"code": "inputs", "title": "Снимок совпадает с подтверждёнными сведениями",
         "ok": fresh == run["snapshot"], "note": "" if fresh == run["snapshot"]
         else "Снимок расчёта не совпал с входами плана и ответами ведомств."},
        {"code": "repeat", "title": "Повторный расчёт дал тот же результат", "ok": again == stored,
         "note": "" if again == stored else "Повторный расчёт дал другой результат."},
        *verify(run["snapshot"], run["details"], run["details"].get("allocation"))]


def aid_check(conn, process):
    """Новая версия плана не может забрать помощь, которую уже разрешили или выплатили."""
    from .aid_service import covered

    ok = covered(conn, process.plan_id, process.runs[-1])
    return {"code": "aid", "title": "Резерв покрывает разрешённую помощь", "ok": ok, "note": "" if ok
            else "Резерв новой версии меньше уже разрешённой или выплаченной помощи."}


def _sign(conn, cur, process, number, run_id, run, user):
    """Новая роспись вступает в силу, прежняя сохраняется в истории."""
    cur.execute("UPDATE allocations SET replaced_at = now() WHERE plan_id = %s AND replaced_at IS NULL "
                "RETURNING process_id", (process.plan_id,))
    for (previous,) in cur.fetchall():
        old = processes_dao.load(conn, previous, lock=True)
        old.supersede()
        processes_dao.save(conn, old)
    cur.execute("INSERT INTO allocations (plan_id, revision, process_id, run_id, content, signed_by) "
                "VALUES (%s,%s,%s,%s,%s,%s)", (process.plan_id, process.revision, number, run_id, Json({
                    "selected": run["chosen"], "volumes": run["volumes"], "effect": run["effect"],
                    "cost": run["details"]["cost"], "versions": run["versions"],
                    "progress": run["details"]["progress"], "service": run["details"]["service"],
                    "allocation": run["details"]["allocation"]}), user["id"]))


def has_active(conn, plan_id):
    with conn.cursor() as cur:
        cur.execute("SELECT 1 FROM allocations WHERE plan_id = %s AND replaced_at IS NULL", (plan_id,))
        return cur.fetchone() is not None


def decisions(conn, number):
    with cursor(conn) as cur:
        cur.execute("SELECT d.run_id, d.step, d.verdict, d.reason, d.checks, d.created_at, u.name AS author "
                    "FROM decisions d JOIN users u ON u.id = d.author_id WHERE d.process_id = %s ORDER BY d.id",
                    (number,))
        return cur.fetchall()


def state(conn, process, user):
    """Что показать об утверждении: пройденные ступени, чья очередь и что можно сделать."""
    number = processes_dao.number_of(process.id)
    ids, done = processes_dao.run_ids(conn, number), decisions(conn, number)
    if not process.runs:
        return None
    last = ids[len(process.runs)]
    passed = {row["step"] for row in done if row["run_id"] == last}
    waiting = None if process.queue else next_step(process, passed)
    mine = step_of(user)
    my_turn = bool(waiting and mine and waiting.code == mine.code)
    extra = {}
    if process.setup["profile"] in ("state_v1","transport_v1"):
        from .chambers import reviews
        history = reviews(conn,last)
        extra = {"chambers": history}
        if waiting and waiting.code == "parliament":
            my_turn = False
            waiting = waiting._replace(agency="SENATE" if history else "DUMA")
    return {
        **extra,
        "run_id": last,
        # Казначейство получает протокол вместе с росписью, то есть после подписи.
        "protocol": user["agency"] != "TREASURY" or any(
            row["step"] == "signature" and row["run_id"] == last for row in done),
        "next": waiting and {"step": waiting.code, "agency": waiting.agency},
        "actions": (["approved"] + (["returned"] if mine.code != "financing" else [])) if my_turn else [],
        "decisions": [{**{k: row[k] for k in ("run_id", "step", "verdict", "reason", "author")},
                       "at": row["created_at"], "current": row["run_id"] == last,
                       **({"checks": row["checks"]} if user["agency"] in ("CONTROL", "FINANCE") else {})}
                      for row in done]}


def get_checks(user, run_id):
    """Предварительная сверка для финконтроля. Ничего не записывает."""
    if user["agency"] != "CONTROL":
        raise ApiError(403, "forbidden", None, "Проверку проводит финансовый контроль.")
    with snapshot() as conn:
        number = _process_of(conn, run_id)
        if not processes_dao.ready_for_review(conn, number):
            raise ApiError(404, "not_found", None, "Расчёт не найден.")
        process = processes_dao.load(conn, number)
        if processes_dao.run_ids(conn, number)[len(process.runs)] != run_id:
            raise ApiError(409, "stale_run", None, "Появились новые сведения. Откройте последний расчёт.")
        return {"checks": [*control_checks(process), aid_check(conn, process)]}


def list_allocations(user, plan_id):
    """Росписи плана: действующая и прежние."""
    if user["agency"] not in READERS:
        raise ApiError(403, "forbidden", None, "Роспись доступна участникам бюджетного процесса.")
    with connection() as conn, cursor(conn) as cur:
        cur.execute("SELECT a.id, a.revision, a.process_id, a.run_id, a.content, a.signed_at, s.name AS signed_by, "
                    "a.opened_at, o.name AS opened_by, a.replaced_at FROM allocations a "
                    "JOIN users s ON s.id = a.signed_by LEFT JOIN users o ON o.id = a.opened_by "
                    "WHERE a.plan_id = %s ORDER BY a.id DESC", (plan_id,))
        rows = cur.fetchall()
        cur.execute("SELECT revision, reason FROM plan_revisions WHERE plan_id = %s AND reason IS NOT NULL "
                    "ORDER BY revision", (plan_id,))
        reasons = cur.fetchall()
    return {"items": [{
        **row, "process_id": processes_dao.public_id(row["process_id"]), "active": row["replaced_at"] is None,
        # Почему план корректировали после прежней подписи.
        "reasons": [r["reason"] for r in reasons if (older["revision"] if older else 0) < r["revision"]
                    <= row["revision"]]} for row, older in zip(rows, [*rows[1:], None])]}
