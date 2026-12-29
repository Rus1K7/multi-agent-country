"""Процесс согласования: доставка сообщений, ожидание, версии и повторный отбор.

Класс не знает о базе. В памяти (auto=True) он сам разбирает очередь до конца.
На сервере dao/processes_dao.py восстанавливает его из PostgreSQL, исполнитель
делает один step() и сохраняет всё изменённое одной транзакцией.
"""
import copy
import json
from collections import deque
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

from pydantic import ValidationError

from ..adapters.allocation import allocation
from ..adapters.portfolio_adapter import (build_portfolio_snapshot, contract_needs, payment_plan,
                                          plan_inputs)
from ..model.portfolio import calculate
from .contract import (ANSWERS, FINAL_REPLIES, INTERNAL, PAYLOADS, REPLIES, REQUESTS,
                       SCHEMA_VERSION, SYSTEM, Count, Rejected, Strict, Text, check_event,
                       parse_time, subject)
from .handler import handle, new_state
from . import confirmations
from .knowledge import Knowledge
from .policy import check_grant
from .rules import publish

DATA_DIR = Path(__file__).resolve().parent / "data"
MAX_DELIVERIES = 200  # предел сообщений в ответ на одно действие
# Условия баланса: вид решения -> объект графа и вопрос тому, кто за него отвечает.
BALANCE = {"rate": ("kpi:RATE", "rate.check"), "fund": ("source:FUND", "fund.check"),
           "reserve": ("source:RESERVE", "emergency.check")}
APPROVAL = ("government_approved", "limits_approved", "signed", "execution", "returned")
ACTIVE = ("collecting", "waiting", "calculating", "review")


class ProcessError(ValueError):
    """Отказ пользователю. Значение поля в текст не попадает."""

    def __init__(self, code, field, message):
        super().__init__(message)
        self.code, self.field, self.message = code, field, message


class Response(Strict):
    revision: Count
    reply_to: Text
    fact: dict


def load(name):
    if name == "transport_v1":
        from .transport import profile
        return profile()["setup"]
    if name in ("report_v2", "state_v1"):
        return {**load("expanded_v2"), "profile": name}
    return json.loads((DATA_DIR / f"{name}.json").read_text(encoding="utf-8"))


def _utc_now():
    return datetime.now(timezone.utc)


