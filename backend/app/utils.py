"""Денежные и числовые помощники. Все суммы храним как Decimal, в JSON — строки."""
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation


def parse_decimal(value):
    if isinstance(value, Decimal):
        return value
    if isinstance(value, bool) or value is None:
        raise InvalidOperation(value)
    if isinstance(value, (int, float)):
        value = str(value)
    if not isinstance(value, str) or value.strip() == "":
        raise InvalidOperation(value)
    number = Decimal(value.strip())
    if not number.is_finite():
        raise InvalidOperation(value)
    return number


def is_number(value):
    try:
        parse_decimal(value)
        return True
    except (InvalidOperation, ValueError):
        return False


def fmt_decimal(value):
    number = parse_decimal(value)
    if number == 0:
        return "0"
    text = format(number, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    if text in ("", "-0"):
        return "0"
    return text


def money_str(value):
    return fmt_decimal(parse_decimal(value))


def int_value(value):
    number = parse_decimal(value)
    if number != number.to_integral_value():
        raise InvalidOperation(value)
    return int(number)


def to_db_number(value):
    if value is None or (isinstance(value, str) and value.strip() == ""):
        return None
    try:
        return parse_decimal(value)
    except InvalidOperation:
        return None


def number_to_str(value):
    if value is None:
        return None
    if isinstance(value, Decimal):
        return fmt_decimal(value)
    return fmt_decimal(Decimal(str(value)))


def now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def to_iso(value):
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
