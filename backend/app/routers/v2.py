"""API версии 2: вход, планы expanded_v2 и согласование между ведомствами."""
from datetime import date
from typing import Annotated, Any, Dict, List, Literal, Optional, Union

from urllib.parse import unquote

from fastapi import APIRouter, Header, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, HttpUrl

from ..adapters.income_import import MAX_FILE
from ..adapters.protocol import to_csv
from ..errors import ApiError
from ..services import (aid_service, approval_service, auth_service, catalog_service, comparison_service,
                        execution_service, income_service, knowledge_service, process_service, protocol_service, risk_service)
from .access import User
from ..services import competition_service

router = APIRouter(prefix="/v2")


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Login(Body):
    login: str = Field(max_length=100)
    password: str = Field(max_length=200)


class NewPlan(Body):
    name: Optional[str] = Field(default=None, max_length=200)
    profile: Literal["expanded_v2", "report_v2", "state_v1", "transport_v1"] = "expanded_v2"
    scenario_codes: Optional[List[str]] = Field(default=None, min_length=1, max_length=4)
    weights_version: Optional[int] = Field(default=None, ge=1)


class Criterion(Body):
    importance: int = Field(strict=True, ge=0, le=4)
    consequence: int = Field(strict=True, ge=0, le=4)
    days_left: int = Field(strict=True, ge=0, le=36500)
    horizon_days: int = Field(strict=True, ge=1, le=36500)
    scale_width: str = Field(pattern=r"^\d{1,12}(\.\d{1,8})?$")
    demand: int = Field(strict=True, ge=0, le=10**12)
    unmet: int = Field(strict=True, ge=0, le=10**12)


class Weights(Body):
    criteria: Dict[str, Criterion] = Field(min_length=4, max_length=4)


class ApproveWeights(Weights):
    based_on: int = Field(ge=0)
    reason: str = Field(min_length=1, max_length=500)


class Change(Body):
    object: str
    field: str
    value: Any


class PlanChanges(Body):
    revision: int
    # Обязательна, если роспись плана уже подписана.
    reason: Optional[str] = Field(default=None, max_length=500)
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


class Decision(Body):
    verdict: Literal["approved", "returned"]
    reason: Optional[str] = Field(default=None, max_length=500)


Document = Annotated[str, Field(min_length=1, max_length=200, pattern=r"\S")]
Amount = Annotated[str, Field(pattern=r"^\d{1,12}(\.\d{1,6})?$")]


class NewFact(Body):
    goal: str
    period: str
    value: int = Field(ge=0, le=10 ** 12, strict=True)
    evidence_code: Document
    corrects: Optional[int] = None


class NewPayment(Body):
    kind: Literal["payment", "flow"] = "payment"
    code: str
    due: Literal["2027-03-31", "2027-06-30", "2027-12-31"]
    amount: Amount
    paid_on: date
    evidence_code: Document
    corrects: Optional[int] = None


class NewClaim(Body):
    source: Literal["RESERVE", "AID"] = "RESERVE"
    event: Document
    amount: Amount
    due: Literal["2027-03-31", "2027-06-30", "2027-12-31"]
    evidence_code: Document
    corrects: Optional[int] = None


class Authority(Body):
    amount: Amount
    basis: Document


class AidPayment(Body):
    amount: Amount
    cash: Amount
    paid_on: date
    evidence_code: Document
    corrects: Optional[int] = None


class Explanation(Body):
    reason: Annotated[str, Field(min_length=3, max_length=500, pattern=r"\S")]
    measure: Annotated[str, Field(min_length=3, max_length=500, pattern=r"\S")]
    responsible: Document
    due_on: date


class Increment(Body):
    project: Document
    article: Document
    expected: Amount
    included: Optional[Amount] = None


class NextYear(Body):
    increments: List[Increment] = Field(default=[], max_length=100)


class Publish(Body):
    revision: int


class AddEdge(Body):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    op: Literal["add"]
    relation: str
    start: str = Field(alias="from")
    end: str = Field(alias="to")
    public: bool = True
    note: Optional[str] = Field(default=None, max_length=300)
    valid_from: Optional[date] = None
    valid_until: Optional[date] = None
    territory: Literal["*", "NG", "NORTH", "SOUTH"] = "*"
    purpose: Literal["*", "process", "inspection"] = "*"


