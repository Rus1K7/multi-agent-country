import logging
import os
import uuid
from contextlib import asynccontextmanager

import psycopg2
from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import cors_origins, demo_password
from .dao.migrations import migrate
from .errors import ApiError, AppError
from .routers import health, plans, rule_editions, runs, v2, state
from .services import auth_service, process_service

log = logging.getLogger("nordgard")


@asynccontextmanager
async def lifespan(_: FastAPI):
    worker = None
    try:
        if os.getenv("DATABASE_PREPARED") == "1":
            from .prepare_database import check_runtime
            check_runtime()
        else:
            migrate()
            if demo_password():
                auth_service.ensure_demo_users(demo_password())
        worker = process_service.Worker()
        worker.start()
    except psycopg2.OperationalError:
        # /api/health покажет, что базы нет. После её запуска перезапустите сервер.
        log.error("База недоступна: миграции не применены, согласование не работает.")
    yield
    if worker:
        worker.stop()


app = FastAPI(
    lifespan=lifespan,
    title="Нордгард — серверная часть",
    description="Государство, обмен сводками, планы бюджета, расчёт «Альфа» и «Бета», согласование, исполнение.",
    version="2.1.0-local",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(AppError)
async def app_error_handler(request: Request, exc: AppError):
    if exc.errors is not None:
        return JSONResponse(status_code=exc.status_code, content={"errors": exc.errors})
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail or "Ошибка сервера"},
    )


def _api_error(status_code, code, field, message):
    return JSONResponse(status_code=status_code, content={
        "code": code, "field": field, "message": message, "request_id": uuid.uuid4().hex[:12]})


@app.exception_handler(ApiError)
async def api_error_handler(request: Request, exc: ApiError):
    return _api_error(exc.status_code, exc.code, exc.field, exc.message)


@app.exception_handler(RequestValidationError)
async def request_error_handler(request: Request, exc: RequestValidationError):
    if not request.url.path.startswith("/api/v2/"):
        return await request_validation_exception_handler(request, exc)
    # Присланное значение и имя лишнего поля в ответ не попадают.
    first = exc.errors()[0]
    field = None
    if first["type"] != "extra_forbidden":
        field = ".".join(str(part) for part in first["loc"][1:]) or None
    return _api_error(422, "invalid_request", field, "Проверьте поля запроса.")


app.include_router(health.router, prefix="/api")
app.include_router(plans.router, prefix="/api")
app.include_router(runs.router, prefix="/api")
app.include_router(v2.router, prefix="/api")
app.include_router(state.router, prefix="/api")
app.include_router(rule_editions.router, prefix="/api")


@app.get("/")
def root():
    return {"name": "Nordgard API", "docs": "/docs", "api": "/api"}
