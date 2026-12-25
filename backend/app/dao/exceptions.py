"""Базовые классы исключений хранилища."""
class NotFoundError(Exception):
    pass


class RevisionConflictError(Exception):
    pass


class DatabaseError(Exception):
    pass