class CloseEdge(Body):
    op: Literal["close"]
    edge_id: int


class GraphDraft(Body):
    based_on: int
    basis: str = Field(min_length=3, max_length=500)
    changes: List[Annotated[Union[AddEdge, CloseEdge], Field(discriminator="op")]] = Field(
        min_length=1, max_length=50)


class DraftReturn(Body):
    reason: Annotated[str, Field(min_length=3, max_length=500, pattern=r"\S")]


class NormRef(Body):
    title: str = Field(min_length=1, max_length=200)
    url: HttpUrl


class NormVersion(Body):
    version: int
    body: str = Field(min_length=3, max_length=2000)
    clause: str = Field(min_length=1, max_length=300)
    refs: List[NormRef] = Field(max_length=10)
    effective_from: str


class RiskBody(Body):
    version: int = Field(ge=0)
    risk: Dict[str, Any] = Field(max_length=40)


Key = Annotated[Optional[str], Header(alias="Idempotency-Key")]


class Passport(Body):
    version: int = Field(ge=0)
    status: Literal["training", "confirmed", "excluded"]
    base: Optional[Amount] = None
    minimum: Optional[Amount] = None
    target: Optional[Amount] = None
    ceiling: Optional[Amount] = None
    source: Optional[str] = Field(default=None, max_length=200)
    reason: Optional[str] = Field(default=None, max_length=500)


class IndicatorValue(Body):
    kind: Literal["plan", "fact"]
    period: str = Field(max_length=10)
    # Состав зависит от способа свёртки, его проверяет adapters/catalog.py.
    parts: Dict[str, Any] = Field(max_length=6)
    evidence_code: Document
    corrects: Optional[int] = None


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


@router.get("/goal-weights", tags=["v2: планы"])
def weights(user: User):
    return competition_service.weights(user)


@router.post("/goal-weights/preview", tags=["v2: планы"])
def preview_weights(body: Weights, user: User):
    return competition_service.preview(user, body.model_dump()["criteria"])


@router.post("/goal-weights", tags=["v2: планы"])
def approve_weights(body: ApproveWeights, user: User, response: Response, key: Key = None):
    data = body.model_dump()
    return _reply(response, process_service.idempotent(
        user, key, "weights.approve", data, lambda conn: competition_service.approve(conn, user, data)))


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


@router.get("/runs/{run_id}/control", tags=["v2: утверждение"])
def get_checks(run_id: int, user: User):
    return approval_service.get_checks(user, run_id)


@router.post("/runs/{run_id}/decisions", status_code=201, tags=["v2: утверждение"])
def decide(run_id: int, body: Decision, user: User, response: Response, key: Key = None):
    return _reply(response, approval_service.decide(user, key, run_id, body.model_dump()))


@router.get("/plans/{plan_id}/allocations", tags=["v2: утверждение"])
def list_allocations(plan_id: int, user: User):
    return approval_service.list_allocations(user, plan_id)


@router.get("/plans/{plan_id}/comparison", tags=["v2: сравнение"])
def compare_versions(plan_id: int, user: User, base: Optional[int] = None, other: Optional[int] = None):
    return comparison_service.compare_versions(user, plan_id, base, other)


@router.get("/runs/{run_id}/compare", tags=["v2: сравнение"])
def compare_runs(run_id: int, other_id: int, user: User):
    return comparison_service.compare_runs(user, run_id, other_id)


@router.get("/runs/{run_id}/export", tags=["v2: протокол"], responses={
    200: {"content": {"text/csv": {}, "application/json": {}}}})
def export_protocol(run_id: int, user: User, response: Response, format: Literal["csv", "json"] = "csv"):
    """Протокол по правам на момент скачивания. json — те же разделы для страницы печати и PDF."""
    protocol = protocol_service.export(user, run_id)
    headers = {"Cache-Control": "no-store"}  # после отзыва прав старая копия не должна открыться
    if format == "json":
        response.headers.update(headers)
        return protocol
    return Response(to_csv(protocol), media_type="text/csv; charset=utf-8", headers={
        **headers, "Content-Disposition": f'attachment; filename="{protocol["file_name"]}"'})


@router.get("/runs/{run_id}/sensitivity", tags=["v2: сравнение"])
def get_sensitivity(run_id: int, user: User):
    return comparison_service.get_sensitivity(user, run_id)


