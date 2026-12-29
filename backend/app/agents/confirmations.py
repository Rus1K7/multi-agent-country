"""Независимые допуски. Единственный итог передаётся существующему расчёту."""
from .contract import subject

BINARY = {"admission", "readiness", "supply", "joint_choice"}


def register(checks, setup, kind, payload, agency):
    if kind not in BINARY:
        return
    key = dict(kind=kind, subject=subject(payload), owner=agency,
               resource=payload.get("resource_code") or payload.get("group_code") or payload.get("risk_code"))
    if any(all(item[k] == v for k,v in key.items()) for item in checks):
        return
    # Для обычного ресурса каждый владелец подтверждает его самостоятельно.
    # Уведомления и проверки, уже входящие в итог другого агента, указываются в профиле.
    roles = [rule["mode"] for rule in setup.get("confirmation_roles", [])
             if all(key[k] == v for k,v in rule.items() if k != "mode")]
    if len(roles)>1 or (roles and roles[0] not in ("required","notify","delegated")):
        raise ValueError("Неоднозначная роль подтверждения")
    checks.append({**key,"mode":roles[0] if roles else "required","answer":None})


def record(checks, event, projects, chain):
    """Только уже доставленные ответы, по которым сработало правило координатора."""
    payload = event["payload"]
    about = subject(payload)
    for check in checks:
        if check["subject"] != about or check["owner"] != event["sender"] or check["mode"]!="required":
            continue
        row = projects.get(about,{}).get(check["kind"])
        if not row or row.get("event_id") != event["event_id"]:
            continue
        resource = payload.get("resource_code") or payload.get("group_code")
        if check["kind"]=="admission":
            resource = next((e["payload"]["risk_code"] for e in chain() if e["type"]=="risk.detected"),None)
        if resource == check["resource"]:
            check["answer"] = dict(event_id=row["event_id"],value=row["value"],
                                   guaranteed=payload.get("guaranteed"))


def group(checks,kind,about):
    return [c for c in checks if c["kind"]==kind and c["subject"]==about and c["mode"]=="required"]


def key(check):
    return {k:check[k] for k in ("kind","subject","resource","owner")}


def aggregate(items):
    values = [(c["answer"] or {}).get("value","unknown") for c in items]
    if not values or "unknown" in values:
        return "unknown"
    return "allowed" if all(v=="allowed" for v in values) else "denied"
