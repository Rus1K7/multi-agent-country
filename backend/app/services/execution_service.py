"""Исполнение утверждённого плана: факты, причины отклонений, платежи, следующий год."""
from datetime import date, timedelta
from fractions import Fraction

from psycopg2.errors import UniqueViolation

from ..adapters.obligations import DATES
from ..agents.process import load
from ..agents.rules import infer
from ..dao import execution_dao, processes_dao
from ..dao.database import connection, cursor, snapshot
from ..errors import ApiError
from ..model.execution import carried, closing_balance, forecast_errors, next_income
from ..model.portfolio import text
from .approval_service import READERS
from .process_service import finance_only, idempotent, load_plan

ANNUAL = "2027"
PERIODS = (ANNUAL, *(f"2027-Q{q}" for q in range(1, 5)), *(f"2027-{m:02}" for m in range(1, 13)))
ANSWER_DAYS = 10
FLOWS = {"INCOME": "Доходы", "FUND": "Перевод из фонда", "BORROWING": "Новые займы",
         "CONTRIBUTION": "Взнос в фонд"}
INDICATORS = load("expanded_v2")["indicators"]


def _signed_run(conn, run_id, lock=False):
    """Расчёт, по которому подписана действующая роспись, и его процесс."""
    row = processes_dao.get_run(conn, run_id)
    if row is None:
        raise ApiError(404, "not_found", None, "Расчёт не найден.")
    process = processes_dao.load(conn, row["process_id"], lock)
    with cursor(conn) as cur:
        cur.execute("SELECT id, opened_at, content, replaced_at FROM allocations WHERE run_id = %s", (run_id,))
        return row["run"], process, cur.fetchone()


def _active(allocation):
    if allocation is None:
        raise ApiError(409, "not_signed", None, "Факты вносят после подписи росписи.")
    if allocation["replaced_at"] is not None:
        raise ApiError(409, "revision_conflict", None, "Действует новая роспись. Внесите факт по ней.")


def passport(run, goal):
    """Показатель в натуральных единицах. Множитель применяется один раз, здесь."""
    info, row, service = INDICATORS[goal], run["snapshot"]["goals"][goal], run["details"]["service"][goal]

    def natural(value):
        return text(Fraction(value) * info["scale"])
    return {"goal": goal, **{k: info[k] for k in ("code", "title", "owner", "unit")},
            "forecast": natural(service["forecast"]), "guaranteed": natural(service["guaranteed"]),
            "minimum": natural(row["minimum"]), "target": natural(row["target"])}


# ----- факты -----

def record_fact(user, key, run_id, body):
    """Факт вносит владелец показателя. Сравнение делает правило, а не сотрудник."""
    goal = body["goal"]
    if goal not in INDICATORS or INDICATORS[goal]["owner"] != user["agency"]:
        raise ApiError(403, "forbidden", "goal", "Факт по этому показателю вносит его владелец.")
    if body["period"] not in PERIODS:
        raise ApiError(422, "invalid_request", "period", "Период: год, квартал или месяц 2027 года.")

    def work(conn):
        run, process, allocation = _signed_run(conn, run_id, lock=True)
        _active(allocation)
        _check_correction(conn, "observations", body, {
            "run_id": run_id, "goal": goal, "period": body["period"]})
        with conn.cursor() as cur:
            try:
                cur.execute("INSERT INTO observations (run_id, goal, period, value, evidence, corrects, author_id) "
                            "VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id",
                            (run_id, goal, body["period"], body["value"], body["evidence_code"], body["corrects"],
                             user["id"]))
            except UniqueViolation:
                raise ApiError(409, "fact_exists", None,
                               "Факт за этот период уже есть. Исправьте его новой записью.") from None
            fact_id = cur.fetchone()[0]
            deviation = None
            if body["period"] == ANNUAL:  # плана по кварталам и месяцам нет, сравнивать их не с чем
                deviation = _compare(process, passport(run, goal), body, fact_id)
                if deviation["level"] != "met":
                    cur.execute(
                        "INSERT INTO deviations (observation_id, agency_code, level, shortage, below, rule_code, "
                        "explanation, due_on) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
                        (fact_id, user["agency"], deviation["level"], deviation["shortage"], deviation["below"],
                         deviation["rule"], deviation["explanation"], date.today() + timedelta(ANSWER_DAYS)))
        processes_dao.save(conn, process)
        return 201, {"id": fact_id, "deviation": deviation and {
            k: deviation[k] for k in ("level", "shortage", "below", "rule")}}
    return idempotent(user, key, f"runs.fact:{run_id}", body, work)