@router.get("/processes/{process_id}/execution", tags=["v2: исполнение"])
def get_execution(process_id: str, user: User):
    return execution_service.get_execution(user, process_id)


@router.post("/runs/{run_id}/facts", status_code=201, tags=["v2: исполнение"])
def record_fact(run_id: int, body: NewFact, user: User, response: Response, key: Key = None):
    return _reply(response, execution_service.record_fact(user, key, run_id, body.model_dump(mode="json")))


@router.post("/runs/{run_id}/payments", status_code=201, tags=["v2: исполнение"])
def record_payment(run_id: int, body: NewPayment, user: User, response: Response, key: Key = None):
    return _reply(response, execution_service.record_payment(user, key, run_id, body.model_dump(mode="json")))


@router.get("/processes/{process_id}/aid", tags=["v2: помощь при ЧС"])
def get_aid(process_id: str, user: User):
    return aid_service.get_aid(user, process_id)


@router.post("/runs/{run_id}/claims", status_code=201, tags=["v2: помощь при ЧС"])
def add_claim(run_id: int, body: NewClaim, user: User, response: Response, key: Key = None):
    return _reply(response, aid_service.add_claim(user, key, run_id, body.model_dump()))


@router.post("/runs/{run_id}/claims/{number}/authority", status_code=201, tags=["v2: помощь при ЧС"])
def authorize_claim(run_id: int, number: int, body: Authority, user: User, response: Response, key: Key = None):
    return _reply(response, aid_service.authorize(user, key, run_id, number, body.model_dump()))


@router.get("/runs/{run_id}/claims/{number}/payable", tags=["v2: помощь при ЧС"])
def check_claim(run_id: int, number: int, cash: Amount, user: User):
    return aid_service.check(user, run_id, number, cash)


@router.post("/runs/{run_id}/claims/{number}/payments", status_code=201, tags=["v2: помощь при ЧС"])
def pay_claim(run_id: int, number: int, body: AidPayment, user: User, response: Response, key: Key = None):
    return _reply(response, aid_service.pay(user, key, run_id, number, body.model_dump(mode="json")))


@router.post("/deviations/{deviation_id}/answers", status_code=201, tags=["v2: исполнение"])
def explain_deviation(deviation_id: int, body: Explanation, user: User, response: Response, key: Key = None):
    return _reply(response, execution_service.answer(user, key, deviation_id, body.model_dump(mode="json")))


@router.post("/plans/{plan_id}/next-year", tags=["v2: исполнение"])
def next_year(plan_id: int, body: NextYear, user: User):
    return execution_service.next_year(user, plan_id, body.model_dump())


@router.get("/risks", tags=["v2: риски"])
def list_risks(user: User):
    return risk_service.list_risks(user)


@router.get("/risks/{code}/history", tags=["v2: риски"])
def risk_history(code: str, user: User):
    return risk_service.risk_history(user, code)


@router.post("/risks", status_code=201, tags=["v2: риски"])
def save_risk(body: RiskBody, user: User, response: Response, key: Key = None):
    return _reply(response, risk_service.save_risk(user, key, body.risk, body.version))


async def _limited(request, limit):
    """Тело запроса не больше предела. Лишнее не читается и не занимает память."""
    parts, size = [], 0
    async for part in request.stream():
        size += len(part)
        if size > limit:
            raise ApiError(413, "file_too_large", "file", "Файл больше 2 МБ.")
        parts.append(part)
    return b"".join(parts)


@router.post("/imports", status_code=201, tags=["v2: загрузка доходов"], openapi_extra={
    "requestBody": {"required": True, "content": {
        "application/octet-stream": {"schema": {"type": "string", "format": "binary"}}}}})
async def upload_income(plan_id: int, request: Request, user: User, response: Response,
                        key: Key = None, x_file_name: Annotated[str, Header()] = ""):
    """Тело запроса — книга .xlsx. Имя файла передаётся в X-File-Name в процентной записи."""
    content = await _limited(request, MAX_FILE)
    result = await run_in_threadpool(income_service.upload, user, key, plan_id,
                                     unquote(x_file_name), content)
    return _reply(response, result)


@router.get("/imports", tags=["v2: загрузка доходов"])
def list_imports(plan_id: int, user: User):
    return income_service.list_imports(user, plan_id)


@router.get("/imports/{import_id}", tags=["v2: загрузка доходов"])
def get_import(import_id: int, user: User):
    return income_service.get_import(user, import_id)


