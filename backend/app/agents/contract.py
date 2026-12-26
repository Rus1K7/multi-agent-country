"""Контракт сообщений. Совпадает с docs/contracts/event.schema.json (проверяют тесты).

Ошибка содержит только код: значения из отклонённого сообщения не должны попасть
ни в журнал, ни в ответ.
"""
from datetime import date, datetime, timezone
from typing import Annotated, Literal, Optional

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, ValidationError

SCHEMA_VERSION = "1.0"
SYSTEM = "SYSTEM"  # сам диспетчер: начало процесса, риск, новый факт владельца


class Rejected(Exception):
    """Сообщение не принято к доставке."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


def parse_time(value):
    moment = datetime.fromisoformat(value)
    if moment.tzinfo is None:
        raise ValueError("нужен часовой пояс")
    return moment.astimezone(timezone.utc)


def _time(value):
    parse_time(value)
    return value


def _day(value):
    if date.fromisoformat(value).isoformat() != value:
        raise ValueError("нужна дата ГГГГ-ММ-ДД")
    return value


Text = Annotated[str, Field(min_length=1)]
Count = Annotated[int, Field(ge=0)]
UtcTime = Annotated[str, AfterValidator(_time)]
Day = Annotated[str, AfterValidator(_day)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Envelope(Strict):
    schema_version: Literal["1.0"]
    event_id: Text
    process_id: Text
    plan_id: Count
    revision: Count
    knowledge_version: Count
    rules_version: Count
    policy_version: Count
    fact_version: Count
    created_at: UtcTime
    valid_until: UtcTime
    correlation_id: Text
    causation_id: Text
    reply_to: Optional[Text]
    sender: Text
    recipient: Text
    type: Text
    purpose: Text
    payload: dict


class About(Strict):
    project_code: Text
    unit: Literal["patient"]
    territory: Text


class GuaranteeRequest(About):
    minimum: Count
    deadline: Day


class GuaranteeResponse(About):
    guaranteed: Count
    confirmation: Literal["confirmed"]
    evidence_code: Text


class GuaranteeUnknown(About):
    reason_code: Text


class AdmissionDecision(About):
    minimum: Count
    guaranteed: Count
    forecast: Count
    decision: Literal["allowed", "denied"]
    rule_code: Text


class ProcessStarted(Strict):
    profile: Text


class RiskDetected(Strict):
    project_code: Text
    risk_code: Text


class EvidenceRecorded(Strict):
    project_code: Text


PAYLOADS = {
    "guarantee.request": GuaranteeRequest,
    "guarantee.response": GuaranteeResponse,
    "guarantee.unknown": GuaranteeUnknown,
    "admission.decision": AdmissionDecision,
    # Внутренние события диспетчера, ведомствам друг от друга не приходят.
    "process.started": ProcessStarted,
    "risk.detected": RiskDetected,
    "evidence.recorded": EvidenceRecorded,
}
INTERNAL = {"process.started", "risk.detected", "evidence.recorded"}
REQUESTS = {"guarantee.request"}
FINAL_REPLIES = {"guarantee.response"}
REPLIES = FINAL_REPLIES | {"guarantee.unknown", "evidence.recorded"}


def _parse(model, data):
    try:
        model.model_validate(data)
    except ValidationError as exc:
        extra = any(e["type"] == "extra_forbidden" for e in exc.errors(include_input=False))
        code = "forbidden_field" if extra else "invalid_message"
    else:
        return
    raise Rejected(code)


def check_event(event):
    """Структура сообщения. Права отправителя проверяет policy.check_grant."""
    _parse(Envelope, event)
    payload = PAYLOADS.get(event["type"])
    if payload is None:
        raise Rejected("unknown_type")
    _parse(payload, event["payload"])
    if (event["reply_to"] is not None) != (event["type"] in REPLIES):
        raise Rejected("invalid_message")
    if (event["sender"] == SYSTEM) != (event["type"] in INTERNAL):
        raise Rejected("invalid_message")
