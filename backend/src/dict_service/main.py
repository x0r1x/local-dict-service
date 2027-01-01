from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from dict_service.api.errors import register_error_handlers
from dict_service.api.routes import router
from dict_service.application.services import DictionaryService
from dict_service.config import get_settings
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.iceberg import IcebergDictionaryStore
from dict_service.infrastructure.impala import ImpalaQueryEngine
from dict_service.infrastructure.keycloak import KeycloakTokenValidator
from dict_service.logging import configure_logging
from dict_service.seed import seed_demo


def create_app(
    *,
    dictionary_service: DictionaryService | None = None,
    identity_provider=None,
) -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)
    app = FastAPI(
        title="Local Dictionary Service API",
        version="1.0.0",
        description=(
            "Versioned REST API for managing Iceberg reference tables. "
            "Authenticate with a Keycloak access token. "
            "UI clients use Authorization Code + PKCE; integrations use client credentials."
        ),
        docs_url="/api/v1/docs",
        redoc_url="/api/v1/redoc",
        openapi_url="/api/v1/openapi.json",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_error_handlers(app)

    files = TabularFileAdapter(
        max_upload_bytes=settings.max_upload_bytes,
        max_import_rows=settings.max_import_rows,
        max_xlsx_uncompressed_bytes=settings.max_xlsx_uncompressed_bytes,
    )
    if dictionary_service is None:
        store = IcebergDictionaryStore(settings)
        dictionary_service = DictionaryService(
            repository=store,
            history=store,
            query_engine=ImpalaQueryEngine(settings),
            importer=files,
            exporter=files,
            business_timezone=settings.business_timezone,
        )
        if settings.seed_demo:
            seed_demo(dictionary_service)
    app.state.dictionary_service = dictionary_service
    app.state.identity_provider = identity_provider or KeycloakTokenValidator(settings)
    app.include_router(router)

    def custom_openapi() -> dict:
        if app.openapi_schema:
            return app.openapi_schema
        from fastapi.openapi.utils import get_openapi

        schema = get_openapi(
            title=app.title,
            version=app.version,
            description=app.description,
            routes=app.routes,
        )
        problem = {
            "description": "RFC 9457 problem details",
            "content": {
                "application/problem+json": {
                    "schema": {
                        "type": "object",
                        "properties": {
                            "type": {"type": "string"},
                            "title": {"type": "string"},
                            "status": {"type": "integer"},
                            "detail": {"type": "string"},
                            "instance": {"type": "string"},
                            "code": {"type": "string"},
                            "errors": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "required": ["field", "code", "msg"],
                                    "properties": {
                                        "field": {"type": ["string", "null"]},
                                        "code": {"type": "string"},
                                        "msg": {"type": "string"},
                                    },
                                },
                            },
                            "details": {"type": ["object", "null"], "additionalProperties": True},
                        },
                    }
                }
            },
        }
        for path_item in schema.get("paths", {}).values():
            for operation in path_item.values():
                if isinstance(operation, dict):
                    responses = operation.setdefault("responses", {})
                    responses["422"] = problem
        app.openapi_schema = schema
        return schema

    app.openapi = custom_openapi  # type: ignore[method-assign]

    keycloak_origin = settings.keycloak_public_url.rstrip("/")

    @app.middleware("http")
    async def security_headers(request, call_next):
        response = await call_next(request)
        docs = request.url.path.startswith(("/api/v1/docs", "/api/v1/redoc"))
        script_src = "'self' https://cdn.jsdelivr.net 'unsafe-inline'" if docs else "'self'"
        style_src = "'self' https://cdn.jsdelivr.net" if docs else "'self'"
        img_src = "'self' data: https://fastapi.tiangolo.com" if docs else "'self' data:"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            f"connect-src 'self' {keycloak_origin}; "
            f"img-src {img_src}; "
            f"style-src {style_src}; "
            f"script-src {script_src}; "
            "frame-src 'self' " + keycloak_origin + "; "
            "base-uri 'self'; "
            "form-action 'self' " + keycloak_origin
        )
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        return response

    @app.api_route(
        "/api/{rest:path}",
        methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
        include_in_schema=False,
    )
    async def api_missing(rest: str) -> None:
        raise HTTPException(status_code=404, detail="Not Found")

    static_dir = Path(settings.static_dir) if settings.static_dir else None
    if static_dir and static_dir.exists():
        app.frontend("/", directory=static_dir, fallback="index.html")
    return app
