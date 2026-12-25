from fastapi import APIRouter

from ..dao import health

router = APIRouter(tags=["health"])


@router.get("/health")
def healthcheck():
    database = health()
    return {"status": "ok", "db": "ok" if database else "error"}
