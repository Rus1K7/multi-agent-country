"""DAO исполнения: факты, отклонения и платежи. Всё только дополняется."""
from .database import cursor


def effective(alias):
    """Запись действует, пока её не исправила другая."""
    return f"NOT EXISTS (SELECT 1 FROM {{table}} n WHERE n.corrects = {alias}.id)"


def paid(conn, plan_id):
    """{код строки: {срок: сумма}} по всем росписям плана: платёж новая версия не отменяет."""
    with cursor(conn) as cur:
        cur.execute("SELECT code, due::text, sum(amount) AS amount FROM treasury_payments p WHERE plan_id = %s "
                    "AND kind = 'payment' AND " + effective("p").format(table="treasury_payments") +
                    " GROUP BY code, due HAVING sum(amount) > 0 ORDER BY code, due", (plan_id,))
        result = {}
        for row in cur.fetchall():
            result.setdefault(row["code"], {})[row["due"]] = format(row["amount"].normalize(), "f")
        return result


def flows(conn, plan_id):
    with cursor(conn) as cur:
        cur.execute("SELECT code, sum(amount) AS amount FROM treasury_payments p WHERE plan_id = %s AND kind = 'flow' "
                    "AND " + effective("p").format(table="treasury_payments") + " GROUP BY code", (plan_id,))
        return {row["code"]: row["amount"] for row in cur.fetchall()}


def payment_rows(conn, plan_id):
    with cursor(conn) as cur:
        cur.execute("SELECT p.id, p.allocation_id, p.kind, p.code, p.due, p.amount, p.paid_on, p.evidence, "
                    "p.corrects, p.created_at, u.name AS author, "
                    + effective("p").format(table="treasury_payments") + " AS effective "
                    "FROM treasury_payments p JOIN users u ON u.id = p.author_id WHERE p.plan_id = %s ORDER BY p.id DESC",
                    (plan_id,))
        return cur.fetchall()


def observations(conn, run_id):
    with cursor(conn) as cur:
        cur.execute("SELECT o.id, o.goal, o.period, o.value, o.evidence, o.corrects, o.created_at, "
                    "u.name AS author, " + effective("o").format(table="observations") + " AS effective "
                    "FROM observations o JOIN users u ON u.id = o.author_id WHERE o.run_id = %s ORDER BY o.id",
                    (run_id,))
        return cur.fetchall()


def deviations(conn, run_id):
    """Запросы причин с последним ответом. Закрывает запрос исправленный факт или новая роспись."""
    with cursor(conn) as cur:
        cur.execute(
            """SELECT d.id, d.observation_id, d.agency_code AS agency, d.level, d.shortage, d.below, d.rule_code,
                      d.explanation, d.due_on, d.created_at, o.goal, o.period, o.value,
                      a.reason, a.measure, a.responsible, a.due_on AS measure_due, a.created_at AS answered_at,
                      u.name AS answered_by,
                      CASE WHEN EXISTS (SELECT 1 FROM observations n WHERE n.corrects = o.id) THEN 'corrected'
                           WHEN a.id IS NULL AND d.due_on < current_date THEN 'overdue'
                           WHEN a.id IS NULL THEN 'open'
                           WHEN EXISTS (SELECT 1 FROM allocations l JOIN process_runs r ON r.id = o.run_id
                                        JOIN processes p ON p.id = r.process_id
                                        WHERE l.plan_id = p.plan_id AND l.signed_at > a.created_at) THEN 'replanned'
                           ELSE 'answered' END AS status
               FROM deviations d JOIN observations o ON o.id = d.observation_id
               LEFT JOIN LATERAL (SELECT * FROM deviation_answers x WHERE x.deviation_id = d.id
                                  ORDER BY x.id DESC LIMIT 1) a ON true
               LEFT JOIN users u ON u.id = a.author_id
               WHERE o.run_id = %s ORDER BY d.id DESC""", (run_id,))
        return cur.fetchall()


def annual_pairs(conn):
    """Годовые факты вместе с расчётом, чей прогноз они проверяют."""
    with cursor(conn) as cur:
        cur.execute("SELECT o.goal, o.value, r.run FROM observations o JOIN process_runs r ON r.id = o.run_id "
                    "WHERE o.period = '2027' AND " + effective("o").format(table="observations"))
        return cur.fetchall()
