"""Контракт сообщений. Диалог о резерве совпадает с docs/contracts/event.schema.json,
остальные типы описаны в docs/contracts/stage2.schema.json (проверяют тесты).

Ошибка содержит только код: значения из отклонённого сообщения не должны попасть
ни в журнал, ни в ответ.
"""
from datetime import date, datetime, timezone
from typing import Annotated, Literal, Optional, Union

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
Money = Annotated[str, Field(pattern=r"^\d{1,12}(\.\d{1,6})?$")]  # млн, десятичная строка
Rate = Annotated[str, Field(pattern=r"^-?\d{1,3}(\.\d{1,6})?$")]  # проценты, возможен минус
Scenario = Literal["S0", "S1", "S2", "S3"]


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


class Topic(Strict):
    project_code: Text
    territory: Text


class SourceRequest(Topic):
    source_code: Text
    purpose: Text


class SourceDecision(Topic):
    source_code: Text
    decision: Literal["allowed", "denied"]
    rule_code: Text


class SourceUnknown(Topic):
    source_code: Text
    reason_code: Text


class GroupTopic(Topic):
    """Группа получателей обозначена кодом: списка людей в сообщениях нет."""
    other_project: Text
    group_code: Text


class OverlapRequest(GroupTopic):
    period: Text
    seats: Count


class OverlapResponse(GroupTopic):
    overlap: bool
    people: Count
    evidence_code: Text


class OverlapUnknown(GroupTopic):
    reason_code: Text


class JointDecision(GroupTopic):
    decision: Literal["allowed", "denied"]
    rule_code: Text


class ReadinessDecision(Topic):
    resource_code: Text
    decision: Literal["allowed", "denied", "unknown"]
    rule_code: Text
    required: Optional[Count] = None
    confirmed: Optional[Count] = None


class CapacityRequest(Topic):
    resource_code: Text
    unit: Literal["trip"]
    shortage: Annotated[int, Field(gt=0)]
    needed_by: Day


class CapacityResponse(Topic):
    resource_code: Text
    unit: Literal["trip"]
    confirmed_total: Count
    evidence_code: Text


class DisputeStatistics(Topic):
    """Сводка судов по территории поставщика. Дел и сторон в ней нет."""
    resource_code: Text
    supplier: Text
    disputes: Count
    cases: Count
    period: Text


class SupplyTopic(Topic):
    resource_code: Text


class SupplyRequest(SupplyTopic):
    needed_by: Day


class SupplyResponse(SupplyTopic):
    delivery_date: Day
    evidence_code: Text


class SupplyUnknown(SupplyTopic):
    reason_code: Text


class SupplyDecision(SupplyTopic):
    decision: Literal["allowed", "denied"]
    needed_by: Day
    delivery_date: Optional[Day] = None
    rule_code: Text


class AcceptanceReport(Topic):
    indicator_code: Text
    accepted_count: Count
    rule_code: Text


class CofinancingRequest(Topic):
    full_cost: Money
    share_pct: Count
    required_regional: Money


class CofinancingResponse(Topic):
    regional: Money
    evidence_code: Text


class CofinancingUnknown(Topic):
    reason_code: Text


class SubsidyDecision(Topic):
    decision: Literal["allowed", "denied"]
    full_cost: Money
    regional: Money
    federal: Optional[Money] = None
    shortage: Optional[Money] = None
    rule_code: Text


class FundReport(Topic):
    """Итог проверки капитала. Состав портфеля и сделки остаются у управляющего."""
    decision: Literal["allowed", "denied", "unknown"]
    net_assets: Optional[Money] = None
    real_return_pct: Optional[Rate] = None
    liquidity: Optional[Money] = None
    paid: Optional[Money] = None
    capital_gap: Optional[Money] = None
    stressed_scenarios: Optional[list[Scenario]] = None
    rule_code: Text


class EmergencyReport(Topic):
    """Годовые суммы потерь. Сведений о событиях и пострадавших в них нет."""
    decision: Literal["history", "no_history", "unknown"]
    old_claims: Optional[Money] = None
    losses: Optional[Annotated[list[Money], Field(min_length=1, max_length=100)]] = None
    hours_used: Optional[Count] = None
    hours_reserved: Optional[Count] = None
    rule_code: Text


class CashDecision(Topic):
    """Хватает ли целевых денег к сроку. Выписок и реквизитов получателей в нём нет."""
    decision: Literal["allowed", "denied", "unknown"]
    date: Day
    required: Money
    available: Optional[Money] = None
    shortage: Optional[Money] = None
    rule_code: Text


class RateReport(Topic):
    """Опубликованные решения о ключевой ставке. Нет нового решения — нет и трёх полей о нём."""
    decision: Literal["known", "unknown"]
    rate_pct: Optional[Rate] = None
    next_rate_pct: Optional[Rate] = None
    announced: Optional[Day] = None
    effective: Optional[Day] = None
    rule_code: Text


class ProcessStarted(Strict):
    profile: Text


class RiskDetected(Strict):
    project_code: Text
    risk_code: Text


class ProjectSubmitted(Strict):
    project_code: Text


