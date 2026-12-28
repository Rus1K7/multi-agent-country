from typing import Any, Dict

from fastapi import APIRouter, Body, Depends

from ..schemas import CreatePlanRequest, RunRequest
from ..services import plan_service, run_service
from .access import finance_desk

router = APIRouter(prefix="/plans", tags=["plans"], dependencies=[Depends(finance_desk)])


@router.get("")
def list_plans():
    return plan_service.list_plans()


@router.post("", status_code=201)
def create_plan(payload: CreatePlanRequest):
    return plan_service.create_plan(payload.model_dump())


@router.get("/{plan_id}")
def get_plan(plan_id: int, revision: int | None = None):
    return plan_service.get_plan(plan_id, revision)


@router.put("/{plan_id}")
def save_plan(plan_id: int, payload: Dict[str, Any] = Body(...)):
    return plan_service.save_plan(plan_id, payload)


@router.post("/{plan_id}/runs", status_code=201)
def create_run(plan_id: int, payload: RunRequest):
    return run_service.run_plan(plan_id, payload.model_dump())


@router.get("/{plan_id}/runs")
def list_runs(plan_id: int):
    return run_service.list_runs(plan_id)
