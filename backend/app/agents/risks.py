"""Учебная матрица рисков 3 × 3 (ТЗ, раздел 11).

Баллы задают срочность реакции. В расчёт бюджета они не передаются: туда идёт
только подтверждённое изменение мощности, цены или срока.
"""
from decimal import Decimal, InvalidOperation
from typing import Annotated, Literal, Optional

from pydantic import AfterValidator, Field, model_validator

from .contract import Day, Strict, Text

METHOD = {"code": "NG-RISK-1", "name": "Учебная матрица 3 × 3",
          "basis": "ГОСТ Р ИСО 31000-2019, ГОСТ Р 58771-2019; пороги предложены для проекта"}
CATEGORIES = ("кадровый", "технологический", "инфраструктурный", "спрос", "ликвидность",
              "финансовый")


def _amount(value):
    try:
        number = Decimal(value)
    except InvalidOperation:
        raise ValueError("нужно число") from None
    if not number.is_finite() or number < 0:
        raise ValueError("нужно неотрицательное число")
    return value


def _percent(value):
    if Decimal(_amount(value)) > 100:
        raise ValueError("не больше 100")
    return value


Line = Annotated[Text, Field(max_length=500)]


class Risk(Strict):
    code: Annotated[str, Field(pattern=r"^[A-Z0-9-]{2,20}$")]
    event: Line
    category: Literal[CATEGORIES]
    cause: Optional[Line] = None
    consequence: Optional[Line] = None
    project_code: Optional[Annotated[Text, Field(max_length=20)]] = None
    territory: Annotated[Text, Field(max_length=100)] = "NG"
    probability_pct: Optional[Annotated[str, AfterValidator(_percent)]] = None
    probability_basis: Optional[Line] = None
    impact_class: Optional[Annotated[int, Field(ge=1, le=3)]] = None
    threatens_guarantee: bool = False
    stress_damages: Annotated[list[Annotated[str, AfterValidator(_amount)]], Field(max_length=10)] = []
    owner_name: Optional[Annotated[Text, Field(max_length=100)]] = None
    measure: Optional[Line] = None
    review_date: Optional[Day] = None
    residual: Optional[Line] = None
    shared_summary: Optional[Line] = None  # только это видит Минфин

    @model_validator(mode="after")
    def complete(self):
        if self.probability_pct is not None and not self.probability_basis:
            raise ValueError("вероятность без основания")
        score = assess(self.model_dump())["score"]
        if score and score >= 3 and not (self.measure and self.owner_name and self.review_date):
            raise ValueError("нужны мера, ответственный и срок")
        return self


def assess(risk):
    """Оценка по матрице. Без истории вероятность неизвестна, а не равна нулю."""
    probability, impact = risk["probability_pct"], risk["impact_class"]
    if probability is None or impact is None:
        if risk["stress_damages"]:
            step = "approve_reserve"  # ущерб известен по сценариям, резерв утверждают люди
        else:
            step = "request_range"
        return {"probability_class": None, "score": None, "reaction": "not_assessed",
                "next_step": step, "check_required": risk["threatens_guarantee"]}
    percent = Decimal(probability)
    level = 1 if percent <= 10 else 2 if percent <= 30 else 3
    score = level * impact
    reaction = "observe" if score <= 2 else "act" if score <= 4 else "escalate"
    return {"probability_class": level, "score": score, "reaction": reaction,
            "next_step": {"observe": "review_on_date", "act": "apply_measure",
                          "escalate": "escalate"}[reaction],
            "check_required": risk["threatens_guarantee"]}
