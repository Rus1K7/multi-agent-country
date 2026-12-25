from fastapi import APIRouter

from ..schemas import FactRequest
from ..services import fact_service, run_service

router = APIRouter(prefix="/runs", tags=["runs"])


@router.get("/{run_id}")
def get_run(run_id: int):
    return run_service.get_run(run_id)


@router.post("/{run_id}/copy", status_code=201)
def copy_run(run_id: int):
    return run_service.copy_run(run_id)


@router.post("/{run_id}/facts", status_code=201)
def add_fact(run_id: int, payload: FactRequest):
    return fact_service.add_fact(run_id, payload.model_dump())
