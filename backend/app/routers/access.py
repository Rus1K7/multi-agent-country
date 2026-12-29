"""Кто делает запрос. Общая проверка входа для старых и новых маршрутов."""
from typing import Annotated, Optional

from fastapi import Depends, Header, Request

from ..errors import ApiError
from ..services import auth_service


def current_user(authorization: Annotated[Optional[str], Header()] = None):
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise ApiError(401, "unauthorized", None, "Войдите в систему.")
    return auth_service.authenticate(token)


User = Annotated[dict, Depends(current_user)]


def finance_desk(request: Request, user: User):
    """Первая версия приложения — рабочее место Минфина: сметы и лимиты видит только он.

    Руководитель читает, а готовит план сотрудник, как и в новых маршрутах."""
    if user["agency"] != "FINANCE":
        raise ApiError(403, "forbidden", None, "Это рабочее место Минфина. Войдите как его сотрудник.")
    if request.method != "GET" and user["role"] != "officer":
        raise ApiError(403, "forbidden", None, "План готовит сотрудник Минфина, руководитель его подписывает.")
