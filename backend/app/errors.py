class AppError(Exception):
    """Ошибка контроллера: HTTP-код, текстовый detail или массив errors."""

    def __init__(self, status_code, detail=None, errors=None):
        super().__init__(detail or "error")
        self.status_code = status_code
        self.detail = detail
        self.errors = errors
