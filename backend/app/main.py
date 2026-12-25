from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import cors_origins
from .errors import AppError
from .routers import health, plans, runs

app = FastAPI(
    title="Нордгард — серверная часть",
    description="Планы бюджета, расчёт «Альфа»/«Бета», история запусков и факты.",
    version="1.0.0",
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


app.include_router(health.router, prefix="/api")
app.include_router(plans.router, prefix="/api")
app.include_router(runs.router, prefix="/api")


@app.get("/")
def root():
    return {"name": "Nordgard API", "docs": "/docs", "api": "/api"}
