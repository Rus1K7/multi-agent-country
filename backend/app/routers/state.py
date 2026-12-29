"""API учебного государства. Инициатор и права выводятся только из сессии."""
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Response
from pydantic import Field

from .access import User
from .v2 import Body, Decision, Document, Key, _reply
from ..services import chambers, state_service as state
from ..services.process_service import idempotent

router = APIRouter(prefix="/v2",tags=["Государство"])
Month = Annotated[str, Field(pattern=r"^2027-(0[1-9]|1[0-2])$")]
Version = Annotated[int, Field(ge=0,strict=True)]


class Request(Body):
    route_id: str = Field(pattern=r"^R[0-9]{3,5}$")
    period: Month
    territory: Literal["NG"]
    due_at: str
    profile_version: Version


class Report(Body):
    topic: Document
    period: Month
    territory: Literal["NG"]
    status: Literal["ready","needs_review","no_data"]
    as_of: str
    valid_until: str
    evidence_ref: Document
    expected_version: Version


class Reply(Body):
    decision: Literal["confirm","refuse"]
    report_id: int | None = Field(default=None,ge=1)
    expected_version: Version
    reason_code: Literal["restricted","wrong_period","not_authorized"] | None = None


class Risk(Body):
    period: Month
    action: Literal["act","observe","escalate"]
    auto_request: bool = Field(default=False,strict=True)


class Explanation(Body):
    explanation: Document


class Priority(Body):
    title: Document
    effective: date


class Review(Decision):
    revision: Version


def write(response,user,key,op,body,fn):
    data=body.model_dump(mode="json")
    return _reply(response,idempotent(user,key,op,data,lambda conn:fn(conn,user,data)))


@router.get("/seats")
def seats():
    return state.seats()


@router.get("/directory")
def directory(user:User,q:str="",kind:str="",section:str="",territory:str="",cursor:int=Query(0,ge=0),
              limit:int=Query(100,ge=1,le=500),process_role:str=""):
    return state.directory(user,None,q,kind,section,territory,cursor,limit,process_role)


@router.get("/directory/graph")
def graph(user:User,mode:Literal["structure","exchange","calculation"]="structure",root:str="",
          depth:int=Query(1,ge=0,le=5),version:int|None=None,direction:Literal["in","out","both"]="both"):
    return state.graph(user,mode,root,depth,version,direction)


@router.get("/directory/{code}")
def card(code:str,user:User):
    return state.directory(user,code)


@router.get("/state")
def dashboard(user:User,period:str|None=None):
    return state.dashboard(user,period)


@router.get("/state/decisions")
def personal_history(user:User,cursor:int=Query(0,ge=0)):
    return state.decisions(user,cursor)


@router.get("/status-reports")
def reports(user:User):
    return state.reports(user)


@router.post("/status-reports",status_code=201)
def report(body:Report,user:User,response:Response,key:Key=None):
    return write(response,user,key,"state.report",body,state.report)


@router.get("/exchange/requests")
def inbox(user:User,box:Literal["all","in","out"]="all",state_filter:str=Query("",alias="state"),
          cursor:int=Query(0,ge=0)):
    return state.requests(user,box,state_filter,cursor)


@router.get("/exchange/requests/{number}")
def show(number:int,user:User):
    return state.requests(user,"all","",rid=number)


@router.post("/exchange/requests",status_code=202)
def send(body:Request,user:User,response:Response,key:Key=None):
    return write(response,user,key,"state.send",body,state.request_status)


@router.post("/exchange/requests/{number}/reply",status_code=202)
def reply(number:int,body:Reply,user:User,response:Response,key:Key=None):
    return write(response,user,key,f"state.reply:{number}",body,lambda c,u,b:state.respond(c,u,number,b))


@router.post("/state/risks",status_code=201)
def risk(body:Risk,user:User,response:Response,key:Key=None):
    return write(response,user,key,"state.risk",body,state.risk)


@router.post("/state/tasks/{number}",status_code=201)
def explain(number:int,body:Explanation,user:User,response:Response,key:Key=None):
    return write(response,user,key,f"state.explain:{number}",body,lambda c,u,b:state.explain(c,u,number,b))


@router.post("/state/priorities",status_code=201)
def priority(body:Priority,user:User,response:Response,key:Key=None):
    return write(response,user,key,"state.priority",body,state.priority)


@router.get("/chambers")
def chamber_queue(user:User):
    return chambers.get(user)


@router.get("/runs/{run_id}/chambers")
def history(run_id:int,user:User):
    return chambers.get(user,run_id)


@router.post("/runs/{run_id}/chambers",status_code=201)
def decide(run_id:int,body:Review,user:User,response:Response,key:Key=None):
    return write(response,user,key,f"state.chamber:{run_id}",body,lambda c,u,b:chambers.decide(c,u,run_id,b))