class Process:
    def __init__(self, process_id, plan_id, revision, *, profile="expanded_v2",
                 scenario_codes=("S0", "S1", "S2", "S3"), knowledge_version=1,
                 setup=None, inputs=None, rules=None, policies=None, clock=_utc_now,
                 auto=True, _private_snapshot=False):
        # PostgreSQL уже вернула отдельные JSON-объекты для этой транзакции.
        # Остальные вызывающие стороны по-прежнему получают независимую копию.
        clone = (lambda data: data) if _private_snapshot else copy.deepcopy
        setup = clone(setup or load(profile))
        self.id, self.plan_id, self.revision = process_id, plan_id, revision
        self.scenario_codes = list(scenario_codes)
        self.knowledge_version = knowledge_version
        self.knowledge = Knowledge(setup["edges"])
        self.rules = publish(clone(rules or load("rules")))
        self.policies = clone(policies or load("policies"))
        self.inputs = clone(inputs or plan_inputs())
        self.setup, self.clock, self.auto = setup, clock, auto
        # Настройка хранится в снимке процесса. Старые процессы получают параметры демо.
        delay, retries = setup.get("wait_seconds", 30), setup.get("retries", 1)
        if type(delay) is not int or not 1 <= delay <= 31_536_000:
            raise ValueError("Срок ожидания задаётся в секундах от 1 до 31 536 000.")
        if type(retries) is not int or not 0 <= retries <= 100:
            raise ValueError("Количество повторов задаётся целым числом от 0 до 100.")
        self.wait, self.retries = timedelta(seconds=delay), retries
        self.facts = setup["facts"]
        self.fact_version = max((f["version"] for f in self.facts), default=1)
        self.status, self.reason = "created", None
        self.confirmations = []
        self.required = []   # каких решений ждёт отбор: {"kind": ..., "subject": "B" или "C+D"}
        self.paths = {}      # "admission:B" -> пути в графе, из-за которых задан вопрос
        self.states = {}
        self.events, self.journal, self.runs = [], [], []
        self.waits = {}      # запрос -> срок, попытка, передан ли человеку
        self.coordinator = setup["coordinator"]
        self.queue = deque()   # {"id": номер доставки в базе или None, "event": ...}
        self.issued = 0        # номер внутреннего события
        self.hops = 0          # сообщений после последнего действия снаружи
        self.applied = {}      # (адресат, запрос) -> версия факта последнего ответа
        self.recalculate = False

    # ----- действия снаружи -----

    def start(self):
        if self.status != "created":
            return self.status
        self.status = "collecting"
        version, projects = self.knowledge_version, self.inputs["projects"]
        self._system(self.coordinator, "process.started", {"profile": self.setup["profile"]})
        for code in sorted(projects):
            self._ask(self.coordinator, "source", "project.submitted", {"project_code": code},
                      *self.knowledge.sources(code, version))
        for risk in self.setup["risks"]:
            for path in self.knowledge.affected(risk, version):
                code = path[1].split(":", 1)[1]
                if code in projects:
                    self._ask(path[-1].split(":", 1)[1], "admission", "risk.detected",
                              {"project_code": code, "risk_code": risk}, path)
        for code, resource, owner in self.knowledge.resources(version):
            if code in projects:
                self._ask(owner, "readiness", "resource.check",
                          {"project_code": code, "resource_code": resource},
                          [f"project:{code}", f"resource:{resource}", f"agency:{owner}"])
        for path, manager, observer in self.knowledge.supplies(version):
            code, resource, _, supplier = (node.split(":", 1)[1] for node in path)
            if code in projects:
                self._ask(observer, "supply", "supply.check", {
                    "project_code": code, "resource_code": resource, "manager": manager,
                    "supplier": supplier}, path)
        for code, indicator, owner in self.knowledge.deliveries(version):
            if code in projects:
                # Приёмка не задерживает отбор: до неё результат просто не засчитан.
                self._system(owner, "acceptance.check",
                             {"project_code": code, "indicator_code": indicator})
        for code, terms in sorted(self.inputs.get("subsidies", {}).items()):
            for path in self.knowledge.controllers(terms["source_code"], version):
                self._ask(path[-1].split(":", 1)[1], "cofinancing", "subsidy.check", {
                    "project_code": code, "territory": "NG", "full_cost": terms["full_cost"],
                    "share_pct": terms["share_pct"], "region": terms["region"]},
                    [*path, f"agency:{terms['region']}"])
        if self.inputs.get("budget"):
            for kind, (node, event_type) in BALANCE.items():
                code = node.split(":", 1)[1]
                need = {"kind": kind, "subject": code}
                self.required.append(need)  # ждём, даже если граф не знает, кого спросить
                for path in self.knowledge.holders(node, version):
                    self._ask(path[-1].split(":", 1)[1], kind, event_type,
                              {"project_code": code, "territory": "NG"}, path)
            for day, required in contract_needs(self.inputs).items():
                self.required.append({"kind": "cash", "subject": f"CASH-{day}"})
                for path in self.knowledge.controllers("CONTRACTS", version):
                    self._ask(path[-1].split(":", 1)[1], "cash", "cash.check", {
                        "project_code": f"CASH-{day}", "territory": "NG", "date": day,
                        "required": required}, path)
        for group, first, second, owner in self.knowledge.shared_groups(version):
            if first in projects and second in projects:
                self._ask(owner, "joint_choice", "overlap.suspected",
                          {"project_code": first, "other_project": second, "group_code": group},
                          [f"project:{first}", f"group:{group}", f"project:{second}"])
        return self._settle()

    def _ask(self, agency, kind, event_type, payload, *paths):
        """Поставить вопрос ведомству и запомнить, что без ответа отбор не окончательный."""
        confirmations.register(self.confirmations, self.setup, kind, payload, agency)
        need = {"kind": kind, "subject": subject(payload)}
        if need not in self.required:
            self.required.append(need)
        self.paths.setdefault(f"{kind}:{need['subject']}", []).extend(paths)
        self._system(agency, event_type, payload)

    def respond(self, agency, body):
        """Сотрудник ведомства сообщает факт. Ответ адресату формирует его агент."""
        answer = _parse(Response, body)
        request = next((e for e in self.events if e["event_id"] == answer.reply_to
                        and e["type"] in REQUESTS), None)
        # Чужому ведомству не сообщаем даже о существовании запроса.
        if request is None or request["recipient"] != agency:
            raise ProcessError("unknown_request", "reply_to", "Такого запроса к вашему ведомству нет.")
        if self.status in APPROVAL:
            raise ProcessError("on_approval", None, "План уже на утверждении. Исправить ответ можно "
                               "после возврата, в новой версии.")
        if self.status not in ACTIVE or answer.revision != self.revision:
            self._log("stale", type="evidence.recorded", reply_to=answer.reply_to)
            raise ProcessError("revision_conflict", "revision",
                               "План изменён. Откройте актуальную версию.")
        name, model, added = ANSWERS[request["type"]]
        try:
            fact = _parse(model, answer.fact, "fact")
        except ProcessError as refusal:
            # Ошибка формы не запускает обмен. Имя и значение закрытого поля не сохраняем.
            self._log("rejected", sender=agency, type="evidence.recorded", code=refusal.code)
            raise
        if fact.territory != request["payload"]["territory"]:
            raise ProcessError("invalid_fact", "fact.territory", "Ответ относится к другой территории.")
        if parse_time(fact.valid_until) <= self.clock():
            raise ProcessError("invalid_fact", "fact.valid_until", "Срок подтверждения уже истёк.")

        self.fact_version += 1
        self.facts.append({
            "owner": agency, "name": name, "project_code": request["payload"]["project_code"],
            "version": self.fact_version, "source": fact.evidence_code,
            "valid_until": fact.valid_until,
            "values": {**fact.model_dump(exclude={"valid_until", "territory", "unit"}), **added,
                       "evidence_valid_until": fact.valid_until}})
        event_id = self._system(agency, "evidence.recorded",
                                {k: v for k, v in request["payload"].items()
                                 if k in ("project_code", "other_project")},
                                reply_to=request["event_id"],
                                correlation_id=request["correlation_id"])
        self.status = "collecting"
        self._settle()
        return event_id

    def receive(self, event):
        """Принять сообщение из очереди: новое, повторное или опоздавшее."""
        self._enqueue(copy.deepcopy(event))
        return self._settle()

    def tick(self):
        """После заданного числа повторов вопрос уходит человеку."""
        now = self.clock()
        for request_id, wait in list(self.waits.items()):
            if self.status not in ACTIVE or wait["escalated"] or now < wait["deadline"]:
                continue
            request = next(e for e in self.events if e["event_id"] == request_id)
            if wait["attempt"] <= self.retries:
                wait["attempt"] += 1
                wait["deadline"] = now + self.wait
                self._log("retry", request, attempt=wait["attempt"])
                self.queue.append({"id": None, "event": request})
            else:
                wait["escalated"] = True
                self._log("escalated", request, to=request["recipient"], reason="no_response")
        return self._settle()

    def decide(self, status, reason, **entry):
        """Решение людей. Проверку прав и порядка делает approval_service."""
        self.status, self.reason = status, reason
        self.waits.clear()
        self._log("decision", recipient=self.coordinator, reason=reason, **entry)

    def rebuild(self):
        """Снимок входов отбора по тем же сведениям, без записи."""
        snapshot = self._inputs()[0]
        # У старых запусков нет паспорта, сравниваем по их исходному формату.
        if self.runs and "provenance" in self.runs[-1]["snapshot"]:
            snapshot["provenance"] = self._provenance()
        return snapshot

    def supersede(self):
        """План изменён: процесс прежней ревизии больше ничего не решает."""
        self.status = "superseded"
        self.waits.clear()
        self._log("superseded")

    def view(self, agency):
        """То, что можно показать ведомству: свои сообщения и свои выводы."""
        def mine(row):
            # Об отклонённом сообщении узнаёт только отправитель.
            parties = [row.get("agency"), row.get("sender")]
            if row["kind"] == "escalated" and row.get("to") == agency:
                return True
            return agency in (parties if row["kind"] == "rejected"
                              else [*parties, row.get("recipient")])
        shown = {
            "process_id": self.id, "status": self.status, "agency": agency,
            "events": [e for e in self.events if agency in (e["sender"], e["recipient"])],
            "journal": [row for row in self.journal if mine(row)],
            "tasks": [request_id for request_id in self.waits
                      if self._event(request_id)["recipient"] == agency],
        }
        if agency == self.coordinator:
            shown["runs"] = self.runs
        return copy.deepcopy(shown)

    # ----- доставка -----

    def _event(self, event_id):
        return next(e for e in self.events if e["event_id"] == event_id)

    def _system(self, recipient, kind, payload, reply_to=None, correlation_id=None):
        self.issued += 1
        event_id = f"{self.id}-{self.issued}"
        self._enqueue({
            "schema_version": SCHEMA_VERSION, "event_id": event_id, "process_id": self.id,
            "plan_id": self.plan_id, "revision": self.revision,
            "knowledge_version": self.knowledge_version, "rules_version": self.rules["version"],
            "policy_version": self.policies["version"], "fact_version": self.fact_version,
            "created_at": self.clock().strftime("%Y-%m-%dT%H:%M:%SZ"),
            "valid_until": self.setup["valid_until"],
            "correlation_id": correlation_id or f"c-{event_id}",
            "causation_id": reply_to or "process_started", "reply_to": reply_to,
            "sender": SYSTEM, "recipient": recipient, "type": kind, "purpose": "process",
            "payload": payload})
        return event_id

    def _enqueue(self, event):
        """Структура и права проверяются до доставки. В журнал идёт только код отказа."""
        try:
            check_event(event)
            if event["process_id"] != self.id or event["plan_id"] != self.plan_id:
                raise Rejected("other_process")
            if event["type"] not in INTERNAL:
                check_grant(self.policies, event, self.clock())
        except Rejected as refusal:
            agencies = {*self.setup["agencies"], SYSTEM}
            safe = {key: event.get(key) for key, known in
                    (("sender", agencies), ("recipient", agencies), ("type", set(PAYLOADS)))
                    if isinstance(event.get(key), str) and event[key] in known}
            if refusal.code in ("invalid_message", "forbidden_field") and safe.get("type") in FINAL_REPLIES:
                self._request_aggregate(event)
            self._log("rejected", code=refusal.code, **safe)
            return
        self.queue.append({"id": None, "event": event})

    def _request_aggregate(self, event):
        """§9. Только для открытого диалога и с отдельным разрешением на сводку.

        Переносим штатный ограниченный повтор на ближайший такт. Повторяется
        сохранённый разрешённый запрос. Данные отклонённого ответа не пересылаются.
        """
        key = event.get("reply_to")
        wait = self.waits.get(key) if isinstance(key, str) else None
        if not wait or wait["escalated"] or wait["attempt"] > self.retries or self.status not in ACTIVE:
            return
        request, now = self._event(key), self.clock()
        if (event.get("sender") != request["recipient"] or event.get("recipient") != request["sender"]
                or any(event.get(k) != request[k] for k in ("process_id", "plan_id", "revision", "purpose",
                                                            "correlation_id", "policy_version"))
                or parse_time(request["valid_until"]) <= now):
            return
        # Проверяем разрешение на набор полей контракта, не на значения из отказа.
        route = {k: event[k] for k in ("sender", "recipient", "type", "purpose")}
        fields = dict.fromkeys(PAYLOADS[event["type"]].model_fields)
        fields["territory"] = request["payload"]["territory"]
        try:
            check_grant(self.policies, request, now)
            grant = check_grant(self.policies, {**route, "payload": fields}, now)
        except Rejected:
            return
        if grant.get("request_aggregate") == request["type"]:
            wait["deadline"] = now

    def _settle(self):
        """Действие снаружи закончено: в памяти сразу разобрать очередь."""
        self.hops = 0
        while self.auto and self.queue:
            self.step()
        return self.status

    def step(self):
        """Доставить одно сообщение. Отбор — после последнего сообщения в очереди."""
        item = self.queue.popleft()
        self.hops += 1
        if self.hops > MAX_DELIVERIES:
            self.fail("delivery_limit")
            return
        self._deliver(item["event"])
        if self.queue:
            return
        # Спорное исправление не должно вернуть план к ранее пройденному допуску.
        if self.status in ACTIVE and any(s.get("reviews") for s in self.states.values()):
            self.status = "waiting"
            return
        if self.recalculate:
            self.recalculate = False
            self._calculate()
        elif self.status == "collecting":
            # Новых решений нет, например ответ не прошёл проверку прав.
            self.status = self.runs[-1]["status"] if self.runs else "waiting"

    def note_redelivery(self, attempt):
        """Прежний исполнитель взял сообщение и не закончил."""
        self._log("redelivered", self.queue[0]["event"], attempt=attempt)

    def fail(self, reason):
        self.queue.clear()
        self.waits.clear()
        self.status, self.reason = "failed", reason
        self._log("failed", reason=reason)

    def _obstacle(self, event, now):
        """Почему сообщение остаётся в журнале без влияния на решение."""
        if any(e["event_id"] == event["event_id"] for e in self.events):
            return "duplicate"
        if self.status not in ACTIVE or event["revision"] != self.revision:
            return "stale"
        if parse_time(event["valid_until"]) <= now:
            return "expired"
        if event["type"] in REPLIES:
            asked = next((e for e in self.events if e["event_id"] == event["reply_to"]
                          and e["type"] in REQUESTS), None)
            if asked is None:
                return "unlinked"
            if event["fact_version"] <= self.applied.get(
                    (event["recipient"], event["reply_to"]), 0):
                return "old_fact"
            internal = event["sender"] == SYSTEM
            if internal:
                # Новый факт сотрудника доставляется собственному агенту.
                if event["recipient"] != asked["recipient"]:
                    return "unlinked"
            elif (event["recipient"] != asked["sender"] or event["sender"] != asked["recipient"]
                  or event["purpose"] != asked["purpose"]
                  or event["type"].split(".", 1)[0] != asked["type"].split(".", 1)[0]):
                return "unlinked"
            if (event["correlation_id"] != asked["correlation_id"]
                    or subject(event["payload"]) != subject(asked["payload"])
                    or (not internal and any(event["payload"].get(key) != asked["payload"].get(key)
                                             for key in ("territory", "unit", "resource_code",
                                                         "source_code", "group_code")))):
                return "rule_skipped"
        if (event["knowledge_version"] != self.knowledge_version
                or event["rules_version"] != self.rules["version"]
                or event["policy_version"] != self.policies["version"]):
            return "stale"
        return None

    def _deliver(self, event):
        now, agency = self.clock(), event["recipient"]
        if event["type"] not in INTERNAL:
            # Между постановкой в очередь и повторной доставкой разрешение могло истечь.
            try:
                check_grant(self.policies, event, now)
            except Rejected as refusal:
                self._log("rejected", event, code=refusal.code)
                return
        obstacle = self._obstacle(event, now)
        if obstacle:
            if obstacle == "rule_skipped":
                self._log(obstacle, event, rule="reply_to", failed=["request_mismatch"])
            else:
                self._log(obstacle, event)
            return
        state = self.states.get(agency) or new_state(agency)
        result = handle(state, event, self._permitted(agency, event, now), self.rules["rules"])

        # Состояние, событие и исходящие фиксируются вместе: в базе это одна транзакция.
        updated = result["state"]
        review = event["reply_to"] or f"{event['type']}:{subject(event['payload'])}"
        if result["escalation"]:
            updated.setdefault("reviews", {})[review] = event["event_id"]
        elif result["explanations"]:
            updated.get("reviews", {}).pop(review, None)
        self.states[agency] = updated
        self.events.append(event)
        if agency==self.coordinator and result["explanations"] and not result["escalation"]:
            confirmations.record(self.confirmations,event,updated.get("projects",{}),
                lambda: (self._event(i) for i in self._chain(event["event_id"])))
        if event["type"] in REPLIES and result["explanations"] and not result["escalation"]:
            self.applied[(agency, event["reply_to"])] = event["fact_version"]
            if event["type"] in FINAL_REPLIES:
                self.waits.pop(event["reply_to"], None)
        if event["type"] in REQUESTS:
            self.waits[event["event_id"]] = {"deadline": now + self.wait, "attempt": 1,
                                             "escalated": False}
        self._log("delivered", event)
        for row in result["explanations"]:
            self._log("rule", agency=agency, event_id=event["event_id"], **row)
        for row in result["skipped"]:
            self._log("rule_skipped", agency=agency, event_id=event["event_id"], **row)
        if result["escalation"]:
            self._log("escalated", agency=agency, event_id=event["event_id"],
                      **result["escalation"])
        for message in result["outgoing"]:
            self._enqueue(message)
        self.recalculate = self.recalculate or result["recalculate"]

    def _permitted(self, agency, event, now):
        """Только собственные действующие факты ведомства. Последняя версия факта
        заменяет прежние, даже если сама уже истекла."""
        project = event["payload"].get("project_code")
        latest = {}
        for fact in self.facts:
            # Общее сведение, например перечень источника, действует для своих проектов.
            applies = (project in fact["projects"] if "projects" in fact
                       else fact["project_code"] in (None, project))
            if fact["owner"] == agency and applies:
                key = (fact["name"], fact["project_code"])
                if key not in latest or fact["version"] > latest[key]["version"]:
                    latest[key] = fact
        values = {}
        for fact in latest.values():
            if not fact.get("valid_until") or parse_time(fact["valid_until"]) > now:
                values.update(fact["values"])
        return {**values, "now": now}

    def _log(self, kind, event=None, **details):
        row = {"seq": len(self.journal) + 1, "at": self.clock().strftime("%Y-%m-%dT%H:%M:%SZ"),
               "kind": kind}
        if event:
            row.update({k: event[k] for k in ("event_id", "sender", "recipient", "type",
                                              "revision", "fact_version")})
        self.journal.append({**row, **details})

    # ----- отбор -----

    def _inputs(self):
        """(снимок, основания, чего ждём) по текущим ответам ведомств."""
        known = self.states[self.coordinator]["projects"]
        # Вид решения -> предмет -> решение. Нет ответа — «unknown», а не согласие.
        decisions, evidence, waiting_for, guarantees = {}, [], [], {}
        for need in self.required:
            kind, about = need["kind"], need["subject"]
            matches = confirmations.group(self.confirmations,kind,about)
            if len(matches)>1:
                decisions.setdefault(kind,{})[about] = confirmations.aggregate(matches)
                for check in matches:
                    answer = check["answer"]
                    if not answer or answer["value"]=="unknown":
                        waiting_for.append(confirmations.key(check))
                        continue
                    event_id = answer["event_id"]
                    evidence.append({**confirmations.key(check),"decision":answer["value"],
                        "decided_by":self._event(event_id)["payload"]["rule_code"],
                        "paths":[p for p in self.paths.get(f"{kind}:{about}",[]) if p[-1]=="agency:"+check["owner"]],
                        "chain":self._chain(event_id)})
                    if kind=="admission" and answer["guaranteed"] is not None:
                        guarantees.setdefault(about,[]).append(answer["guaranteed"])
                continue
            row = known.get(about, {}).get(kind)
            value = row["value"] if row else "unknown"
            decisions.setdefault(kind, {})[about] = value
            if value == "unknown":
                waiting_for.append(need)
            else:
                evidence.append({**need, "decision": value,
                                 "decided_by": self._event(row["event_id"])["payload"]["rule_code"],
                                 "paths": self.paths.get(f"{kind}:{about}", []),
                                 "chain": self._chain(row["event_id"])})
        admissions = {code: {"decision": value, "guaranteed": known.get(code, {}).get(
            "confirmed_guarantee", {}).get("value")}
            for code, value in decisions.get("admission", {}).items()}
        for code, values in guarantees.items():
            admissions[code]["guaranteed"] = min(values)
        accepted = {code: row["accepted_count"]["value"] for code, row in known.items()
                    if "accepted_count" in row}
        regional = {code: known.get(code, {}).get("regional", {}).get("value")
                    for code in decisions.get("cofinancing", {})}
        reports = {}
        for kind, (node, _) in BALANCE.items():
            if kind in decisions:
                row = known.get(node.split(":", 1)[1], {}).get(kind)
                reports[kind] = (self._event(row["event_id"])["payload"] if row
                                 else {"decision": "unknown"})
        cash = None
        if "cash" in decisions:
            answers = [self._event(known[code]["cash"]["event_id"])["payload"]
                       for code in decisions["cash"] if "cash" in known.get(code, {})]
            cash = {answer["date"]: answer for answer in answers}
        snapshot = build_portfolio_snapshot(
            {**self.inputs, "selected_scenarios": self.scenario_codes}, admissions,
            fund=reports.get("fund"), emergency=reports.get("reserve"),
            cash=cash, rate=reports.get("rate"), executed=self.setup.get("executed"),
            accepted=accepted, supply=decisions.get("supply"),
            subsidies={code: {"decision": value, "regional": regional[code]}
                       for code, value in decisions.get("cofinancing", {}).items()},
            readiness=decisions.get("readiness"),
            sources=decisions.get("source"), conflicts=decisions.get("joint_choice"),
            **self.setup["guarantee"])
        # Ограничения зафиксированной версии графа обязательны и при повторном расчёте.
        # Запрет совместного выбора сильнее неизвестного ответа о группе участников.
        projects = snapshot["projects"]
        for project, predecessor in self.knowledge.project_pairs("depends_on", self.knowledge_version):
            if project in projects and predecessor in projects:
                predecessors = projects[project].setdefault("requires", [])
                if predecessor not in predecessors:
                    predecessors.append(predecessor)
        for pair in self.knowledge.project_pairs("conflicts_with", self.knowledge_version):
            if set(pair) <= projects.keys():
                match = sorted(pair)
                if match not in snapshot["incompatible"]:
                    snapshot["incompatible"].append(match)
                snapshot["unclear_pairs"] = [p for p in snapshot["unclear_pairs"] if sorted(p) != match]
        if snapshot["reserve"] and snapshot["reserve"]["basis"] == "needs_approval":
            waiting_for.append({"kind": "reserve_approval", "subject": "RESERVE"})
        return snapshot, evidence, waiting_for

    def _provenance(self):
        return {
            "profile": self.setup["profile"], "scenarios": list(self.scenario_codes),
            **({"registry_version":self.setup["registry_version"]} if "registry_version" in self.setup else {}),
            "algorithm": "portfolio-2.1", "data": self.inputs.get("version"),
            "income_import": (self.inputs.get("income") or {}).get("import_id"),
            "weights": (self.inputs.get("goal_weights") or {}).get("version"),
        }

    def _calculate(self):
        self.status = "calculating"
        snapshot, evidence, waiting_for = self._inputs()
        snapshot["provenance"] = self._provenance()
        result = calculate(copy.deepcopy(snapshot), self.scenario_codes)
        if "gap" not in result and result["status"] != "invalid_input":
            result["payments"] = payment_plan(self.inputs, snapshot, result)
            result["allocation"] = allocation(self.inputs, snapshot, result)
        # Даже если проект вытеснен другим ограничением, обязательный ответ нельзя пропустить.
        outstanding = any("owner" in need for need in waiting_for)
        preliminary = result["status"] == "insufficient_data" or outstanding
        self.status = {"insufficient_data": "waiting", "invalid_input": "failed"}.get(
            result["status"], "review")
        if self.status == "failed":
            self.reason = "invalid_input"
        elif outstanding:
            self.status = "waiting"
        number = len(self.runs) + 1
        run = {
            "run_id": number, "status": self.status, "result": result["status"],
            "preliminary": preliminary, "chosen": result["selected"],
            "effect": None, "snapshot_id": f"{self.id}-s{number}", "approval_allowed": False,
            "next_action": "resolve_manually" if outstanding and result["status"]=="ok" else self._next_action(result),
            "pending": result.get("pending", []), "waiting_for": waiting_for,
            "subsidies": snapshot["subsidies"],
            # Доказан ли оптимум. Для bounded указано, насколько план может быть лучше.
            "certainty": result.get("certainty"), "bound": result.get("bound"),
            "volumes": result.get("volumes"),
            # «Альфа» не сошлась: отбор остановлен, победителя нет.
            "gap": {"rule": result["rule"], "amount": str(result["gap"]), "date": result.get("date"),
                    "source": result.get("source"), "codes": result.get("codes", [])}
            if "gap" in result else None,
            "evidence": evidence,
            "versions": {"revision": self.revision, "knowledge": self.knowledge_version,
                         "rules": self.rules["version"], "policy": self.policies["version"],
                         "facts": self.fact_version},
            "snapshot": snapshot, "details": result,
        }
        if result["selected"]:
            run.update(effect=_two(result["worst_effect"]), reserve=_two(result["cost"]),
                       hours=result["required_hours"], june=_two(result["cash"][0]["required"]),
                       worst_scenario=result["worst_scenario"])
        self.runs.append(run)
        self._log("run", agency=self.coordinator, run_id=number, result=run["result"],
                  chosen=list(run["chosen"]), effect=run["effect"], preliminary=preliminary)

    def _next_action(self, result):
        if result["status"] == "ok":
            return "review_ok"
        if result["status"] == "search_incomplete":
            return "check_bound"
        if result["status"] != "insufficient_data":
            return "change_plan"
        # Ждать есть смысл, только если вопрос по каждому предмету кому-то задан.
        asked = {subject(self._event(request_id)["payload"]) for request_id in self.waits}
        pending = set(result["pending"])
        return "wait_for_response" if pending and pending <= asked else "resolve_manually"

    def _chain(self, event_id):
        """От причины к решению: риск, запрос, новый факт, ответ, допуск."""
        known, chain = {e["event_id"]: e for e in self.events}, []
        while event_id in known:
            chain.append(event_id)
            event_id = known.pop(event_id)["causation_id"]
        return chain[::-1]


def _parse(model, data, prefix=None):
    try:
        return model.model_validate(data)
    except ValidationError as exc:
        where = exc.errors(include_input=False)[0]
        # Имя лишнего поля само может быть закрытым сведением.
        field = None if where["type"] == "extra_forbidden" else ".".join(
            str(part) for part in (prefix, *where["loc"]) if part is not None)
        raise ProcessError("invalid_fact", field, "Проверьте поля ответа.") from None


def _two(value):
    return str(Decimal(value).quantize(Decimal("0.01"), ROUND_HALF_UP))
