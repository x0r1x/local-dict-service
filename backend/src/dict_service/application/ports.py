from contextlib import AbstractContextManager
from datetime import datetime
from typing import Any, Literal, Protocol

from dict_service.domain.models import (
    Dictionary,
    FieldSchema,
    ImportPreview,
    RecordPage,
    SnapshotDiff,
    SnapshotInfo,
)

SnapshotExpectation = int | Literal["absent"] | None


class DictionaryRepository(Protocol):
    def exclusive_write(
        self, name: str, expected_snapshot_id: SnapshotExpectation
    ) -> AbstractContextManager[None]: ...

    def list_dictionaries(self) -> list[Dictionary]: ...

    def get_dictionary(self, name: str) -> Dictionary: ...

    def list_allowed_schemas(self) -> list[str]: ...

    def require_schema(self, schema: str) -> str: ...

    def create_dictionary(self, dictionary: Dictionary, *, author: str, comment: str) -> Dictionary: ...

    def delete_dictionary(self, name: str) -> None: ...

    def update_schema(
        self,
        name: str,
        fields: list[FieldSchema],
        *,
        title: str | None,
        description: str | None,
        author: str,
        comment: str,
    ) -> Dictionary: ...

    def list_records(
        self,
        name: str,
        *,
        search: str | None,
        filters: dict[str, str],
        sort_by: str | None,
        sort_dir: str,
        page: int,
        page_size: int,
        snapshot_id: int | None = None,
        as_of: datetime | None = None,
    ) -> RecordPage: ...

    def get_all_records(
        self,
        name: str,
        *,
        snapshot_id: int | None = None,
        as_of: datetime | None = None,
    ) -> list[dict[str, Any]]: ...

    def find_records_for_write(
        self,
        name: str,
        *,
        keys: list[dict[str, Any]],
        unique_fields: list[str],
        candidates: list[dict[str, Any]],
    ) -> list[dict[str, Any]]: ...

    def current_records(self, name: str) -> list[dict[str, Any]]: ...

    def get_record(self, name: str, key: dict[str, Any]) -> dict[str, Any]: ...

    def insert_record(self, name: str, record: dict[str, Any], *, author: str, comment: str) -> dict[str, Any]: ...

    def update_record(
        self,
        name: str,
        key: dict[str, Any],
        record: dict[str, Any],
        *,
        author: str,
        comment: str,
    ) -> dict[str, Any]: ...

    def delete_record(self, name: str, key: dict[str, Any], *, author: str, comment: str) -> None: ...

    def replace_records(self, name: str, records: list[dict[str, Any]], *, author: str, comment: str) -> int: ...

    def apply_changeset(self, name: str, change_set: object, *, author: str, comment: str) -> int: ...

    def append_records(self, name: str, records: list[dict[str, Any]], *, author: str, comment: str) -> int: ...


class SnapshotHistory(Protocol):
    def list_snapshots(self, name: str) -> list[SnapshotInfo]: ...

    def diff(self, name: str, left_id: int, right_id: int) -> SnapshotDiff: ...

    def rollback(self, name: str, snapshot_id: int, *, author: str, comment: str) -> SnapshotInfo: ...


class QueryEngine(Protocol):
    def refresh_table(self, namespace: str, table: str, *, invalidate: bool = False) -> None: ...


class FileImporter(Protocol):
    def preview(self, filename: str, content: bytes, fields: list[FieldSchema]) -> ImportPreview: ...

    def parse_rows(self, filename: str, content: bytes) -> tuple[list[str], list[dict[str, Any]]]: ...


class FileExporter(Protocol):
    def export(self, filename: str, fields: list[FieldSchema], rows: list[dict[str, Any]], fmt: str) -> bytes: ...


class IdentityProvider(Protocol):
    def validate(self, token: str) -> dict[str, Any]: ...
