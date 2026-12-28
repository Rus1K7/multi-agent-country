"""База знаний: разрешённая часть графа, черновики версий и основания правил."""
from datetime import date

from ..agents import graph_check
from ..agents.knowledge import Knowledge
from ..dao import knowledge_dao
from ..dao.database import connection, snapshot
from ..errors import ApiError
from .process_service import finance_editor, finance_only, idempotent

ROUTER = "ROUTER"
MAX_DEPTH = 3


def _version(conn, version):
    latest = knowledge_dao.latest(conn)
    if version is None:
        return latest
    if not 1 <= version <= latest:
        raise ApiError(422, "invalid_request", "version", "Такой версии базы знаний нет.")
    return version


def versions(user):
    with connection() as conn:
        items = knowledge_dao.versions(conn)
    return {"latest": items[0]["number"], "items": items}


def nodes(user):
    with connection() as conn:
        return {"items": knowledge_dao.nodes(conn, user["agency"])}


def read(user, root, version, depth):
    """Объект и его окрестность. Закрытое не показывается и не упоминается."""
    if not 1 <= depth <= MAX_DEPTH:
        raise ApiError(422, "invalid_request", "depth", f"Глубина от 1 до {MAX_DEPTH}.")
    with snapshot() as conn:
        version = _version(conn, version)
        found, edges, complete = knowledge_dao.around(conn, root, version, user["agency"], depth)
    if not found:
        raise ApiError(404, "not_found", "root", "Объект не найден.")
    return {"root": root, "version": version, "nodes": found, "edges": edges, "complete": complete}


def relations(user):
    finance_only(user)
    with connection() as conn:
        return {"items": knowledge_dao.relations(conn)}


def managed(user):
    finance_editor(user)
    with snapshot(user) as conn:
        return {"items": knowledge_dao.managed(conn, knowledge_dao.latest(conn))}


# ----- изменение графа -----

def _questions(edges, titles):
    """Кого и о чём спросит следующий запуск при таком графе."""
    routed = [{**e, "since": 1, "until": None} for e in edges if ROUTER in e["actors"]]
    graph, asked = Knowledge(routed), set()
    for risk in sorted({e["from"] for e in routed if e["relation"] == "affects"}):
        for path in graph.affected(risk.split(":", 1)[1], 1):
            asked.add((path[-1], f"Гарантия по проекту {_code(path[1])}: риск «{titles[path[0]]}», "
                                 f"показатель {_code(path[2])}"))
    for project, resource, agency in graph.resources(1):
        asked.add((f"agency:{agency}", f"Готовность проекта {project}: "
                                       f"{titles['resource:' + resource].lower()}"))
    for group, first, second, agency in graph.shared_groups(1):
        asked.add((f"agency:{agency}", f"Общая группа {group} у проектов {first} и {second}"))
    return asked


def _code(node):
    return node.split(":", 1)[1]


def _validate(conn, version, changes):
    """Автор не может изменить скрытый объект, даже зная его ID."""
    titles = {n["id"]: n["title"] for n in knowledge_dao.nodes(conn, "FINANCE")}
    visible = {e["id"] for e in knowledge_dao.edges(conn, version, agency="FINANCE")}
    visible.update(e["id"] for e in knowledge_dao.managed(conn, version))
    for i, change in enumerate(changes):
        if change["op"] == "close":
            allowed = change["edge_id"] in visible
        else:
            allowed = change["from"] in titles and change["to"] in titles
        if not allowed:
            return [{"change": i, "message": "Объект или связь недоступны."}], {}, {}
    # Циклы и целостность проверяются на полном графе. Закрытая часть пути не выдаётся.
    edges, kinds = knowledge_dao.edges(conn, version), knowledge_dao.all_kinds(conn)
    errors = graph_check.check(edges, changes, kinds, knowledge_dao.relations(conn))
    for i, error in enumerate(errors):
        if any(node not in titles for node in error.get("path", ())):
            errors[i] = {"change": error["change"], "message": "Нарушена целостность графа."}
    return errors, kinds, titles


def _preview(conn, version, changes, titles):
    """Предварительный просмотр для текущей даты и общегосударственного плана."""
    visible = {e["id"] for e in knowledge_dao.edges(conn, version, agency="FINANCE")}
    visible.update(e["id"] for e in knowledge_dao.managed(conn, version))
    routed = [e for e in knowledge_dao.edges(conn, version, routed=True)
              if e["id"] in visible and e["from"] in titles and e["to"] in titles]
    today = date.today().isoformat()
    active = [c for c in changes if c["op"] == "close" or (
        c["from"] in titles and c["to"] in titles
        and c.get("purpose", "*") in ("process", "*") and c.get("territory", "*") in ("NG", "*")
        and (not c.get("valid_from") or c["valid_from"] <= today)
        and (not c.get("valid_until") or c["valid_until"] > today))]
    return _questions(routed, titles), _questions(graph_check.apply(routed, active), titles)


