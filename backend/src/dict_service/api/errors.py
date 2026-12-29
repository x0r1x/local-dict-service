import uuid
from http import HTTPStatus

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from dict_service.domain.errors import (
    ConflictError,
    DomainError,
    ForbiddenError,
    NotFoundError,
    PreconditionError,
    PreconditionRequiredError,
    QueryEngineError,
    UnauthorizedError,
    ValidationError,
)

MEDIA_TYPE = "application/problem+json"

STATUS = {
    NotFoundError: 404,
    ValidationError: 422,
    ConflictError: 409,
    ForbiddenError: 403,
    UnauthorizedError: 401,
    PreconditionError: 412,
    PreconditionRequiredError: 428,
    QueryEngineError: 502,
}

TITLES = {
    400: "Bad Request",
    401: "Unauthorized",
    403: "Forbidden",
    404: "Not Found",
    409: "Conflict",
    412: "Precondition Failed",
    422: "Validation Error",
    428: "Precondition Required",
    500: "Internal Server Error",
    502: "Bad Gateway",
}


def problem_response(
    status: int,
    *,
    detail: str,
    type_uri: str,
    instance: str,
    headers: dict[str, str] | None = None,
    **extensions: object,
) -> JSONResponse:
    body = {
        "type": type_uri,
        "title": TITLES.get(status, HTTPStatus(status).phrase if status in HTTPStatus._value2member_map_ else "Error"),
        "status": status,
        "detail": detail,
        "instance": instance,
    }
    body.update(extensions)
    return JSONResponse(body, status_code=status, headers=headers, media_type=MEDIA_TYPE)


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(DomainError)
    async def domain_error_handler(request: Request, exc: DomainError) -> JSONResponse:
        status = 400
        for error_type, code in STATUS.items():
            if isinstance(exc, error_type):
                status = code
                break
        headers = {"WWW-Authenticate": "Bearer"} if status == 401 else None
        return problem_response(
            status,
            detail=exc.message,
            type_uri=f"https://local-dict-service/problems/{exc.code}",
            instance=str(request.url.path),
            headers=headers,
            code=exc.code,
            errors=exc.details or None,
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_error_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        detail = exc.detail if isinstance(exc.detail, str) else "HTTP error"
        return problem_response(
            exc.status_code,
            detail=detail,
            type_uri="about:blank",
            instance=str(request.url.path),
            headers=dict(exc.headers or {}),
        )

    @app.exception_handler(RequestValidationError)
    async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        errors = []
        for item in exc.errors():
            errors.append({"loc": item.get("loc"), "msg": item.get("msg"), "type": item.get("type")})
        return problem_response(
            422,
            detail="Request validation failed",
            type_uri="https://local-dict-service/problems/validation_error",
            instance=str(request.url.path),
            code="validation_error",
            errors=errors,
        )

    @app.exception_handler(Exception)
    async def unhandled_handler(request: Request, exc: Exception) -> JSONResponse:
        import logging

        request_id = str(uuid.uuid4())
        logging.getLogger(__name__).exception("Unhandled error %s", request_id)
        return problem_response(
            500,
            detail="Сервис временно недоступен. Повторите попытку.",
            type_uri="about:blank",
            instance=f"urn:uuid:{request_id}",
        )
