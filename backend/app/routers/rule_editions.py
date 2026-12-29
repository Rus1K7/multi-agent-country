"""Согласование параметров правил экспертной системы."""
from datetime import date
from typing import Annotated, Optional

from fastapi import APIRouter, Response
from pydantic import Field

from ..services import rule_editions as service
from .access import User
from .v2 import Body, DraftReturn, Key, _reply

router = APIRouter(prefix="/v2/rule-editions", tags=["v2: редакции правил"])

TestCode = Annotated[str, Field(pattern=r"^(S[0-3]|[LT]0[1-8]|R0[1-6]|A(0[1-9]|1[0-2])|B0[1-4]|M(0[1-9]|[1-3][0-9]|4[0-4]))$")]


class Draft(Body):
    code: str = Field(min_length=1, max_length=50)
    based_on: int = Field(ge=1, strict=True)
    priority: int = Field(ge=0, le=1000, strict=True)
    basis: str = Field(min_length=3, max_length=500, pattern=r"\S")
    tests: list[TestCode] = Field(min_length=1, max_length=86)
    threshold_pct: Optional[int] = Field(default=None, ge=0, le=100, strict=True)


class Approval(Body):
    effective_from: date


@router.get("")
def overview(user: User, code: Optional[str] = None):
    return service.overview(user, code)


@router.post("", status_code=201)
def create(user: User, response: Response, body: Draft, key: Key = None):
    return _reply(response, service.create(user, key, body.model_dump()))


@router.post("/{edition_id}/check")
def check(user: User, response: Response, edition_id: int, body: Body, key: Key = None):
    return _reply(response, service.decide(user, key, edition_id, "check", body.model_dump()))


@router.post("/{edition_id}/approve")
def approve(user: User, response: Response, edition_id: int, body: Approval, key: Key = None):
    return _reply(response, service.decide(user, key, edition_id, "approve", body.model_dump(mode="json")))


@router.post("/{edition_id}/return")
def give_back(user: User, response: Response, edition_id: int, body: DraftReturn, key: Key = None):
    return _reply(response, service.decide(user, key, edition_id, "return", body.model_dump()))
