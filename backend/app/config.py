import os

DEFAULT_DATABASE_URL = "postgresql://nordgard:nordgard@localhost:5433/nordgard"
DEFAULT_CORS = "http://localhost:5173,http://127.0.0.1:5173,http://127.0.0.1:4173"


def database_url():
    return os.getenv("DATABASE_URL", DEFAULT_DATABASE_URL)


def demo_password():
    """Общий пароль учебных входов. Пусто — учебные входы не создаются."""
    return os.getenv("DEMO_PASSWORD", "")


def cors_origins():
    raw = os.getenv("CORS_ORIGINS", DEFAULT_CORS)
    return [origin.strip() for origin in raw.split(",") if origin.strip()]
