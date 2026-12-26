"""DAO планов: запись и сборка Plan из нормализованных таблиц."""
import json

from ..utils import int_value, number_to_str, now_iso, to_db_number, to_iso
from .database import connection, cursor
from .exceptions import NotFoundError, RevisionConflictError


def _date(value):
    if value is None or (isinstance(value, str) and value.strip() == ""):
        return None
    return value


def _num(value):
    return to_db_number(value)


def _num_str(value):
    result = number_to_str(value)
    return "" if result is None else result


def _date_str(value):
    if value is None:
        return ""
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


def list_plans():
    with connection() as conn:
        with cursor(conn) as cur:
            cur.execute(
                "SELECT id, name, year, revision, kind, updated_at "
                "FROM plans WHERE kind <> 'portfolio' ORDER BY updated_at DESC, id DESC"
            )
            rows = cur.fetchall()
    return {
        "items": [
            {
                "id": row["id"],
                "name": row["name"],
                "year": str(row["year"]),
                "revision": row["revision"],
                "kind": row["kind"],
                "updatedAt": to_iso(row["updated_at"]),
            }
            for row in rows
        ]
    }


def get_plan(plan_id):
    with connection() as conn:
        with cursor(conn) as cur:
            # Планы expanded_v2 открываются только через /api/v2 с проверкой роли.
            cur.execute("SELECT * FROM plans WHERE id = %s AND kind <> 'portfolio'", (plan_id,))
            plan_row = cur.fetchone()
            if not plan_row:
                return None
            return _assemble_plan(cur, plan_row)


