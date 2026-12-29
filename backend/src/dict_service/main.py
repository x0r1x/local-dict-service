from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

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

    files = TabularFileAdapter()
    if dictionary_service is None:
        store = IcebergDictionaryStore(settings)
        dictionary_service = DictionaryService(
            repository=store,
            history=store,
            query_engine=ImpalaQueryEngine(settings),
            importer=files,
            exporter=files,
            namespace=settings.dict_namespace,
        )
        if settings.seed_demo:
            seed_demo(dictionary_service)
    app.state.dictionary_service = dictionary_service
    app.state.identity_provider = identity_provider or KeycloakTokenValidator(settings)
    app.include_router(router)

    static_dir = Path(settings.static_dir) if settings.static_dir else None
    if static_dir and static_dir.exists():
        app.mount("/", StaticFiles(directory=static_dir, html=True), name="ui")
    return app
