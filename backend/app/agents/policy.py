"""Матрица доступа (ТЗ, раздел 9). Обмен закрыт, пока его не открыла запись."""
from .contract import Rejected, parse_time

ROUTE = ("sender", "recipient", "type", "purpose")


def check_grant(policies, event, now):
    """Разрешены ли маршрут, цель, территория и каждое поле сообщения."""
    for grant in policies["grants"]:
        if (all(grant[key] == event[key] for key in ROUTE)
                and event["payload"].get("territory") in grant["territories"]
                and parse_time(grant["valid_from"]) <= now < parse_time(grant["valid_until"])):
            if set(event["payload"]) <= set(grant["fields"]):
                return grant
            raise Rejected("forbidden_field")
    raise Rejected("no_grant")