def _compare(process, row, body, fact_id):
    """Вывод о факте делает экспертная система по правилам D01–D03."""
    def number(value):
        return int(value) if value.isdecimal() else value
    event = {"type": "fact.recorded", "recipient": row["owner"], "payload": {
        "indicator_code": row["code"], "unit": row["unit"], "period": body["period"], "value": body["value"],
        **{k: number(row[k]) for k in ("forecast", "guaranteed", "minimum")}}}
    derived, trace, _, _ = infer(load("rules")["rules"], event, None, {}, process.clock())
    process._log("fact", agency=row["owner"], recipient=process.coordinator, code=row["code"], fact_id=fact_id)
    for found in trace:
        process._log("rule", agency=row["owner"], recipient=process.coordinator, event_id=f"fact:{fact_id}", **found)
    return {"level": derived["level"]["value"], "rule": derived["level"]["rule"],
            "shortage": str(derived["shortage"]["value"]) if "shortage" in derived else None,
            "below": str(derived["below"]["value"]) if "below" in derived else None,
            "explanation": trace[-1]["explanation"]}


def _check_correction(conn, table, body, same):
    """Исправить можно действующую запись о том же самом."""
    if body["corrects"] is None:
        return
    with cursor(conn) as cur:
        cur.execute(f"SELECT *, EXISTS (SELECT 1 FROM {table} n WHERE n.corrects = t.id) AS replaced "
                    f"FROM {table} t WHERE id = %s", (body["corrects"],))
        row = cur.fetchone()
    if row is None or any(str(row[k]) != str(v) for k, v in same.items()):
        raise ApiError(422, "invalid_request", "corrects", "Исправлять нужно запись о том же показателе и сроке.")
    if row["replaced"]:
        raise ApiError(409, "already_corrected", "corrects", "Эту запись уже исправили. Исправьте последнюю.")


def answer(user, key, deviation_id, body):
    """Причина, мера, ответственный и срок. Прогноз при этом не меняется."""
    def work(conn):
        with cursor(conn) as cur:
            cur.execute("SELECT d.agency_code, o.run_id, o.goal, EXISTS (SELECT 1 FROM observations n "
                        "WHERE n.corrects = o.id) AS corrected FROM deviations d "
                        "JOIN observations o ON o.id = d.observation_id WHERE d.id = %s FOR UPDATE OF d",
                        (deviation_id,))
            row = cur.fetchone()
            if row is None or row["agency_code"] != user["agency"]:
                raise ApiError(404, "not_found", None, "Запрос не найден.")
            if row["corrected"]:
                raise ApiError(409, "already_corrected", None, "Факт исправлен, этот запрос закрыт.")
            cur.execute("INSERT INTO deviation_answers (deviation_id, reason, measure, responsible, due_on, author_id) "
                        "VALUES (%s,%s,%s,%s,%s,%s)", (deviation_id, body["reason"], body["measure"],
                                                       body["responsible"], body["due_on"], user["id"]))
        _, process, _ = _signed_run(conn, row["run_id"], lock=True)
        process._log("explained", agency=user["agency"], recipient=process.coordinator,
                     code=INDICATORS[row["goal"]]["code"], reason=body["reason"])
        processes_dao.save(conn, process)
        return 201, {"status": "answered"}
    return idempotent(user, key, f"deviations.answer:{deviation_id}", body, work)


# ----- платежи -----

