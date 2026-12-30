class DomainError(Exception):
    code = "domain_error"

    def __init__(self, message: str, *, details: dict[str, object] | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.details = details or {}


class NotFoundError(DomainError):
    code = "not_found"


class ValidationError(DomainError):
    code = "validation_error"


class ConflictError(DomainError):
    code = "conflict"


class ForbiddenError(DomainError):
    code = "forbidden"


class UnauthorizedError(DomainError):
    code = "unauthorized"


class PreconditionError(DomainError):
    code = "precondition_failed"

    def __init__(
        self,
        message: str = "Данные устарели: справочник уже изменён. Обновите страницу и повторите действие.",
        *,
        details: dict[str, object] | None = None,
    ) -> None:
        super().__init__(message, details=details)


class PreconditionRequiredError(DomainError):
    code = "precondition_required"


class QueryEngineError(DomainError):
    code = "query_engine_error"
