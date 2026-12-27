"""Сравнение версий плана и пороги, при которых выбор сменится. Ничего не записывает."""
from ..adapters.portfolio_adapter import loans
from ..agents.process import load
from ..dao import processes_dao
from ..dao.database import cursor, snapshot
from ..errors import ApiError
from ..model.comparison import compare
from ..model.sensitivity import sensitivity
from .process_service import finance_only, load_plan

INDICATORS = load("expanded_v2")["indicators"]


def _reader(user):
    if user["agency"] != "CONTROL":  # финконтроль читает доказательства, как и сами расчёты
        finance_only(user)


def compare_versions(user, plan_id, base=None, other=None):
    """По умолчанию подписанная версия сравнивается с последней, а без подписи — две последние."""
    _reader(user)
    with snapshot() as conn:
        load_plan(conn, plan_id)
        rows = {row["revision"]: row for row in processes_dao.versions(
            conn, plan_id, review_only=user["agency"] == "CONTROL")}
        if not rows:
            raise ApiError(404, "not_found", None, "План не найден.")
        with cursor(conn) as cur:
            cur.execute("SELECT revision FROM allocations WHERE plan_id = %s AND replaced_at IS NULL", (plan_id,))
            signed = (cur.fetchone() or {}).get("revision")
    ready = [number for number, row in rows.items() if row["run"]]
    shown = {"signed": signed, "versions": [_version(row) for row in rows.values()]}
    if other is None:
        other = max((n for n in ready if base is None or n > base), default=None)
    if base is None:
        earlier = [n for n in ready if other is not None and n < other]
        base = signed if signed in earlier else max(earlier, default=None)
    if base is None or other is None:
        return {**shown, "base": None, "other": None}
    for name, number in (("base", base), ("other", other)):
        if number not in ready:
            raise ApiError(422, "invalid_request", name, "У этой версии плана нет расчёта.")
    if base >= other:
        raise ApiError(422, "invalid_request", "other", "Сравнивайте раннюю версию с более поздней.")
    return {**shown, "base": base, "other": other,
            "changes": [change for n, row in rows.items() if base < n <= other for change in _changes(row)],
            **compare(rows[base]["run"], rows[other]["run"], INDICATORS)}


def compare_runs(user, run_id, other_id):
    """Два расчёта одного плана, в том числе до и после ответа ведомства в одной версии."""
    _reader(user)
    with snapshot() as conn:
        base, other = (processes_dao.get_run(conn, number) for number in (run_id, other_id))
        if base is None or other is None or (user["agency"] == "CONTROL" and
                not all(processes_dao.ready_for_review(conn, r["process_id"]) for r in (base, other))):
            raise ApiError(404, "not_found", None, "Расчёт не найден.")
        if base["plan_id"] != other["plan_id"]:
            raise ApiError(422, "invalid_request", "other_id", "Сравнивают расчёты одного плана.")
        if (base["revision"], base["id"]) >= (other["revision"], other["id"]):
            raise ApiError(422, "invalid_request", "other_id", "Сравнивайте ранний расчёт с более поздним.")
        rows = processes_dao.versions(conn, base["plan_id"], review_only=user["agency"] == "CONTROL")
    return {"base": _side(base), "other": _side(other),
            "changes": [change for row in rows if base["revision"] < row["revision"] <= other["revision"]
                        for change in _changes(row)],
            **compare(base["run"], other["run"], INDICATORS)}


def _side(row):
    return {"run_id": row["id"], "number": row["run"]["run_id"], "revision": row["revision"],
            **{k: row["run"].get(k) for k in ("chosen", "volumes", "effect", "preliminary", "gap")}}


def _version(row):
    run = row["run"]
    return {**{k: row[k] for k in ("revision", "reason", "created_at", "author", "agency", "status", "run_id")},
            "process_id": row["process_id"] and processes_dao.public_id(row["process_id"]),
            "run": run and {**{k: run.get(k) for k in (
                "chosen", "volumes", "effect", "worst_scenario", "reserve", "hours", "gap", "result")},
                "preliminary": run["preliminary"], "waiting_for": run["waiting_for"]}}


def _changes(row):
    """Правки Минфина целиком. О сведениях ведомства — только то, что оно их обновило."""
    about = {"revision": row["revision"], "agency": row["agency"]}
    if row["agency"] != "FINANCE":
        return [{**about, "kind": "facts"}]
    return [{**about, "kind": "import", "import_id": change["import_id"]} if "import_id" in change else
            {**about, "kind": "edit", **{k: change[k] for k in ("object", "field", "value")}}
            for change in row["changes"]]


def get_sensitivity(user, run_id):
    _reader(user)
    with snapshot() as conn:
        row = processes_dao.get_run(conn, run_id)
        if row is None or (user["agency"] == "CONTROL"
                           and not processes_dao.ready_for_review(conn, row["process_id"])):
            raise ApiError(404, "not_found", None, "Расчёт не найден.")
        process = processes_dao.load(conn, row["process_id"])
    found = None if row["run"]["preliminary"] else sensitivity(
        row["run"]["snapshot"], process.scenario_codes, loans=loans(process.inputs),
        scales={goal: info["scale"] for goal, info in INDICATORS.items()})
    if found is None:
        raise ApiError(409, "not_ready", None, "Пороги считают по окончательному расчёту с доказанным выбором.")
    for line in found["rows"]:  # цель называет паспорт показателя
        if line["code"] == "minimum" and line["subject"] in INDICATORS:
            line.update({k: INDICATORS[line["subject"]][k] for k in ("title", "unit")})
    return {"run_id": run_id, "revision": process.revision, **found}
