from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from dict_service.domain.models import FieldType


class ErrorResponse(BaseModel):
    code: str
    message: str
    details: dict[str, Any] = Field(default_factory=dict)


class FieldIn(BaseModel):
    name: str
    type: FieldType
    required: bool = False
    primary_key: bool = False
    unique: bool = False
    description: str = ""
    field_id: int | None = None
    system: bool = False


class FieldOut(FieldIn):
    pass


class DictionaryCreate(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    name: str
    schema_name: str = Field(min_length=1, alias="schema")
    title: str = ""
    description: str = ""
    fields: list[FieldIn]
    comment: str = ""
    historized: bool = True
    validity_preset: str = "valid"
    valid_from_column: str | None = None
    valid_to_column: str | None = None


class DictionaryOut(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    name: str
    schema_name: str = Field(default="", alias="schema")
    qualified_name: str = ""
    title: str
    description: str
    fields: list[FieldOut]
    location: str | None = None
    current_snapshot_id: str | None = None
    record_count: int | None = None
    historized: bool = False
    valid_from_column: str = "valid_from_dttm"
    valid_to_column: str = "valid_to_dttm"


class SchemaUpdate(BaseModel):
    fields: list[FieldIn]
    title: str | None = None
    description: str | None = None
    comment: str = ""


class RecordPageOut(BaseModel):
    items: list[dict[str, Any]]
    total: int
    page: int
    page_size: int
    record_keys: list[str] = Field(default_factory=list)
    record_etags: dict[str, str] = Field(default_factory=dict)


class RecordWrite(BaseModel):
    values: dict[str, Any]
    comment: str = ""
    effective_at: datetime | None = None


class HistoryDayEnvelope(BaseModel):
    day: str
    record: dict[str, Any]


class BulkUpsertIn(BaseModel):
    items: list[dict[str, Any]]
    comment: str = "bulk upsert"


class SnapshotOut(BaseModel):
    snapshot_id: str
    parent_id: str | None
    timestamp: datetime
    operation: str
    author: str
    comment: str
    summary: dict[str, str]
    is_current: bool


class DiffOut(BaseModel):
    added: list[dict[str, Any]]
    removed: list[dict[str, Any]]
    changed: list[dict[str, Any]]
    key_fields: list[str]


class ImportValidateIn(BaseModel):
    mapping: dict[str, str]
    mode: str = "append"


class ImportCommitIn(ImportValidateIn):
    comment: str = ""


class ImportPreviewOut(BaseModel):
    columns: list[str]
    rows: list[dict[str, Any]]
    total_rows: int
    suggested_mapping: dict[str, str]


class ImportValidationOut(BaseModel):
    valid: bool
    errors: list[dict[str, Any]]
    accepted_rows: int
    rejected_rows: int


class MeOut(BaseModel):
    username: str
    role: str
    permissions: list[str]


class PublicConfigOut(BaseModel):
    keycloak_url: str
    realm: str
    client_id: str
    business_timezone: str
    environment: str
    version: str
    build: str


class RollbackIn(BaseModel):
    snapshot_id: int
    comment: str = ""
