class AppError(Exception):
    """Ошибка контроллера: HTTP-код, текстовый detail или массив errors."""

    def __init__(self, status_code, detail=None, errors=None):
        super().__init__(detail or "error")
        self.status_code = status_code
        self.detail = detail
        self.errors = errors


class ApiError(Exception):
    """Ошибка API v2: код для программы, поле и текст для человека."""

    def __init__(self, status_code, code, field, message):
        super().__init__(code)
        self.status_code = status_code
        self.code, self.field, self.message = code, field, message
