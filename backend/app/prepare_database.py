"""Однократная подготовка БД владельцем. Рабочий API получает только свой пароль."""
import os

from psycopg2 import sql

from .config import demo_password
from .dao.database import connection
from .dao.migrations import migrate
from .services.auth_service import ensure_demo_users


def grant_runtime(cur, role):
    """Только чтение справочников и необходимые операции с рабочими данными."""
    target = sql.Identifier(role)

    def grant(statement):
        cur.execute(sql.SQL(statement).format(target))

    grant("GRANT USAGE ON SCHEMA public TO {}")
    grant("GRANT SELECT ON archived_receipts, monitor_history TO {}")
    # Справочники и журнал доступны только для тех операций, которые выполняет API.
    # Новые или чужие таблицы в public по умолчанию не получают разрешений.
    grant("""GRANT SELECT ON users, agencies, kg_nodes, kg_relations, rules, shared_risk_summary,
             norm_comparisons, org_versions, org_profiles, org_structure, exchange_routes,
             exchange_grants, current_summaries TO {}""")
    grant("""GRANT SELECT, INSERT ON decisions, facts, runs, indicator_passports, indicator_values,
             kg_versions, norms, observations, treasury_payments, deviation_answers, aid_authorities,
             aid_claims, aid_payments, process_runs, process_facts, process_events, process_journal,
             plan_revisions, risks, goal_weight_versions, carryover_versions, chamber_reviews,
             country_priorities, status_reports TO {}""")
    grant("""GRANT SELECT, INSERT, UPDATE ON plans, processes, imports, idempotency_keys, allocations,
             kg_edges, kg_drafts, rule_editions, deliveries, agent_states, deviations, status_requests, agency_monitor TO {}""")
    grant("GRANT SELECT, INSERT, DELETE ON sessions, process_waits TO {}")
    # Старые планы читаем в исходном виде. Новые редакции пишем только в plan_revisions.
    grant("""REVOKE INSERT, UPDATE, DELETE ON forecasts, scenarios, scenario_incomes, obligations,
             projects, resources, project_schedules, targets, cash, payments FROM {}""")
    grant("""GRANT SELECT ON forecasts, scenarios, scenario_incomes, obligations, projects,
             resources, project_schedules, targets, cash, payments TO {}""")
    # Только последовательности, принадлежащие разрешённым для записи таблицам.
    cur.execute("""SELECT seq.relname FROM pg_class seq JOIN pg_depend d ON d.objid = seq.oid
                   JOIN pg_class t ON d.refobjid = t.oid
                   WHERE seq.relkind = 'S' AND seq.relnamespace = 'public'::regnamespace
                   AND d.classid='pg_class'::regclass AND d.refclassid='pg_class'::regclass
                   AND d.deptype IN ('a', 'i') AND has_table_privilege(%s, t.oid, 'INSERT')""", (role,))
    for (name,) in cur.fetchall():
        cur.execute(sql.SQL("GRANT USAGE ON SEQUENCE {} TO {}").format(sql.Identifier(name), target))


def prepare():
    password = os.environ["APP_PASSWORD"]
    role = "nordgard_app"
    if not password:
        raise ValueError("APP_PASSWORD обязателен")
    migrate()
    if demo_password():
        ensure_demo_users(demo_password())
    with connection() as conn, conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(20272)")
        cur.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (role,))
        if not cur.fetchone():
            cur.execute("CREATE ROLE nordgard_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS")
        else:
            verify_role(cur, role)
        cur.execute("ALTER ROLE nordgard_app PASSWORD %s", (password,))
        grant_runtime(cur, role)


def verify_role(cur, role):
    cur.execute("""SELECT 1 FROM pg_roles r WHERE rolname = %s AND rolcanlogin AND NOT
                   (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR
                    EXISTS (SELECT FROM pg_class WHERE relowner = r.oid) OR
                    EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid) OR
                    has_schema_privilege(r.oid, 'public', 'CREATE'))""", (role,))
    if cur.fetchone() is None:
        raise RuntimeError("Нужна отдельная роль API без владения таблицами и обхода правил.")


def check_runtime():
    with connection() as conn, conn.cursor() as cur:
        cur.execute("SELECT current_user")
        verify_role(cur, cur.fetchone()[0])
        cur.execute("SELECT count(*) FROM goal_weight_versions")


if __name__ == "__main__":
    prepare()