def create_draft(user, key, body):
    """Проверить изменения и показать последствия. Действующая версия не меняется."""
    finance_editor(user)

    def work(conn):
        latest = knowledge_dao.latest(conn)
        if body["based_on"] != latest:
            raise ApiError(409, "revision_conflict", "based_on",
                           "База знаний уже изменена. Откройте актуальную версию.")
        changes = [_change(c) for c in body["changes"]]
        errors, _, titles = _validate(conn, latest, changes)
        if errors:
            return 200, {"id": None, "errors": errors, "added": [], "removed": []}
        before, after = _preview(conn, latest, changes, titles)
        draft_id = knowledge_dao.add_draft(conn, latest, body["basis"], changes, user["id"])
        return 201, {"id": draft_id, "errors": [],
                     "added": _asked(after - before, titles), "removed": _asked(before - after, titles)}
    return idempotent(user, key, "knowledge.draft", body, work)


def _asked(rows, titles):
    return [{"agency": titles[agency], "question": text} for agency, text in sorted(rows)]


def _change(change):
    if change["op"] == "close":
        return {"op": "close", "edge_id": change["edge_id"]}
    start, end = change["from"], change["to"]
    if change["relation"] == "conflicts_with":
        start, end = sorted((start, end))
    return {"op": "add", "relation": change["relation"], "from": start, "to": end,
            "actors": [ROUTER, knowledge_dao.ANYONE if change["public"] else "FINANCE"],
            "note": change["note"], "territory": change.get("territory", "*"),
            "purpose": change.get("purpose", "*"), "valid_from": change.get("valid_from"),
            "valid_until": change.get("valid_until")}


def _approver(user):
    """Цели, веса и правила утверждает Правительство. Автор изменения — Минфин, поэтому это разные люди."""
    if (user["agency"], user["role"]) != ("GOVERNMENT", "signatory"):
        raise ApiError(403, "forbidden", None, "Изменение базы знаний утверждает Правительство.")


def _open_draft(conn, draft_id, waiting):
    """Черновик, по которому решения ещё нет. waiting — он уже передан на утверждение."""
    draft = knowledge_dao.draft(conn, draft_id)
    if draft is None or (waiting and draft["submitted_at"] is None):
        raise ApiError(404, "not_found", None, "Черновик не найден.")
    if draft["returned_reason"]:
        raise ApiError(409, "already_decided", None, "Черновик возвращён. Подготовьте новый.")
    return draft


def _check_current(conn, draft):
    """Основа не устарела, и изменения по-прежнему проходят проверку. Возвращает виды объектов."""
    if draft["based_on"] != knowledge_dao.latest(conn):
        raise ApiError(409, "revision_conflict", "based_on",
                       "Пока черновик ждал, вышла новая версия. Проверьте изменения заново.")
    errors, kinds, _ = _validate(conn, draft["based_on"], draft["changes"])
    if errors:
        raise ApiError(422, "invalid_change", None, "Черновик больше не проходит проверку.")
    return kinds


def submit(user, key, draft_id):
    """Передать проверенный черновик Правительству. Граф пока не меняется."""
    finance_editor(user)

    def work(conn):
        draft = _open_draft(conn, draft_id, waiting=False)
        if draft["published_as"] is None and draft["submitted_at"] is None:
            _check_current(conn, draft)
            knowledge_dao.submit(conn, draft_id)
        return 200, {"id": draft_id, "status": "published" if draft["published_as"] else "waiting"}
    return idempotent(user, key, f"knowledge.submit:{draft_id}", {}, work)


def publish(user, key, draft_id):
    """Новая версия графа. Начатые согласования остаются на своей версии."""
    _approver(user)

    def work(conn):
        knowledge_dao.lock_versions(conn)
        draft = _open_draft(conn, draft_id, waiting=True)
        if draft["published_as"]:
            return 200, {"version": draft["published_as"], "changed": False}
        kinds = _check_current(conn, draft)
        return 200, {"version": knowledge_dao.publish(conn, draft, kinds, user["id"]), "changed": True}
    return idempotent(user, key, f"knowledge.publish:{draft_id}", {}, work)


def give_back(user, key, draft_id, body):
    _approver(user)

    def work(conn):
        draft = _open_draft(conn, draft_id, waiting=True)
        if draft["published_as"]:
            raise ApiError(409, "already_decided", None, "Эта версия уже опубликована.")
        knowledge_dao.give_back(conn, draft_id, body["reason"].strip(), user["id"])
        return 200, {"id": draft_id, "status": "returned"}
    return idempotent(user, key, f"knowledge.return:{draft_id}", body, work)


def drafts(user):
    """Переданные черновики: что меняется и кого начнут или перестанут спрашивать."""
    if user["agency"] not in ("FINANCE", "GOVERNMENT"):
        raise ApiError(403, "forbidden", None, "Черновики видят Минфин и Правительство.")
    with snapshot() as conn:
        rows, latest = knowledge_dao.submitted(conn), knowledge_dao.latest(conn)
        titles = {r["relation"]: r["title"] for r in knowledge_dao.relations(conn)}
        # Утверждающий видит изменение целиком, поэтому названия объектов берутся без фильтра.
        names = (knowledge_dao.titles(conn) if user["agency"] == "GOVERNMENT" else
                 {n["id"]: n["title"] for n in knowledge_dao.nodes(conn, "FINANCE")})
        return {"items": [_shown_draft(conn, row, latest, titles, names) for row in rows]}


