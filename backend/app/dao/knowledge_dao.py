"""DAO базы знаний: версии графа, обход с проверкой видимости, нормы."""
from datetime import date

from psycopg2.extras import Json

from ..agents.process import load
from .database import cursor

ANYONE = "*"
LIVE = "since <= %(version)s AND (until IS NULL OR %(version)s < until)"
VISIBLE = """actors && %(who)s AND purpose IN ('*', %(purpose)s)
             AND territory IN ('*', %(territory)s)
             AND (valid_from IS NULL OR valid_from <= %(at)s)
             AND (valid_until IS NULL OR %(at)s < valid_until)"""


def _scope(agency, at=None, purpose="inspection", territory=None):
    """Область задаёт сервер. Ввод с экрана не может расширить мандат."""
    region = agency if agency in ("NORTH", "SOUTH") else "NG"
    return {"at": at or date.today(), "who": [ANYONE, agency],
            "purpose": purpose, "territory": territory or region}


def versions(conn):
    with cursor(conn) as cur:
        cur.execute("SELECT number, based_on, basis, published_at FROM kg_versions ORDER BY number DESC")
        return cur.fetchall()


def latest(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT max(number) FROM kg_versions")
        return cur.fetchone()[0]


def lock_versions(conn):
    """Публикации идут по одной, чтение графа при этом не останавливается."""
    with conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(20275)")


def nodes(conn, agency, *, at=None):
    with cursor(conn) as cur:
        cur.execute(f"SELECT id, kind, title, attrs FROM kg_nodes WHERE {VISIBLE} ORDER BY kind, id",
                    _scope(agency, at))
        return cur.fetchall()


def titles(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT id, title FROM kg_nodes")
        return dict(cur.fetchall())


def all_kinds(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT id, kind FROM kg_nodes")
        return dict(cur.fetchall())


def relations(conn):
    with cursor(conn) as cur:
        cur.execute("SELECT * FROM kg_relations ORDER BY relation, from_kind, to_kind")
        return cur.fetchall()


def managed(conn, version):
    """Мандат автора на отзыв своих публикаций, в том числе будущих.

    Возвращаются только метаданные связи, созданной через согласованный черновик.
    Исходные закрытые связи и недоступные вершины сюда не попадают.
    """
    with cursor(conn) as cur:
        cur.execute(f"""WITH allowed AS (SELECT id FROM kg_nodes WHERE {VISIBLE})
                        SELECT e.id, e.from_id AS "from", e.to_id AS "to", r.title,
                               e.valid_from, e.valid_until, e.territory, e.purpose
                        FROM kg_edges e JOIN kg_drafts d ON e.since = d.published_as
                        JOIN kg_relations r USING (relation, from_kind, to_kind)
                        WHERE {LIVE} AND e.owner_code = 'FINANCE' AND e.actors && %(who)s
                          AND e.from_id IN (SELECT id FROM allowed) AND e.to_id IN (SELECT id FROM allowed)
                        ORDER BY e.id DESC""", {"version": version, **_scope("FINANCE")})
        return cur.fetchall()


def edges(conn, version, routed=False, *, agency=None, at=None, territory=None):
    """Без роли нужны все связи версии, в том числе будущие, для проверки публикации."""
    scope = _scope("ROUTER" if routed else agency, at, "process" if routed else "inspection", territory)
    if routed:
        # Общедоступность не даёт разрешения маршрутизировать событие.
        access = "AND 'ROUTER' = ANY(actors)"
    else:
        access = ""
    if agency or routed:
        access += f""" AND {VISIBLE}
                       AND from_id IN (SELECT id FROM kg_nodes WHERE {VISIBLE})
                       AND to_id IN (SELECT id FROM kg_nodes WHERE {VISIBLE})"""
    with cursor(conn) as cur:
        cur.execute(f"""SELECT id, relation, from_id AS "from", to_id AS "to", since, actors
                        FROM kg_edges WHERE {LIVE} {access}
                        ORDER BY id""", {"version": version, **scope})
        return cur.fetchall()


def around(conn, root, version, agency, depth, *, at=None):
    """Объекты не дальше depth шагов от root и связи между ними.

    Видимость узлов и связей проверяется на каждом шаге обхода, а не после него:
    через закрытую связь нельзя выйти к открытому объекту."""
    args = {"root": root, "version": version, "depth": depth, **_scope(agency, at)}
    with cursor(conn) as cur:
        cur.execute(f"""
            WITH RECURSIVE seen_nodes AS (
                SELECT id FROM kg_nodes WHERE {VISIBLE}
            ), seen_edges AS (
                SELECT from_id AS a, to_id AS b FROM kg_edges WHERE {LIVE} AND {VISIBLE}
                UNION ALL
                SELECT to_id, from_id FROM kg_edges WHERE {LIVE} AND {VISIBLE}
            ), walk (node, path) AS (
                SELECT id, ARRAY[id] FROM seen_nodes WHERE id = %(root)s
                UNION ALL
                SELECT e.b, w.path || e.b
                FROM walk w JOIN seen_edges e ON e.a = w.node JOIN seen_nodes n ON n.id = e.b
                WHERE cardinality(w.path) <= %(depth)s + 1 AND NOT e.b = ANY(w.path)
            )
            SELECT node AS id, min(cardinality(path)) - 1 AS distance FROM walk GROUP BY node""", args)
        found = {row["id"]: row["distance"] for row in cur.fetchall()}
        inside = [node for node, distance in found.items() if distance <= depth]
        cur.execute("SELECT id, kind, title, attrs FROM kg_nodes WHERE id = ANY(%s) ORDER BY kind, id",
                    (inside,))
        shown = [{**row, "distance": found[row["id"]]} for row in cur.fetchall()]
        cur.execute(f"""SELECT e.id, e.relation, e.from_id AS "from", e.to_id AS "to", e.since, e.note,
                               r.title, r.reverse_title, e.territory, e.purpose, e.owner_code, e.source,
                               e.valid_from, e.valid_until
                        FROM kg_edges e JOIN kg_relations r USING (relation, from_kind, to_kind)
                        WHERE {LIVE} AND {VISIBLE}
                          AND from_id = ANY(%(inside)s) AND to_id = ANY(%(inside)s)
                        ORDER BY e.id""", {**args, "inside": inside})
        # Обход заходит на шаг дальше показанного, поэтому знает, есть ли продолжение.
        return shown, cur.fetchall(), len(inside) == len(found)


def add_draft(conn, based_on, basis, changes, user_id):
    with conn.cursor() as cur:
        cur.execute("INSERT INTO kg_drafts (based_on, basis, changes, author_id) "
                    "VALUES (%s,%s,%s,%s) RETURNING id", (based_on, basis, Json(changes), user_id))
        return cur.fetchone()[0]


def draft(conn, draft_id):
    with cursor(conn) as cur:
        cur.execute("SELECT * FROM kg_drafts WHERE id = %s FOR UPDATE", (draft_id,))
        return cur.fetchone()


def submitted(conn):
    """Переданные на утверждение черновики, последние сверху."""
    with cursor(conn) as cur:
        cur.execute("SELECT d.*, a.name AS author, r.name AS decided_by_name FROM kg_drafts d "
                    "LEFT JOIN users a ON a.id = d.author_id LEFT JOIN users r ON r.id = d.decided_by "
                    "WHERE d.submitted_at IS NOT NULL ORDER BY d.id DESC LIMIT 20")
        return cur.fetchall()


def submit(conn, draft_id):
    with conn.cursor() as cur:
        cur.execute("UPDATE kg_drafts SET submitted_at = now() WHERE id = %s", (draft_id,))


def give_back(conn, draft_id, reason, user_id):
    with conn.cursor() as cur:
        cur.execute("UPDATE kg_drafts SET returned_reason = %s, decided_by = %s, decided_at = now() WHERE id = %s",
                    (reason, user_id, draft_id))


def publish(conn, draft_row, kinds, user_id):
    number = draft_row["based_on"] + 1
    with conn.cursor() as cur:
        cur.execute("INSERT INTO kg_versions (number, based_on, basis, author_id) VALUES (%s,%s,%s,%s)",
                    (number, draft_row["based_on"], draft_row["basis"], user_id))
        # Сначала закрываем прежнюю связь, затем открываем её с новой областью.
        for change in sorted(draft_row["changes"], key=lambda c: c["op"] != "close"):
            if change["op"] == "close":
                cur.execute("UPDATE kg_edges SET until = %s WHERE id = %s AND until IS NULL",
                            (number, change["edge_id"]))
            else:
                cur.execute(
                    """INSERT INTO kg_edges (relation, from_id, from_kind, to_id, to_kind, since,
                                             actors, note, valid_from, valid_until, territory, purpose, source)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (change["relation"], change["from"], kinds[change["from"]], change["to"],
                     kinds[change["to"]], number, change["actors"], change.get("note"),
                     change.get("valid_from"), change.get("valid_until"), change.get("territory", "*"),
                     change.get("purpose", "*"), draft_row["basis"]))
        cur.execute("UPDATE kg_drafts SET published_as = %s, decided_by = %s, decided_at = now() WHERE id = %s",
                    (number, user_id, draft_row["id"]))
    return number


def norm_versions(conn, code):
    with cursor(conn) as cur:
        cur.execute("""SELECT n.code, n.version, n.title, n.body, n.clause,
                              COALESCE(c.refs, '[]'::jsonb) || n.refs AS refs,
                              c.scope AS comparison, n.issued_by, n.effective_from
                       FROM norms n LEFT JOIN norm_comparisons c
                         ON (c.code, c.version) = (n.code, n.version) AND n.author_id IS NULL
                       WHERE n.code = %s ORDER BY n.version""", (code,))
        return cur.fetchall()


def add_norm(conn, norm, version, user_id):
    with conn.cursor() as cur:
        cur.execute(
            """INSERT INTO norms (code, version, title, body, clause, refs, issued_by, effective_from,
                                  author_id) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
               ON CONFLICT DO NOTHING""",
            (norm["code"], version, norm["title"], norm["body"], norm["clause"], Json(norm["refs"]),
             norm["issued_by"], norm["effective_from"], user_id))
        return cur.rowcount == 1


def active_rules(conn, at=None):
    """Версии правил для нового процесса. Запущенный процесс хранит собственный снимок."""
    bundle = load("rules")
    rules = {r["code"]: r for r in bundle["rules"]}
    with conn.cursor() as cur:
        cur.execute("""SELECT changes FROM rule_editions
                       WHERE state = 'approved' AND effective_from <= %s
                       ORDER BY effective_from, id""", (at or date.today(),))
        for changes, in cur:
            rules.update((r["code"], r) for r in changes)
            bundle["version"] += 1
    return {**bundle, "rules": list(rules.values())}


def editions(conn, code=None):
    with cursor(conn) as cur:
        cur.execute("""SELECT e.*, author.name AS author, reviewer.name AS reviewer, signer.name AS signer
                       FROM rule_editions e JOIN users author ON author.id = e.author_id
                       LEFT JOIN users reviewer ON reviewer.id = e.checked_by
                       LEFT JOIN users signer ON signer.id = e.decided_by
                       WHERE %s IS NULL OR e.code = %s OR e.changes @> %s
                       ORDER BY e.id DESC""", (code, code, Json([{"code": code}])))
        return cur.fetchall()


def lock_edition(conn, edition_id):
    """Два параллельных утверждения должны сравнить версии последовательно."""
    with cursor(conn) as cur:
        cur.execute("SELECT pg_advisory_xact_lock(20274)")
        cur.execute("SELECT * FROM rule_editions WHERE id = %s FOR UPDATE", (edition_id,))
        return cur.fetchone()


def add_edition(conn, code, based_on, changes, author):
    with conn.cursor() as cur:
        cur.execute("""INSERT INTO rule_editions (code, based_on, changes, author_id)
                       VALUES (%s, %s, %s, %s) RETURNING id""", (code, based_on, Json(changes), author))
        return cur.fetchone()[0]


def review_edition(conn, edition_id, reviewer):
    with conn.cursor() as cur:
        cur.execute("""UPDATE rule_editions SET state='checked', checked_by=%s, checked_at=now()
                       WHERE id=%s""", (reviewer, edition_id))


def decide_edition(conn, edition_id, user_id, effective_from=None, reason=None):
    with conn.cursor() as cur:
        cur.execute("""UPDATE rule_editions SET state=%s, decided_by=%s, decided_at=now(),
                              effective_from=%s, reason=%s WHERE id=%s""",
                    ("returned" if reason else "approved", user_id, effective_from, reason, edition_id))
