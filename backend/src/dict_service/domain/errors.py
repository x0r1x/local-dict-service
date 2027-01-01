class DomainError(Exception):
    code = "domain_error"

    def __init__(
        self,
        message: str,
        *,
        details: dict[str, object] | None = None,
        errors: list[dict[str, object]] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.details = details or {}
        self.errors = errors


def field_error(code: str, msg: str, field: str | None = None) -> dict[str, object]:
    return {"field": field, "code": code, "msg": msg}


class NotFoundError(DomainError):
    code = "not_found"


class ValidationError(DomainError):
    code = "validation_error"

    def __init__(
        self,
        message: str,
        *,
        details: dict[str, object] | None = None,
        errors: list[dict[str, object]] | None = None,
        code: str = "validation_error",
        field: str | None = None,
    ) -> None:
        super().__init__(
            message,
            details=details,
            errors=errors if errors is not None else [field_error(code, message, field)],
        )


class ConflictError(DomainError):
    code = "conflict"


class DuplicateKeyError(ConflictError):
    code = "duplicate_key"


class CatalogConflictError(ConflictError):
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