def _shown_draft(conn, row, latest, titles, names):
    edges = knowledge_dao.edges(conn, row["based_on"])
    known = {e["id"]: e for e in edges}

    def words(change):
        edge = known[change["edge_id"]] if change["op"] == "close" else change
        if edge["from"] not in names or edge["to"] not in names:
            return "Объект или связь недоступны."
        limits = [text for field, text in (
            ("valid_from", f"с {edge.get('valid_from')}"), ("valid_until", f"до {edge.get('valid_until')}"),
            ("purpose", {"process": "только расчёт", "inspection": "только справочник"}.get(edge.get("purpose"))),
            ("territory", {"NORTH": "Север", "SOUTH": "Юг", "NG": "Нордгард"}.get(edge.get("territory"))))
            if edge.get(field) not in (None, "*")]
        return (f"{'Убрать' if change['op'] == 'close' else 'Добавить'}: {_code(edge['from'])} "
                f"{titles.get(edge['relation'], edge['relation'])} {_code(edge['to'])}"
                + (" (" + ", ".join(limits) + ")" if limits else ""))
    before, after = _preview(conn, row["based_on"], row["changes"], names)
    status = ("published" if row["published_as"] else "returned" if row["returned_reason"] else
              "outdated" if row["based_on"] != latest else "waiting")
    return {**{k: row[k] for k in ("id", "based_on", "basis", "submitted_at", "decided_at", "returned_reason",
                                   "published_as", "author")},
            "decided_by": row["decided_by_name"], "status": status, "changes": [words(c) for c in row["changes"]],
            "added": _asked(after - before, names), "removed": _asked(before - after, names)}


# ----- правила и основания -----

def _day(value):
    if value is None:
        return date.today()
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ApiError(422, "invalid_request", "at", "Нужна дата ГГГГ-ММ-ДД.") from None


def _norm(conn, code, at):
    """Редакция, действовавшая на дату, и те, что вступят в силу позже."""
    found = knowledge_dao.norm_versions(conn, code)
    if not found:
        raise ApiError(404, "not_found", None, "Норма не найдена.")
    active = [n for n in found if n["effective_from"] <= at]
    return {"code": code, "at": at, "current": active[-1] if active else None,
            "upcoming": [n for n in found if n["effective_from"] > at],
            "latest_version": found[-1]["version"]}


def _rule(rule):
    return {**{k: rule[k] for k in ("code", "version", "owner", "level", "trigger", "basis",
                                    "basis_code", "math_ref", "threshold_pct") if k in rule},
            "priority": rule.get("priority", 100), "tests": rule.get("tests", []),
            "conditions": rule.get("all", []), "any_of": rule.get("any", []), "requires": rule.get("requires", []),
            "actions": [{k: a[k] for k in ("action", "field", "value", "type", "recipient",
                                                "recipient_from") if k in a}
                        for a in rule["then"]]}


def norm(user, code, at=None):
    with connection() as conn:
        card = _norm(conn, code, _day(at))
        rules = knowledge_dao.active_rules(conn, card["at"])
    return {**card, "rules": [_rule(r) for r in rules["rules"] if r["basis_code"] == code]}


def rule(user, code, at=None):
    with connection() as conn:
        day = _day(at)
        rules = knowledge_dao.active_rules(conn, day)
        found = next((r for r in rules["rules"] if r["code"] == code), None)
        if found is None:
            raise ApiError(404, "not_found", None, "Правило не найдено.")
        return {**_rule(found), "norm": _norm(conn, found["basis_code"], day)}


def add_norm_version(user, key, code, body):
    """Новая редакция вступает в силу только в будущем: прежние решения не меняют причину."""
    finance_editor(user)

    def work(conn):
        known = knowledge_dao.norm_versions(conn, code)
        if not known:
            raise ApiError(404, "not_found", None, "Норма не найдена.")
        last = known[-1]
        if last["version"] != body["version"]:
            raise ApiError(409, "revision_conflict", "version",
                           "Норма уже изменена. Откройте актуальную редакцию.")
        start = _day(body["effective_from"])
        if start <= max(date.today(), last["effective_from"]):
            raise ApiError(422, "invalid_request", "effective_from",
                           "Дата вступления должна быть позже сегодняшней и позже прежней редакции.")
        version = last["version"] + 1
        if not knowledge_dao.add_norm(conn, {**last, **body, "code": code, "effective_from": start},
                                      version, user["id"]):
            raise ApiError(409, "revision_conflict", "version",
                           "Норма уже изменена. Откройте актуальную редакцию.")
        return 201, {"code": code, "version": version, "effective_from": start.isoformat()}
    return idempotent(user, key, f"norms.add:{code}", body, work)