@router.post("/imports/{import_id}/publish", tags=["v2: загрузка доходов"])
def publish_import(import_id: int, body: Publish, user: User, response: Response, key: Key = None):
    return _reply(response, income_service.publish(user, key, import_id, body.model_dump()))


@router.get("/catalogs/{kind}", tags=["v2: справочники"])
def get_catalog(kind: str, user: User, period: Optional[str] = None):
    return catalog_service.catalog(user, kind, period)


@router.post("/catalogs/indicators/{code}", status_code=201, tags=["v2: справочники"])
def save_passport(code: str, body: Passport, user: User, response: Response, key: Key = None):
    return _reply(response, catalog_service.save_passport(user, key, code, body.model_dump()))


@router.post("/catalogs/indicators/{code}/values", status_code=201, tags=["v2: справочники"])
def save_value(code: str, body: IndicatorValue, user: User, response: Response, key: Key = None):
    return _reply(response, catalog_service.save_value(user, key, code, body.model_dump()))


@router.get("/knowledge/versions", tags=["v2: база знаний"])
def knowledge_versions(user: User):
    return knowledge_service.versions(user)


@router.get("/knowledge/nodes", tags=["v2: база знаний"])
def knowledge_nodes(user: User):
    return knowledge_service.nodes(user)


@router.get("/knowledge/relations", tags=["v2: база знаний"])
def knowledge_relations(user: User):
    return knowledge_service.relations(user)


@router.get("/knowledge/managed", tags=["v2: база знаний"])
def managed_edges(user: User):
    return knowledge_service.managed(user)


@router.get("/knowledge", tags=["v2: база знаний"])
def read_knowledge(root: str, user: User, version: Optional[int] = None, depth: int = 1):
    return knowledge_service.read(user, root, version, depth)


@router.post("/knowledge/versions", status_code=201, tags=["v2: база знаний"])
def draft_knowledge(body: GraphDraft, user: User, response: Response, key: Key = None):
    return _reply(response, knowledge_service.create_draft(user, key, body.model_dump(by_alias=True, mode="json")))


@router.get("/knowledge/drafts", tags=["v2: база знаний"])
def knowledge_drafts(user: User):
    return knowledge_service.drafts(user)


@router.post("/knowledge/{draft_id}/submit", tags=["v2: база знаний"])
def submit_knowledge(draft_id: int, user: User, response: Response, key: Key = None):
    return _reply(response, knowledge_service.submit(user, key, draft_id))


@router.post("/knowledge/{draft_id}/return", tags=["v2: база знаний"])
def return_knowledge(draft_id: int, body: DraftReturn, user: User, response: Response, key: Key = None):
    return _reply(response, knowledge_service.give_back(user, key, draft_id, body.model_dump()))


@router.post("/knowledge/{draft_id}/publish", tags=["v2: база знаний"])
def publish_knowledge(draft_id: int, user: User, response: Response, key: Key = None):
    return _reply(response, knowledge_service.publish(user, key, draft_id))


@router.get("/rules/{code}", tags=["v2: база знаний"])
def rule_card(code: str, user: User, at: Optional[str] = None):
    return knowledge_service.rule(user, code, at)


@router.get("/norms/{code}", tags=["v2: база знаний"])
def norm_card(code: str, user: User, at: Optional[str] = None):
    return knowledge_service.norm(user, code, at)


@router.post("/norms/{code}", status_code=201, tags=["v2: база знаний"])
def add_norm_version(code: str, body: NormVersion, user: User, response: Response, key: Key = None):
    return _reply(response, knowledge_service.add_norm_version(user, key, code,
                                                               body.model_dump(mode="json")))


class SaveCarryover(NextYear):
    preview_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    based_on: int = Field(strict=True, ge=0)


@router.get("/plans/{plan_id}/next-year/draft", tags=["v2: исполнение"])
def get_carryover(plan_id: int, user: User, version: Optional[int] = None):
    return execution_service.get_carryover(user, plan_id, version)


@router.post("/plans/{plan_id}/next-year/draft", status_code=201, tags=["v2: исполнение"])
def save_carryover(plan_id: int, body: SaveCarryover, user: User, response: Response, key: Key = None):
    return _reply(response, execution_service.save_carryover(user, key, plan_id, body.model_dump()))
