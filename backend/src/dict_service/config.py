from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    hive_uri: str = "thrift://localhost:9083"
    s3_endpoint: str = "http://localhost:9000"
    s3_access_key: str = "minioadmin"
    s3_secret_key: str = "minioadmin"
    s3_bucket: str = "warehouse"
    s3_region: str = "us-east-1"
    dict_namespace: str = "dicts"
    seed_demo: bool = True
    business_timezone: str = "Europe/Moscow"
    app_environment: str = "stand"
    app_build: str = "local"

    keycloak_url: str = "http://localhost:8081"
    keycloak_public_url: str = "http://localhost:8081"
    keycloak_realm: str = "dictionaries"
    keycloak_client_id: str = "dict-ui"
    keycloak_audience: str = "dict-api"
    keycloak_issuer: str = "http://localhost:8081/realms/dictionaries"

    role_source: str = "realm"
    role_client_id: str = "dict-ui"
    role_name_admin: str = "admin"
    role_name_user: str = "user"
    role_name_viewer: str = "viewer"
    group_name_admin: str = ""
    group_name_user: str = ""
    group_name_viewer: str = ""

    impala_host: str = ""
    impala_port: int = 21050
    cors_origins: str = "http://localhost:8080,http://localhost:5173"
    log_level: str = "INFO"
    static_dir: str = Field(default="")
    max_upload_bytes: int = 5_000_000
    max_import_rows: int = 10_000
    max_xlsx_uncompressed_bytes: int = 20_000_000

    @property
    def warehouse_uri(self) -> str:
        return f"s3a://{self.s3_bucket}/"

    @property
    def jwks_url(self) -> str:
        return (
            f"{self.keycloak_url.rstrip('/')}/realms/{self.keycloak_realm}"
            "/protocol/openid-connect/certs"
        )

    @property
    def cors_origin_list(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
