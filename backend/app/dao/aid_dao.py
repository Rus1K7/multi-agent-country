"""DAO помощи: требования, разрешения и выплаты. Всё только дополняется."""
from .database import cursor
from .execution_dao import effective


def claims(conn, plan_id):
    """Действующие требования по порядку номеров."""
    with cursor(conn) as cur:
        cur.execute("SELECT c.id, c.number, c.source, c.event, c.amount, c.due::text AS due, c.evidence, c.created_at, "
                    "c.corrects FROM aid_claims c WHERE c.plan_id = %s AND "
                    + effective("c").format(table="aid_claims") + " ORDER BY c.number", (plan_id,))
        return cur.fetchall()


def authorities(conn, plan_id):
    """{номер: последнее разрешение}."""
    with cursor(conn) as cur:
        cur.execute("SELECT DISTINCT ON (number) number, amount, basis, created_at FROM aid_authorities "
                    "WHERE plan_id = %s ORDER BY number, id DESC", (plan_id,))
        return {row["number"]: row for row in cur.fetchall()}


def payments(conn, plan_id):
    """Все выплаты, последние сверху. effective — запись не исправлена."""
    with cursor(conn) as cur:
        cur.execute("SELECT p.id, p.number, p.amount, p.cash, p.paid_on, p.evidence, p.corrects, "
                    + effective("p").format(table="aid_payments") + " AS effective "
                    "FROM aid_payments p WHERE p.plan_id = %s ORDER BY p.id DESC", (plan_id,))
        return cur.fetchall()


def next_number(conn, plan_id):
    with conn.cursor() as cur:
        cur.execute("SELECT coalesce(max(number), 0) + 1 FROM aid_claims WHERE plan_id = %s", (plan_id,))
        return cur.fetchone()[0]


def insert(conn, table, **values):
    with conn.cursor() as cur:
        cur.execute(f"INSERT INTO {table} ({', '.join(values)}) VALUES ({', '.join(['%s'] * len(values))}) "
                    "RETURNING id", tuple(values.values()))
        return cur.fetchone()[0]