class ResourceCheck(Strict):
    project_code: Text
    resource_code: Text


class OverlapSuspected(Strict):
    project_code: Text
    other_project: Text
    group_code: Text


class SupplyCheck(Strict):
    """manager и supplier — ведомства, найденные по графу."""
    project_code: Text
    resource_code: Text
    manager: Text
    supplier: Text


class AcceptanceCheck(Strict):
    project_code: Text
    indicator_code: Text


class SubsidyCheck(Topic):
    full_cost: Money
    share_pct: Count
    region: Text


class MoneyCheck(Topic):
    """Вопрос об условиях баланса: FUND — фонд, RESERVE — резерв ЧС, RATE — ставка ЦБ."""


class CashCheck(Topic):
    date: Day
    required: Money


class FactRecorded(Strict):
    """Факт против прогноза подписанной версии, в натуральных единицах."""
    indicator_code: Text
    unit: Text
    period: Text
    value: Count
    forecast: Union[Count, Money]
    guaranteed: Union[Count, Money]
    minimum: Union[Count, Money]


class EvidenceRecorded(Strict):
    project_code: Text
    other_project: Optional[Text] = None


# ----- ответы сотрудников -----

class Evidence(Strict):
    evidence_code: Text
    territory: Text
    valid_until: UtcTime


class GuaranteeFact(Evidence):
    guaranteed: Count
    unit: Literal["patient"]


class SourceFact(Evidence):
    allowed_purposes: Annotated[list[Text], Field(max_length=50)]


class OverlapFact(Evidence):
    overlap: bool
    people: Count


class SupplyFact(Evidence):
    delivery_date: Day


class CapacityFact(Evidence):
    unit: Literal["trip"]
    confirmed_total: Count


class CofinancingFact(Evidence):
    regional: Money


# Запрос -> (имя факта, что сообщает сотрудник, что добавляет система).
ANSWERS = {
    "guarantee.request": ("reserve", GuaranteeFact, {"confirmation": "confirmed"}),
    "source.request": ("source_terms", SourceFact, {}),
    "overlap.request": ("group_check", OverlapFact, {}),
    "supply.request": ("supply", SupplyFact, {}),
    "capacity.request": ("capacity", CapacityFact, {}),
    "cofinancing.request": ("cofinancing", CofinancingFact, {}),
}


PAYLOADS = {
    "guarantee.request": GuaranteeRequest,
    "guarantee.response": GuaranteeResponse,
    "guarantee.unknown": GuaranteeUnknown,
    "admission.decision": AdmissionDecision,
    "source.request": SourceRequest,
    "source.decision": SourceDecision,
    "source.unknown": SourceUnknown,
    "overlap.request": OverlapRequest,
    "overlap.response": OverlapResponse,
    "overlap.unknown": OverlapUnknown,
    "joint.decision": JointDecision,
    "readiness.decision": ReadinessDecision,
    "capacity.request": CapacityRequest,
    "capacity.response": CapacityResponse,
    "dispute.statistics": DisputeStatistics,
    "supply.request": SupplyRequest,
    "supply.response": SupplyResponse,
    "supply.unknown": SupplyUnknown,
    "supply.decision": SupplyDecision,
    "acceptance.report": AcceptanceReport,
    "cofinancing.request": CofinancingRequest,
    "cofinancing.response": CofinancingResponse,
    "cofinancing.unknown": CofinancingUnknown,
    "subsidy.decision": SubsidyDecision,
    "fund.report": FundReport,
    "emergency.report": EmergencyReport,
    "cash.decision": CashDecision,
    "rate.report": RateReport,
    # Внутренние события диспетчера, ведомствам друг от друга не приходят.
    "project.submitted": ProjectSubmitted,
    "resource.check": ResourceCheck,
    "overlap.suspected": OverlapSuspected,
    "supply.check": SupplyCheck,
    "acceptance.check": AcceptanceCheck,
    "subsidy.check": SubsidyCheck,
    "fund.check": MoneyCheck,
    "emergency.check": MoneyCheck,
    "cash.check": CashCheck,
    "rate.check": MoneyCheck,
    "fact.recorded": FactRecorded,
    "process.started": ProcessStarted,
    "risk.detected": RiskDetected,
    "evidence.recorded": EvidenceRecorded,
}
INTERNAL = {"process.started", "project.submitted", "risk.detected", "resource.check",
            "overlap.suspected", "supply.check", "acceptance.check", "subsidy.check",
            "fund.check", "emergency.check", "cash.check", "rate.check", "fact.recorded",
            "evidence.recorded"}
REQUESTS = set(ANSWERS)
FINAL_REPLIES = {"guarantee.response", "source.decision", "overlap.response", "supply.response",
                 "cofinancing.response", "capacity.response"}
REPLIES = FINAL_REPLIES | {"guarantee.unknown", "source.unknown", "overlap.unknown",
                           "supply.unknown", "cofinancing.unknown", "evidence.recorded"}


def subject(payload):
    """О чём сообщение: проект B или пара C+D."""
    parts = [payload.get("project_code"), payload.get("other_project")]
    return "+".join(p for p in parts if p) or None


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
