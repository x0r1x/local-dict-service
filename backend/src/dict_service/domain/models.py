from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Any

from dict_service.domain.permissions import AppRole


class FieldType(str, Enum):
    STRING = "string"
    INT = "int"
    LONG = "long"
    FLOAT = "float"
    DOUBLE = "double"
    BOOLEAN = "boolean"
    DATE = "date"
    TIMESTAMP = "timestamp"


TYPE_PROMOTIONS: frozenset[tuple[FieldType, FieldType]] = frozenset(
    {
        (FieldType.INT, FieldType.LONG),
        (FieldType.FLOAT, FieldType.DOUBLE),
        (FieldType.DATE, FieldType.TIMESTAMP),
    }
)


@dataclass(frozen=True)
class FieldSchema:
    name: str
    type: FieldType
    required: bool = False
    primary_key: bool = False
    unique: bool = False
    description: str = ""
    field_id: int | None = None
    system: bool = False

    @property
    def is_unique(self) -> bool:
        return self.primary_key or self.unique


@dataclass
class Dictionary:
    name: str
    title: str
    description: str
    fields: list[FieldSchema]
    location: str | None = None
    current_snapshot_id: int | None = None
    record_count: int | None = None
    historized: bool = False
    valid_from_column: str = "valid_from_dttm"
    valid_to_column: str = "valid_to_dttm"
    schema: str = ""
    qualified_name: str = ""


@dataclass
class RecordPage:
    items: list[dict[str, Any]]
    total: int
    page: int
    page_size: int


@dataclass
class SnapshotInfo:
    snapshot_id: int
    parent_id: int | None
    timestamp: datetime
    operation: str
    author: str
    comment: str
    summary: dict[str, str] = field(default_factory=dict)
    is_current: bool = False


@dataclass
class SnapshotDiff:
    added: list[dict[str, Any]]
    removed: list[dict[str, Any]]
    changed: list[dict[str, Any]]
    key_fields: list[str]


@dataclass
class ImportPreview:
    columns: list[str]
    rows: list[dict[str, Any]]
    total_rows: int
    suggested_mapping: dict[str, str]


@dataclass
class ImportValidation:
    valid: bool
    errors: list[dict[str, Any]]
    accepted_rows: int
    rejected_rows: int


@dataclass
class Principal:
    username: str
    role: AppRole
    claims: dict[str, Any]