def _assemble_plan(cur, plan_row):
    plan_id = plan_row["id"]
    cur.execute(
        "SELECT * FROM scenarios WHERE plan_id = %s ORDER BY sort_order, id",
        (plan_id,),
    )
    scenario_rows = cur.fetchall()
    scenario_ids = {}
    scenarios = []
    for row in scenario_rows:
        scenario_ids[row["code"]] = row["id"]
        cur.execute(
            "SELECT * FROM scenario_incomes WHERE scenario_id = %s ORDER BY sort_order, id",
            (row["id"],),
        )
        incomes = []
        for item in cur.fetchall():
            income = {
                "id": item["code"],
                "name": item["name"] or "",
                "kind": item["kind"],
            }
            if item["kind"] == "profit_tax":
                income["base"] = _num_str(item["base"])
                income["ratePct"] = _num_str(item["rate_pct"])
                income["collectionPct"] = _num_str(item["collection_pct"])
            else:
                income["amount"] = _num_str(item["amount"])
            if item["note"]:
                income["note"] = item["note"]
            incomes.append(income)
        scenarios.append({
            "code": row["code"],
            "label": row["label"] or "",
            "description": row["description"] or "",
            "ratePct": _num_str(row["rate_pct"]),
            "previousRatePct": _num_str(row["previous_rate_pct"]),
            "marginPp": _num_str(row["margin_pp"]),
            "reviewDate": _date_str(row["review_date"]),
            "incomes": incomes,
            "fundTransfer": _num_str(row["fund_transfer"]),
            "carryover": _num_str(row["carryover"]),
            "newLoans": _num_str(row["new_loans"]),
            "fundContribution": _num_str(row["fund_contribution"]),
            "withholding": _num_str(row["withholding"]),
            "reserve": _num_str(row["reserve"]),
            "extraAid": _num_str(row["extra_aid"]),
            "debt": _num_str(row["debt"]),
        })

    cur.execute("SELECT * FROM targets WHERE plan_id = %s ORDER BY id LIMIT 1", (plan_id,))
    target = cur.fetchone()
    if target:
        service = {
            "name": target["name"] or "",
            "unit": target["unit"] or "",
            "territory": target["territory"] or "",
            "date": _date_str(target["date"]),
            "base": _num_str(target["base"]),
            "minimum": _num_str(target["minimum"]),
            "target": _num_str(target["target"]),
            "weight": _num_str(target["weight"]),
        }
    else:
        service = {"name": "", "unit": "", "territory": "", "date": "",
                   "base": "0", "minimum": "0", "target": "0", "weight": "0"}

    cur.execute("SELECT * FROM resources WHERE plan_id = %s ORDER BY id LIMIT 1", (plan_id,))
    resource_row = cur.fetchone()
    if resource_row:
        resource = {
            "name": resource_row["name"] or "",
            "unit": resource_row["unit"] or "",
            "territory": resource_row["territory"] or "",
            "period": resource_row["period"] or "",
            "total": _num_str(resource_row["total"]),
            "committed": _num_str(resource_row["committed"]),
            "emergencyReserved": _num_str(resource_row["emergency_reserved"]),
        }
    else:
        resource = {"name": "", "unit": "", "territory": "", "period": "",
                    "total": "0", "committed": "0", "emergencyReserved": "0"}

    cur.execute(
        "SELECT * FROM projects WHERE plan_id = %s ORDER BY sort_order, id", (plan_id,)
    )
    projects = []
    for row in cur.fetchall():
        cur.execute(
            "SELECT date, share_pct FROM project_schedules WHERE project_id = %s ORDER BY date, id",
            (row["id"],),
        )
        schedule = [
            {"date": _date_str(cell["date"]), "sharePct": _num_str(cell["share_pct"])}
            for cell in cur.fetchall()
        ]
        cur.execute(
            "SELECT f.*, s.code AS scenario_code FROM forecasts f "
            "JOIN scenarios s ON s.id = f.scenario_id WHERE f.project_id = %s",
            (row["id"],),
        )
        forecasts = {}
        for forecast in cur.fetchall():
            forecasts[forecast["scenario_code"]] = {
                "date": _date_str(forecast["date"]),
                "grossBenefit": _num_str(forecast["gross_benefit"]),
                "cost": _num_str(forecast["cost"]),
                "source": forecast["source"] or "",
                "assumptions": forecast["assumptions"] or "",
            }
        projects.append({
            "id": row["id"],
            "code": row["code"],
            "name": row["name"] or "",
            "agency": row["agency"] or "",
            "program": row["program"] or "",
            "territory": row["territory"] or "",
            "executor": row["executor"] or "",
            "budgetArticle": row["budget_article"] or "",
            "fundingSource": row["funding_source"] or "",
            "schedule": schedule,
            "hours": _num_str(row["hours"]),
            "serviceIncrement": _num_str(row["service_increment"]),
            "forecasts": forecasts,
        })

    cur.execute(
        "SELECT * FROM obligations WHERE plan_id = %s ORDER BY sort_order, id", (plan_id,)
    )
    obligations = []
    for row in cur.fetchall():
        cur.execute(
            "SELECT date, amount, role FROM payments WHERE obligation_id = %s ORDER BY date, id",
            (row["id"],),
        )
        schedule = []
        requested = {}
        for payment in cur.fetchall():
            if payment["role"] == "scheduled":
                schedule.append({
                    "date": _date_str(payment["date"]),
                    "amount": _num_str(payment["amount"]),
                })
            else:
                requested[_date_str(payment["date"])] = _num_str(payment["amount"])
        obligation = {
            "id": row["code"],
            "recipient": row["recipient"] or "",
            "agency": row["agency"] or "",
            "territory": row["territory"] or "",
            "basis": row["basis"] or "",
            "volume": _num_str(row["volume"]),
            "tariff": _num_str(row["tariff"]),
            "fixed": _num_str(row["fixed"]),
            "category": row["category"],
            "paymentKind": row["payment_kind"],
            "schedule": schedule,
            "allowedDates": row["allowed_dates"] or [],
            "requested": requested,
        }
        if row["note"] is not None:
            obligation["note"] = row["note"]
        obligations.append(obligation)

    plan = {
        "id": plan_id,
        "year": str(plan_row["year"]),
        "name": plan_row["name"],
        "revision": plan_row["revision"],
        "updatedAt": to_iso(plan_row["updated_at"]),
        "kind": plan_row["kind"],
        "selectedScenarios": plan_row["selected_scenarios"] or [],
        "scenarios": scenarios,
        "service": service,
        "resource": resource,
        "projects": projects,
        "obligations": obligations,
    }

    cur.execute(
        "SELECT date, cumulative_available FROM cash WHERE plan_id = %s ORDER BY date, id",
        (plan_id,),
    )
    cash_rows = cur.fetchall()
    if cash_rows:
        plan["cash"] = {
            "dates": [_date_str(row["date"]) for row in cash_rows],
            "cumulativeAvailable": [_num_str(row["cumulative_available"]) for row in cash_rows],
        }
    return plan


