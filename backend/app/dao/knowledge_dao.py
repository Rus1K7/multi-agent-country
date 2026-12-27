"""DAO базы знаний: версии графа, обход с проверкой видимости, нормы."""
from psycopg2.extras import Json

from .database import cursor

ANYONE = "*"
LIVE = "since <= %(version)s AND (until IS NULL OR %(version)s < until)"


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
        cur.execute("LOCK TABLE kg_versions IN SHARE ROW EXCLUSIVE MODE")


def nodes(conn, agency):
    with cursor(conn) as cur:
        cur.execute("SELECT id, kind, title, attrs FROM kg_nodes WHERE actors && %s ORDER BY kind, id",
                    ([ANYONE, agency],))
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


def edges(conn, version, routed=False):
    """Связи версии целиком — только для сервера, пользователю они не отдаются."""
    with cursor(conn) as cur:
        cur.execute(f"""SELECT id, relation, from_id AS "from", to_id AS "to", since, actors
                        FROM kg_edges WHERE {LIVE} AND (NOT %(routed)s OR 'ROUTER' = ANY(actors))
                        ORDER BY id""", {"version": version, "routed": routed})
        return cur.fetchall()


def around(conn, root, version, agency, depth):
    """Объекты не дальше depth шагов от root и связи между ними.

    Видимость узлов и связей проверяется на каждом шаге обхода, а не после него:
    через закрытую связь нельзя выйти к открытому объекту."""
    args = {"root": root, "version": version, "depth": depth, "who": [ANYONE, agency]}
    with cursor(conn) as cur:
        cur.execute(f"""
            WITH RECURSIVE seen_nodes AS (
                SELECT id FROM kg_nodes WHERE actors && %(who)s
            ), seen_edges AS (
                SELECT from_id AS a, to_id AS b FROM kg_edges WHERE {LIVE} AND actors && %(who)s
                UNION ALL
                SELECT to_id, from_id FROM kg_edges WHERE {LIVE} AND actors && %(who)s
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
                               r.title, r.reverse_title
                        FROM kg_edges e JOIN kg_relations r USING (relation, from_kind, to_kind)
                        WHERE {LIVE} AND actors && %(who)s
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
        for change in draft_row["changes"]:
            if change["op"] == "close":
                cur.execute("UPDATE kg_edges SET until = %s WHERE id = %s AND until IS NULL",
                            (number, change["edge_id"]))
            else:
                cur.execute(
                    """INSERT INTO kg_edges (relation, from_id, from_kind, to_id, to_kind, since,
                                             actors, note) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (change["relation"], change["from"], kinds[change["from"]], change["to"],
                     kinds[change["to"]], number, change["actors"], change.get("note")))
        cur.execute("UPDATE kg_drafts SET published_as = %s, decided_by = %s, decided_at = now() WHERE id = %s",
                    (number, user_id, draft_row["id"]))
    return number


def norm_versions(conn, code):
    with cursor(conn) as cur:
        cur.execute("SELECT code, version, title, body, clause, refs, issued_by, effective_from "
                    "FROM norms WHERE code = %s ORDER BY version", (code,))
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
