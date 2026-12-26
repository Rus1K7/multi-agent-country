"""API версии 2: вход, планы expanded_v2 и согласование между ведомствами."""
from typing import Annotated, Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, Response
from pydantic import BaseModel, ConfigDict, Field

from ..errors import ApiError
from ..services import auth_service, process_service, risk_service

router = APIRouter(prefix="/v2")


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Login(Body):
    login: str = Field(max_length=100)
    password: str = Field(max_length=200)


class NewPlan(Body):
    name: Optional[str] = Field(default=None, max_length=200)


class Change(Body):
    object: str
    field: str
    value: Any


class PlanChanges(Body):
    revision: int
    changes: List[Change] = Field(min_length=1, max_length=50)


class NewProcess(Body):
    revision: int
    profile: str
    scenario_codes: List[str] = Field(min_length=1)
    knowledge_version: int = Field(ge=1)


class Answer(Body):
    revision: int
    reply_to: str
    # Состав зависит от запроса, его проверяет контракт агентов (contract.ANSWERS).
    fact: Dict[str, Any] = Field(max_length=20)


class RiskBody(Body):
    version: int = Field(ge=0)
    risk: Dict[str, Any] = Field(max_length=40)


def current_user(authorization: Annotated[Optional[str], Header()] = None):
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise ApiError(401, "unauthorized", None, "Войдите в систему.")
    return auth_service.authenticate(token)


User = Annotated[dict, Depends(current_user)]
Key = Annotated[Optional[str], Header(alias="Idempotency-Key")]


def _reply(response, result):
    response.status_code, payload = result
    return payload


@router.post("/sessions", status_code=201, tags=["v2: вход"])
def login(body: Login):
    return auth_service.login(body.login, body.password)


@router.get("/me", tags=["v2: вход"])
def me(user: User):
    return auth_service.describe(user)


@router.delete("/sessions/current", status_code=204, tags=["v2: вход"])
def logout(user: User):
    auth_service.logout(user)


@router.get("/plans", tags=["v2: планы"])
def list_plans(user: User):
    return process_service.list_plans(user)


@router.post("/plans", status_code=201, tags=["v2: планы"])
def create_plan(body: NewPlan, user: User, response: Response, key: Key = None):
    return _reply(response, process_service.create_plan(user, key, body.model_dump()))


@router.get("/plans/{plan_id}", tags=["v2: планы"])
def get_plan(plan_id: int, user: User):
    return process_service.get_plan(user, plan_id)


@router.patch("/plans/{plan_id}", tags=["v2: планы"])
def change_plan(plan_id: int, body: PlanChanges, user: User, response: Response, key: Key = None):
    return _reply(response, process_service.change_plan(user, key, plan_id, body.model_dump()))


@router.post("/plans/{plan_id}/processes", status_code=202, tags=["v2: согласование"])
def start(plan_id: int, body: NewProcess, user: User, response: Response, key: Key = None):
    return _reply(response, process_service.start(user, key, plan_id, body.model_dump()))


@router.get("/processes", tags=["v2: согласование"])
def list_processes(user: User):
    return process_service.list_processes(user)


@router.get("/processes/{process_id}", tags=["v2: согласование"])
def get_process(process_id: str, user: User):
    return process_service.get_process(user, process_id)


@router.get("/processes/{process_id}/events", tags=["v2: согласование"])
def get_events(process_id: str, user: User, after: Optional[str] = None):
    return process_service.get_events(user, process_id, after)


@router.post("/processes/{process_id}/responses", status_code=202, tags=["v2: согласование"])
def respond(process_id: str, body: Answer, user: User, response: Response, key: Key = None):
    return _reply(response, process_service.respond(user, key, process_id, body.model_dump()))


@router.get("/runs/{run_id}", tags=["v2: согласование"])
def get_run(run_id: int, user: User):
    return process_service.get_run(user, run_id)


@router.get("/risks", tags=["v2: риски"])
def list_risks(user: User):
    return risk_service.list_risks(user)


@router.get("/risks/{code}/history", tags=["v2: риски"])
def risk_history(code: str, user: User):
    return risk_service.risk_history(user, code)


@router.post("/risks", status_code=201, tags=["v2: риски"])
def save_risk(body: RiskBody, user: User, response: Response, key: Key = None):
    return _reply(response, risk_service.save_risk(user, key, body.risk, body.version))
