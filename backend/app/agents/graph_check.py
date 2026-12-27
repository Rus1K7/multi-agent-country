"""Проверка изменений графа до публикации. Без базы: на вход идут связи и справочники."""

# Без этой связи объект никому не адресован: вопрос по нему некому задать.
OWNER = {"kpi": ("owned_by", "ответственного"), "project": ("proposed_by", "заявителя"),
         "resource": ("managed_by", "распорядителя"), "source": ("controlled_by", "контролёра")}


def apply(edges, changes):
    """Связи новой версии. Неверные изменения пропускаются, о них сообщит check."""
    closed = {c["edge_id"] for c in changes if c["op"] == "close"}
    added = [{"id": None, **{k: c[k] for k in ("relation", "from", "to", "actors")}}
             for c in changes if c["op"] == "add"]
    return [e for e in edges if e["id"] not in closed] + added


def check(edges, changes, kinds, relations):
    """Список ошибок [{"change": номер или None, "message": ...}]."""
    errors = []
    allowed = {(r["relation"], r["from_kind"], r["to_kind"]) for r in relations}
    closed = {c["edge_id"] for c in changes if c["op"] == "close"}
    active = {(e["relation"], e["from"], e["to"]) for e in edges if e["id"] not in closed}
    known = {e["id"] for e in edges}
    for i, change in enumerate(changes):
        def fail(message):
            errors.append({"change": i, "message": message})
        if change["op"] == "close":
            if change["edge_id"] not in known:
                fail("Такой действующей связи нет.")
            known.discard(change["edge_id"])
            continue
        if (change.get("valid_from") and change.get("valid_until")
                and change["valid_until"] <= change["valid_from"]):
            fail("Конец действия связи должен быть позже начала.")
        start, end = change["from"], change["to"]
        if start not in kinds or end not in kinds:
            fail("Объекта нет в базе знаний.")
        elif start == end:
            fail("Объект не может быть связан сам с собой.")
        elif (change["relation"], kinds[start], kinds[end]) not in allowed:
            fail("Эта связь не соединяет такие объекты.")
        elif (change["relation"], start, end) in active:
            fail("Такая связь уже есть.")
        active.add((change["relation"], start, end))
    if errors:
        return errors

    result = apply(edges, changes)
    for relation in sorted({r["relation"] for r in relations if r["acyclic"]}):
        path = _cycle([(e["from"], e["to"]) for e in result if e["relation"] == relation])
        if path:
            errors.append({"change": None, "message": "Проекты ждут друг друга по кругу: "
                           + " → ".join(node.split(":", 1)[1] for node in path) + ".", "path": path})
    linked = {e["from"] for e in result} | {e["to"] for e in result}
    for node in sorted(linked):
        relation, who = OWNER.get(kinds[node], (None, None))
        if relation and not any(e["relation"] == relation and e["from"] == node for e in result):
            errors.append({"change": None, "message": f"{node.split(':', 1)[1]} останется без {who}.",
                           "path": [node]})
    return errors


def _cycle(pairs):
    """Путь первого найденного цикла или None."""
    following = {}
    for start, end in pairs:
        following.setdefault(start, []).append(end)
    done = set()
    for root in sorted(following):
        stack = [(root, iter(following.get(root, ())))]
        path = [root]
        while stack:
            node, rest = stack[-1]
            step = next(rest, None)
            if step is None:
                done.add(node)
                stack.pop()
                path.pop()
            elif step in path:
                return path[path.index(step):] + [step]
            elif step not in done:
                stack.append((step, iter(following.get(step, ()))))
                path.append(step)
    return None