def record_payment(user, key, run_id, body):
    """Казначейство платит только по действующей росписи, в пределах строки и срока."""
    if user["agency"] != "TREASURY":
        raise ApiError(403, "forbidden", None, "Платежи вносит Казначейство.")
    amount = Fraction(body["amount"])

    def work(conn):
        _, process, allocation = _signed_run(conn, run_id, lock=True)
        _active(allocation)
        if allocation["opened_at"] is None:
            raise ApiError(409, "not_open", None, "Финансирование ещё не открыто.")
        same = {"plan_id": process.plan_id, "kind": body["kind"], "code": body["code"], "due": body["due"]}
        _check_correction(conn, "treasury_payments", body, same)
        replaced = Fraction(0)
        if body["corrects"] is not None:
            with conn.cursor() as cur:
                cur.execute("SELECT amount FROM treasury_payments WHERE id = %s", (body["corrects"],))
                replaced = Fraction(cur.fetchone()[0])
        if body["kind"] == "flow":
            if body["code"] not in FLOWS:
                raise ApiError(422, "invalid_request", "code", "Неизвестное движение по счетам.")
        else:
            _check_plan(conn, process.plan_id, allocation["content"]["allocation"], body, amount - replaced)
        with conn.cursor() as cur:
            cur.execute("INSERT INTO treasury_payments (plan_id, allocation_id, kind, code, due, amount, paid_on, evidence, "
                        "corrects, author_id) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
                        (process.plan_id, allocation["id"], body["kind"], body["code"], body["due"], body["amount"],
                         body["paid_on"], body["evidence_code"], body["corrects"], user["id"]))
            return 201, {"id": cur.fetchone()[0]}
    return idempotent(user, key, f"runs.payment:{run_id}", body, work)


def planned(allocation):
    """{код: {срок: сумма}} по датированным строкам. Из сценариев берётся наибольшая сумма."""
    return {row["code"]: {day: max(map(Fraction, amounts.values())) for day, amounts in row["periods"].items()
                          if day in DATES} for row in allocation["rows"] if set(row["periods"]) & set(DATES)}


def _check_plan(conn, plan_id, allocation, body, added):
    plan = planned(allocation).get(body["code"])
    if plan is None:
        raise ApiError(422, "invalid_request", "code", "Такой строки с датой платежа в росписи нет.")
    paid = execution_dao.paid(conn, plan_id).get(body["code"], {})
    # Проверяются и следующие сроки: сегодняшний платёж не должен занять чужую часть строки.
    for day in DATES:
        if day < body["due"]:
            continue
        allowed = sum(x for d, x in plan.items() if d <= day)
        total = added + sum(Fraction(x) for d, x in paid.items() if d <= day)
        if total > allowed:
            raise ApiError(409, "over_allocation", "amount",
                           f"По росписи к {'.'.join(reversed(day.split('-')))} можно заплатить {_show(allowed)} млн, "
                           f"а выйдет {_show(total)}.")


def _show(value):
    return text(value).replace(".", ",")


# ----- что показать -----

def get_execution(user, process_id):
    from .process_service import _visible_process

    with snapshot() as conn:
        return execution(conn, user, _visible_process(conn, user, process_id))


def execution(conn, user, process):
    """Исполнение в пределах прав: ведомству — его показатели, участникам утверждения — всё."""
    with cursor(conn) as cur:
        cur.execute("SELECT id, run_id, content, opened_at, replaced_at FROM allocations WHERE process_id = %s",
                    (processes_dao.number_of(process.id),))
        allocation = cur.fetchone()
    if allocation is None:
        return {"signed": False}
    run_id = allocation["run_id"]
    run = processes_dao.get_run(conn, run_id)["run"]
    facts, asked = execution_dao.observations(conn, run_id), execution_dao.deviations(conn, run_id)
    everything = user["agency"] in READERS
    active = allocation["replaced_at"] is None
    shown = {"signed": True, "run_id": run_id, "active": active, "periods": PERIODS}
    goals = [g for g in run["snapshot"]["goals"] if everything or INDICATORS[g]["owner"] == user["agency"]]
    shown["indicators"] = [{**passport(run, g), "editable": active and INDICATORS[g]["owner"] == user["agency"],
                            "facts": [{k: v for k, v in row.items() if k != "goal"}
                                      for row in facts if row["goal"] == g]} for g in goals]
    shown["deviations"] = [{**row, "mine": row["agency"] == user["agency"]} for row in asked
                           if everything or row["agency"] == user["agency"]]
    if everything:
        shown["payments"] = _payments(conn, process.plan_id, allocation, user)
    if user["agency"] == "FINANCE":
        shown["accuracy"] = _accuracy(conn)
    return shown