def _delete_children(cur, plan_id):
    cur.execute("DELETE FROM forecasts WHERE plan_id = %s", (plan_id,))
    cur.execute(
        "DELETE FROM project_schedules WHERE project_id IN "
        "(SELECT id FROM projects WHERE plan_id = %s)", (plan_id,))
    cur.execute("DELETE FROM payments WHERE obligation_id IN "
                "(SELECT id FROM obligations WHERE plan_id = %s)", (plan_id,))
    cur.execute("DELETE FROM scenario_incomes WHERE scenario_id IN "
                "(SELECT id FROM scenarios WHERE plan_id = %s)", (plan_id,))
    cur.execute("DELETE FROM projects WHERE plan_id = %s", (plan_id,))
    cur.execute("DELETE FROM obligations WHERE plan_id = %s", (plan_id,))
    cur.execute("DELETE FROM cash WHERE plan_id = %s", (plan_id,))
    cur.execute("DELETE FROM resources WHERE plan_id = %s", (plan_id,))
    cur.execute("DELETE FROM targets WHERE plan_id = %s", (plan_id,))
    cur.execute("DELETE FROM scenarios WHERE plan_id = %s", (plan_id,))


def _write_children(cur, plan_id, plan):
    scenario_ids = {}
    for index, scenario in enumerate(plan.get("scenarios", [])):
        cur.execute(
            """INSERT INTO scenarios
               (plan_id, code, label, description, rate_pct, previous_rate_pct, margin_pp,
                review_date, fund_transfer, carryover, new_loans, fund_contribution,
                withholding, reserve, extra_aid, debt, sort_order)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
               RETURNING id""",
            (
                plan_id, scenario.get("code"), scenario.get("label"),
                scenario.get("description"), _num(scenario.get("ratePct")),
                _num(scenario.get("previousRatePct")), _num(scenario.get("marginPp")),
                _date(scenario.get("reviewDate")), _num(scenario.get("fundTransfer")),
                _num(scenario.get("carryover")), _num(scenario.get("newLoans")),
                _num(scenario.get("fundContribution")), _num(scenario.get("withholding")),
                _num(scenario.get("reserve")), _num(scenario.get("extraAid")),
                _num(scenario.get("debt")), index,
            ),
        )
        scenario_id = cur.fetchone()[0]
        scenario_ids[scenario.get("code")] = scenario_id
        for item_index, item in enumerate(scenario.get("incomes", [])):
            cur.execute(
                """INSERT INTO scenario_incomes
                   (scenario_id, code, name, kind, amount, base, rate_pct, collection_pct,
                    note, sort_order)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (
                    scenario_id, item.get("id"), item.get("name"), item.get("kind"),
                    _num(item.get("amount")), _num(item.get("base")),
                    _num(item.get("ratePct")), _num(item.get("collectionPct")),
                    item.get("note"), item_index,
                ),
            )

    cur.execute(
        """INSERT INTO targets
           (plan_id, name, unit, territory, date, base, minimum, target, weight)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            plan_id, plan.get("service", {}).get("name"), plan.get("service", {}).get("unit"),
            plan.get("service", {}).get("territory"), _date(plan.get("service", {}).get("date")),
            _num(plan.get("service", {}).get("base")), _num(plan.get("service", {}).get("minimum")),
            _num(plan.get("service", {}).get("target")), _num(plan.get("service", {}).get("weight")),
        ),
    )

    resource = plan.get("resource", {})
    cur.execute(
        """INSERT INTO resources
           (plan_id, name, unit, territory, period, total, committed, emergency_reserved)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            plan_id, resource.get("name"), resource.get("unit"), resource.get("territory"),
            resource.get("period"), _num(resource.get("total")), _num(resource.get("committed")),
            _num(resource.get("emergencyReserved")),
        ),
    )

    for project_index, project in enumerate(plan.get("projects", [])):
        cur.execute(
            """INSERT INTO projects
               (plan_id, code, name, agency, program, territory, executor, budget_article,
                funding_source, hours, service_increment, sort_order)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
            (
                plan_id, project.get("code"), project.get("name"), project.get("agency"),
                project.get("program"), project.get("territory"), project.get("executor"),
                project.get("budgetArticle"), project.get("fundingSource"),
                _num(project.get("hours")), _num(project.get("serviceIncrement")),
                project_index,
            ),
        )
        project_id = cur.fetchone()[0]
        for cell in project.get("schedule", []):
            cur.execute(
                "INSERT INTO project_schedules (project_id, date, share_pct) VALUES (%s,%s,%s)",
                (project_id, _date(cell.get("date")), _num(cell.get("sharePct"))),
            )
        for scenario_code, forecast in project.get("forecasts", {}).items():
            scenario_id = scenario_ids.get(scenario_code)
            if scenario_id is None:
                continue
            cur.execute(
                """INSERT INTO forecasts
                   (plan_id, project_id, scenario_id, date, cost, gross_benefit, source, assumptions)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                (
                    plan_id, project_id, scenario_id, _date(forecast.get("date")),
                    _num(forecast.get("cost")), _num(forecast.get("grossBenefit")),
                    forecast.get("source"), forecast.get("assumptions"),
                ),
            )

    for obligation_index, obligation in enumerate(plan.get("obligations", [])):
        cur.execute(
            """INSERT INTO obligations
               (plan_id, code, recipient, agency, territory, basis, volume, tariff, fixed,
                category, payment_kind, allowed_dates, note, sort_order)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s,%s) RETURNING id""",
            (
                plan_id, obligation.get("id"), obligation.get("recipient"),
                obligation.get("agency"), obligation.get("territory"), obligation.get("basis"),
                _num(obligation.get("volume")), _num(obligation.get("tariff")),
                _num(obligation.get("fixed")), obligation.get("category", "current"),
                obligation.get("paymentKind", "fixed"),
                json.dumps(obligation.get("allowedDates") or [], ensure_ascii=False),
                obligation.get("note"), obligation_index,
            ),
        )
        obligation_id = cur.fetchone()[0]
        for cell in obligation.get("schedule", []):
            cur.execute(
                """INSERT INTO payments (obligation_id, date, amount, role)
                   VALUES (%s,%s,%s,'scheduled')
                   ON CONFLICT (obligation_id, date, role)
                   DO UPDATE SET amount = EXCLUDED.amount""",
                (obligation_id, _date(cell.get("date")), _num(cell.get("amount"))),
            )
        for cell_date, amount in (obligation.get("requested") or {}).items():
            cur.execute(
                """INSERT INTO payments (obligation_id, date, amount, role)
                   VALUES (%s,%s,%s,'requested')
                   ON CONFLICT (obligation_id, date, role)
                   DO UPDATE SET amount = EXCLUDED.amount""",
                (obligation_id, _date(cell_date), _num(amount)),
            )

    cash = plan.get("cash")
    if plan.get("kind") == "cash" and isinstance(cash, dict):
        dates = cash.get("dates", [])
        available = cash.get("cumulativeAvailable", [])
        selected = plan.get("selectedScenarios") or []
        scenario_code = selected[0] if selected else (plan.get("scenarios") or [{}])[0].get("code")
        scenario_id = scenario_ids.get(scenario_code)
        for index, date_value in enumerate(dates):
            amount = available[index] if index < len(available) else None
            cur.execute(
                """INSERT INTO cash (plan_id, scenario_id, date, territory, cumulative_available)
                   VALUES (%s,%s,%s,'Все территории',%s)
                   ON CONFLICT (plan_id, scenario_id, date, territory)
                   DO UPDATE SET cumulative_available = EXCLUDED.cumulative_available""",
                (plan_id, scenario_id, _date(date_value), _num(amount)),
            )


def insert_plan(plan):
    with connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """INSERT INTO plans (year, name, kind, revision, selected_scenarios, updated_at)
                   VALUES (%s,%s,%s,%s,%s::jsonb, now()) RETURNING id""",
                (
                    int_value(plan.get("year")), plan.get("name"), plan.get("kind"),
                    int(plan.get("revision", 1)),
                    json.dumps(plan.get("selectedScenarios") or [], ensure_ascii=False),
                ),
            )
            plan_id = cur.fetchone()[0]
            _write_children(cur, plan_id, plan)
    return plan_id


def update_plan(plan_id, plan, expected_revision):
    with connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT revision FROM plans WHERE id = %s AND kind <> 'portfolio' "
                        "FOR UPDATE", (plan_id,))
            row = cur.fetchone()
            if not row:
                raise NotFoundError("План не найден.")
            if row[0] != int(expected_revision):
                raise RevisionConflictError(
                    "Версия плана устарела. Загрузите актуальные данные и повторите правку."
                )
            _delete_children(cur, plan_id)
            cur.execute(
                """UPDATE plans
                   SET year = %s, name = %s, kind = %s, selected_scenarios = %s::jsonb,
                       revision = revision + 1, updated_at = now()
                   WHERE id = %s RETURNING revision""",
                (
                    int_value(plan.get("year")), plan.get("name"), plan.get("kind"),
                    json.dumps(plan.get("selectedScenarios") or [], ensure_ascii=False),
                    plan_id,
                ),
            )
            new_revision = cur.fetchone()[0]
            _write_children(cur, plan_id, plan)
    return new_revision
