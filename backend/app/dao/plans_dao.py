"""Версии черновиков калькулятора. Старые таблицы читаем без перезаписи."""
from psycopg2.extras import Json

from ..utils import int_value, number_to_str, to_iso
from .database import connection, cursor
from .exceptions import NotFoundError, RevisionConflictError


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


def get_plan(plan_id, revision=None):
    with connection(readonly=True) as conn:
        with cursor(conn) as cur:
            # Планы expanded_v2 открываются только через /api/v2 с проверкой роли.
            cur.execute("SELECT * FROM plans WHERE id = %s AND kind <> 'portfolio'", (plan_id,))
            plan_row = cur.fetchone()
            if not plan_row:
                return None
            wanted = plan_row["revision"] if revision is None else revision
            version = _revision(cur, plan_id, wanted)
            if version is not None or wanted != plan_row["revision"]:
                return version
            return _assemble_plan(cur, plan_row)


def _revision(cur, plan_id, revision):
    cur.execute("SELECT inputs, created_at FROM plan_revisions WHERE plan_id = %s AND revision = %s "
                "AND profile = 'legacy_v1'", (plan_id, revision))
    row = cur.fetchone()
    if row is None:
        return None
    return {**row["inputs"], "id": plan_id, "revision": revision, "updatedAt": to_iso(row["created_at"])}


def _assemble_plan(cur, plan_row):
    plan_id = plan_row["id"]
    cur.execute(
        "SELECT * FROM scenarios WHERE plan_id = %s ORDER BY sort_order, id",
        (plan_id,),
    )
    scenario_rows = cur.fetchall()
    scenarios = []
    for row in scenario_rows:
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

    cur.execute("SELECT * FROM targets WHERE plan_id = %s ORDER BY id", (plan_id,))
    services = [{
        "name": row["name"] or "", "unit": row["unit"] or "", "territory": row["territory"] or "",
        "date": _date_str(row["date"]), "base": _num_str(row["base"]), "minimum": _num_str(row["minimum"]),
        "target": _num_str(row["target"]), "weight": _num_str(row["weight"]),
    } for row in cur.fetchall()]

    cur.execute("SELECT * FROM resources WHERE plan_id = %s ORDER BY id", (plan_id,))
    resources = [{
        "name": row["name"] or "", "unit": row["unit"] or "", "territory": row["territory"] or "",
        "period": row["period"] or "", "total": _num_str(row["total"]),
        "committed": _num_str(row["committed"]), "emergencyUsed": _num_str(row.get("emergency_used", 0)),
        "emergencyReserved": _num_str(row["emergency_reserved"]),
    } for row in cur.fetchall()]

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
        "discountRate": _num_str(plan_row.get("discount_rate", 0)),
        "selectedScenarios": plan_row["selected_scenarios"] or [],
        "scenarios": scenarios,
        "services": services,
        "resources": resources,
        "service": services[0] if services else {},
        "resource": resources[0] if resources else {},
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


def _record(cur, plan_id, revision, plan, previous=None, created_at=None):
    # У интерфейса первой версии одна редактируемая услуга и один ресурс.
    # Остальные строки старого реестра остаются в истории при любом сохранении.
    inputs = {key: value for key, value in plan.items() if key not in ("id", "revision", "updatedAt")}
    inputs["year"] = str(int_value(plan["year"]))
    inputs.setdefault("discountRate", (previous or {}).get("discountRate", "0"))
    inputs["resource"] = dict(inputs["resource"])
    inputs["resource"].setdefault("emergencyUsed", (previous or {}).get("resource", {}).get("emergencyUsed", "0"))
    for name in ("service", "resource"):
        tail = (previous or plan).get(name + "s", [])[1:]
        inputs[name + "s"] = [inputs[name], *tail] if inputs[name] else tail
    cur.execute("INSERT INTO plan_revisions (plan_id, revision, profile, inputs, created_at) "
                "VALUES (%s, %s, 'legacy_v1', %s, coalesce(%s, now()))",
                (plan_id, revision, Json(inputs), created_at))


def insert_plan(plan):
    with connection() as conn, cursor(conn) as cur:
        revision = int(plan.get("revision", 1))
        cur.execute("INSERT INTO plans (year, name, kind, revision, selected_scenarios, updated_at) "
                    "VALUES (%s, %s, %s, %s, %s, now()) RETURNING id",
                    (int_value(plan["year"]), plan["name"], plan["kind"], revision,
                     Json(plan.get("selectedScenarios") or [])))
        plan_id = cur.fetchone()["id"]
        _record(cur, plan_id, revision, plan)
    return plan_id


def update_plan(plan_id, plan, expected_revision):
    with connection() as conn, cursor(conn) as cur:
        cur.execute("SELECT * FROM plans WHERE id = %s AND kind <> 'portfolio' FOR UPDATE", (plan_id,))
        row = cur.fetchone()
        if not row:
            raise NotFoundError("План не найден.")
        if row["revision"] != expected_revision:
            raise RevisionConflictError("Версия плана устарела. Загрузите актуальные данные и повторите правку.")
        previous = _revision(cur, plan_id, expected_revision)
        if previous is None:
            # Первый переход с нормализованных таблиц. Сохраняем исходную версию в той же транзакции.
            previous = _assemble_plan(cur, row)
            _record(cur, plan_id, expected_revision, previous, created_at=row["updated_at"])
        cur.execute("UPDATE plans SET year = %s, name = %s, kind = %s, selected_scenarios = %s, "
                    "revision = revision + 1, updated_at = now() WHERE id = %s RETURNING revision",
                    (int_value(plan["year"]), plan["name"], plan["kind"],
                     Json(plan.get("selectedScenarios") or []), plan_id))
        revision = cur.fetchone()["revision"]
        _record(cur, plan_id, revision, plan, previous)
    return revision
