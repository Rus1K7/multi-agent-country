"""Общий обработчик всех ведомств. Чем агенты отличаются, решают их правила и факты."""
import copy

from .contract import PAYLOADS, REPLIES, REQUESTS, subject
from .rules import RuleConflict, infer

CONTROL = "CONTROL"  # контролёр: люди, которым передают спорное решение


def new_state(agency):
    return {"agency": agency, "step": 0, "projects": {}, "sent": {}, "received": {}}


def handle(state, event, permitted_facts, rules):
    """Новое состояние, выводы, объяснения и исходящие сообщения.

    Чистая функция: без сети, базы и часов (время приходит в permitted_facts["now"]).
    Повтор с теми же входами даёт те же event_id, поэтому после сбоя второй
    исходящей реакции не будет."""
    state = copy.deepcopy(state)
    state["step"] += 1
    facts = dict(permitted_facts)
    now = facts.pop("now")
    request = None
    if event["type"] in REPLIES:
        request = {**state["sent"], **state["received"]}.get(event["reply_to"])
    if event["type"] in REQUESTS:
        state["received"][event["event_id"]] = copy.deepcopy(event)

    result = {"state": state, "derived": {}, "explanations": [], "outgoing": [],
              "skipped": [], "recalculate": False, "escalation": None}
    try:
        derived, trace, actions, skipped = infer(rules, event, request, facts, now)
    except RuleConflict as conflict:
        # Произвольного выбора нет: решение передаётся контролёру, сообщений нет.
        result["escalation"] = {"to": CONTROL, "reason": "rule_conflict",
                                "field": conflict.field, "rules": conflict.codes}
        return result

    escalations = [rule["code"] for rule, action in actions if action["action"] == "escalate"]
    if escalations:
        result.update(explanations=trace, skipped=skipped,
                      escalation={"to": CONTROL, "reason": "rule_review", "rules": escalations})
        return result
    result.update(derived={k: v["value"] for k, v in derived.items()},
                  explanations=trace, skipped=skipped)
    about = subject(event["payload"])
    if about and derived:
        _remember(state, about, event, derived)
    values = {**event["payload"], **(request["payload"] if request else {}), **facts,
              **result["derived"]}
    for rule, action in actions:
        if action["action"] == "recalculate":
            result["recalculate"] = True
            continue
        message = _message(state, event, request, rule, action, values, now,
                           len(result["outgoing"]) + 1)
        if message["type"] in REQUESTS:
            state["sent"][message["event_id"]] = copy.deepcopy(message)
        result["outgoing"].append(message)
    return result


def _remember(state, about, event, derived):
    """Новый ответ на тот же вопрос отменяет прежние выводы из старого ответа."""
    basis = event["reply_to"] or event["type"]
    kept = {f: row for f, row in state["projects"].get(about, {}).items()
            if row["basis"] != basis}
    for field, row in derived.items():
        kept[field] = {"value": row["value"], "rule": row["rule"], "version": row["version"],
                       "event_id": event["event_id"], "basis": basis}
    state["projects"][about] = kept


def _message(state, event, request, rule, action, values, now, index):
    """Конверт наследует версии и диалог; поля содержимого заданы контрактом."""
    names = action.get("payload", {})
    values = {**values, "rule_code": rule["code"]}
    payload = {}
    for field in PAYLOADS[action["type"]].model_fields:
        value = values.get(names.get(field, field))
        if value is not None:
            payload[field] = value
    reply_to = None
    if action["type"] in REPLIES:
        reply_to = event["event_id"] if event["type"] in REQUESTS else event["reply_to"]
    return {
        **{k: event[k] for k in ("schema_version", "process_id", "plan_id", "revision",
                                 "knowledge_version", "rules_version", "policy_version",
                                 "fact_version", "correlation_id")},
        "event_id": f"{event['event_id']}.{index}",
        "created_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "valid_until": values.get(action.get("valid_until")) or event["valid_until"],
        "causation_id": event["event_id"],
        "reply_to": reply_to,
        "sender": state["agency"],
        # Поставщика и регион заранее не знает никто: их называет граф.
        "recipient": action.get("recipient") or values[action["recipient_from"]],
        "type": action["type"],
        "purpose": action.get("purpose", rule.get("applies_to")),
        "payload": payload,
    }