def _payments(conn, plan_id, allocation, user):
    content = allocation["content"]["allocation"]
    paid = execution_dao.paid(conn, plan_id)
    titles = {row["code"]: row["title"] for row in content["rows"]}
    return {
        "editable": user["agency"] == "TREASURY" and allocation["opened_at"] is not None
        and allocation["replaced_at"] is None,
        "rows": [{"code": code, "title": titles[code], "planned": {d: text(x) for d, x in plan.items()},
                  "paid": paid.get(code, {})} for code, plan in planned(content).items()],
        "flows": [{"code": code, "title": title} for code, title in FLOWS.items()],
        "entries": [{**row, "amount": text(Fraction(row["amount"])), "title": titles.get(row["code"])
                     or FLOWS.get(row["code"], row["code"])} for row in execution_dao.payment_rows(conn, plan_id)]}


def _accuracy(conn):
    pairs = {}
    for row in execution_dao.annual_pairs(conn):
        forecast = passport(row["run"], row["goal"])["forecast"]
        pairs.setdefault(row["goal"], []).append((Fraction(forecast), Fraction(row["value"])))
    return [{"goal": goal, **{k: INDICATORS[goal][k] for k in ("code", "title", "unit")},
             **{k: text(x) if isinstance(x, Fraction) else x for k, x in forecast_errors(rows).items()}}
            for goal, rows in pairs.items()]


# ----- следующий год -----

def next_year(user, plan_id, body):
    """Что переходит в план следующего года. Ничего не записывает."""
    from .aid_service import totals

    finance_only(user)
    seen = [(row["project"], row["article"]) for row in body["increments"]]
    if len(set(seen)) != len(seen):
        raise ApiError(422, "duplicate_increment", "increments",
                       "Прирост по одному проекту и статье указан дважды. Сверьте записи.")
    increments = [(Fraction(row["expected"]), None if row["included"] is None else Fraction(row["included"]))
                  for row in body["increments"]]
    if any(known is not None and known > expected for expected, known in increments):
        raise ApiError(422, "invalid_request", "increments", "В базе учтено больше, чем весь ожидаемый прирост.")
    with connection() as conn:
        plan = load_plan(conn, plan_id)
        with cursor(conn) as cur:
            cur.execute("SELECT content, run_id FROM allocations WHERE plan_id = %s AND replaced_at IS NULL", (plan_id,))
            allocation = cur.fetchone()
        if allocation is None:
            raise ApiError(409, "not_signed", None, "Перенос считают по подписанной росписи.")
        paid, flows = execution_dao.paid(conn, plan_id), execution_dao.flows(conn, plan_id)
        helped, claims = totals(conn, plan_id, processes_dao.get_run(conn, allocation["run_id"])["run"])
    content = allocation["content"]
    budget = plan["inputs"]["budget"]
    source = plan["inputs"].get("income") or budget
    base = Fraction(source["scenarios"]["S0"]["income"])
    income, added = next_income(base, increments)
    contracts = {row["code"]: (max(map(Fraction, row["amounts"].values())),
                               sum(map(Fraction, paid.get(row["code"], {}).values())))
                 for row in content["allocation"]["rows"]
                 if row["code"] in content["selected"] or row["code"] in budget["obligations"]}
    titles = {row["code"]: row["title"] for row in content["allocation"]["rows"]}
    spent = sum((Fraction(x) for row in paid.values() for x in row.values()), Fraction(0)) + helped
    missing = [title for code, title in FLOWS.items() if code not in flows]
    withheld = Fraction(budget["cash"]["withheld"])
    closing = None if missing else closing_balance(
        Fraction(source["parameters"]["opening_balance"]),
        *(Fraction(flows[k]) for k in ("INCOME", "FUND", "BORROWING", "CONTRIBUTION")), spent)
    return {
        "income": {"base": text(base), "total": text(income), "rows": [
            {**row, "added": text(x)} for row, x in zip(body["increments"], added)]},
        # Принятый договор — обязательство следующего года, а не новая заявка.
        "obligations": [{"code": code, "title": titles[code], "amount": text(x)} for code, x in carried(contracts)],
        "not_requested_again": content["selected"],
        # Непогашенные требования войдут в резерв следующего года как прежние (4).
        "claims": text(claims),
        "balance": {"missing": missing, "paid": text(spent), "tied": text(withheld),
                    "closing": None if closing is None else text(closing),
                    "opening": None if closing is None else text(closing - withheld)}}
