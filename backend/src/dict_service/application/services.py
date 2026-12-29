from datetime import datetime
from typing import Any

from dict_service.application.ports import (
    DictionaryRepository,
    FileExporter,
    FileImporter,
    QueryEngine,
    SnapshotHistory,
)
from dict_service.domain.errors import ForbiddenError, NotFoundError, ValidationError
from dict_service.domain.models import (
    Dictionary,
    FieldSchema,
    ImportPreview,
    ImportValidation,
    Principal,
    RecordPage,
    SnapshotDiff,
    SnapshotInfo,
)
from dict_service.domain.permissions import Permission, has_permission
from dict_service.domain.validation import (
    assert_unique,
    record_key,
    validate_key,
    validate_record,
    validate_schema,
    validate_schema_evolution,
    validate_table_name,
)


class DictionaryService:
    def __init__(
        self,
        repository: DictionaryRepository,
        history: SnapshotHistory,
        query_engine: QueryEngine,
        importer: FileImporter,
        exporter: FileExporter,
        namespace: str,
    ) -> None:
        self._repository = repository
        self._history = history
        self._query_engine = query_engine
        self._importer = importer
        self._exporter = exporter
        self._namespace = namespace

    def _ensure(self, principal: Principal, permission: Permission) -> None:
        if not has_permission(principal.role, permission):
            raise ForbiddenError("Недостаточно прав")

    def ping(self) -> None:
        self._repository.list_dictionaries()

    def _refresh(self, name: str, *, invalidate: bool = False) -> None:
        self._query_engine.refresh_table(self._namespace, name, invalidate=invalidate)

    def list_dictionaries(self, principal: Principal) -> list[Dictionary]:
        self._ensure(principal, Permission.DICT_LIST)
        return self._repository.list_dictionaries()

    def get_dictionary(self, principal: Principal, name: str) -> Dictionary:
        self._ensure(principal, Permission.DICT_READ)
        return self._repository.get_dictionary(name)

    def create_dictionary(
        self,
        principal: Principal,
        *,
        name: str,
        title: str,
        description: str,
        fields: list[FieldSchema],
        comment: str,
    ) -> Dictionary:
        self._ensure(principal, Permission.DICT_CREATE)
        dictionary = Dictionary(
            name=validate_table_name(name),
            title=title.strip() or name,
            description=description.strip(),
            fields=validate_schema(fields),
        )
        created = self._repository.create_dictionary(
            dictionary, author=principal.username, comment=comment or "create table"
        )
        self._refresh(created.name, invalidate=True)
        return created

    def delete_dictionary(self, principal: Principal, name: str, expected_snapshot_id: int | None = None) -> None:
        self._ensure(principal, Permission.DICT_DELETE)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            self._repository.delete_dictionary(name)
        self._refresh(name, invalidate=True)

    def update_schema(
        self,
        principal: Principal,
        name: str,
        *,
        fields: list[FieldSchema],
        title: str | None,
        description: str | None,
        comment: str,
        expected_snapshot_id: int | None = None,
    ) -> Dictionary:
        self._ensure(principal, Permission.DICT_SCHEMA)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            current = self._repository.get_dictionary(name)
            normalized = validate_schema(fields)
            validate_schema_evolution(current.fields, normalized)
            updated = self._repository.update_schema(
                name,
                normalized,
                title=title,
                description=description,
                author=principal.username,
                comment=comment or "schema evolution",
            )
        self._refresh(name, invalidate=True)
        return updated

    def list_records(
        self,
        principal: Principal,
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
    ) -> RecordPage:
        permission = Permission.DICT_HISTORY if snapshot_id or as_of else Permission.DICT_READ
        self._ensure(principal, permission)
        if sort_dir not in {"asc", "desc"}:
            raise ValidationError("sort_dir должен быть asc или desc")
        dictionary = self._repository.get_dictionary(name)
        known = {field.name for field in dictionary.fields}
        unknown = [field for field in filters if field not in known]
        if unknown:
            raise ValidationError("Неизвестное поле фильтра", details={"fields": unknown})
        if sort_by and sort_by not in known:
            raise ValidationError(f"Неизвестное поле сортировки {sort_by}")
        return self._repository.list_records(
            name,
            search=search,
            filters=filters,
            sort_by=sort_by,
            sort_dir=sort_dir,
            page=page,
            page_size=page_size,
            snapshot_id=snapshot_id,
            as_of=as_of,
        )

    def bulk_upsert(
        self,
        principal: Principal,
        name: str,
        rows: list[dict[str, Any]],
        comment: str,
        expected_snapshot_id: int | None = None,
    ) -> int:
        self._ensure(principal, Permission.DICT_WRITE_RECORDS)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            count = self._bulk_upsert_locked(principal, name, rows, comment)
        self._refresh(name)
        return count

    def _bulk_upsert_locked(
        self, principal: Principal, name: str, rows: list[dict[str, Any]], comment: str
    ) -> int:
        dictionary = self._repository.get_dictionary(name)
        existing = self._repository.get_all_records(name)
        prepared: list[dict[str, Any]] = []
        working = list(existing)
        for payload in rows:
            record = validate_record(dictionary, payload)
            key = record_key(dictionary, record)
            current = next((row for row in working if record_key(dictionary, row) == key), None)
            if current is None:
                assert_unique(dictionary, working, record)
                working.append(record)
            else:
                assert_unique(dictionary, working, record, ignore_key=key)
                working = [record if record_key(dictionary, row) == key else row for row in working]
            prepared.append(record)
        self._repository.replace_records(
            name, working, author=principal.username, comment=comment or "bulk upsert"
        )
        return len(prepared)

    def insert_record(
        self,
        principal: Principal,
        name: str,
        payload: dict[str, Any],
        comment: str,
        expected_snapshot_id: int | None = None,
    ) -> dict[str, Any]:
        self._ensure(principal, Permission.DICT_WRITE_RECORDS)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            dictionary = self._repository.get_dictionary(name)
            record = validate_record(dictionary, payload)
            existing = self._repository.get_all_records(name)
            assert_unique(dictionary, existing, record)
            saved = self._repository.insert_record(
                name, record, author=principal.username, comment=comment or "insert record"
            )
        self._refresh(name)
        return saved

    def update_record(
        self,
        principal: Principal,
        name: str,
        key: dict[str, Any],
        payload: dict[str, Any],
        comment: str,
        expected_snapshot_id: int | None = None,
    ) -> dict[str, Any]:
        self._ensure(principal, Permission.DICT_WRITE_RECORDS)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            dictionary = self._repository.get_dictionary(name)
            current_rows = self._repository.get_all_records(name)
            validated_key = validate_key(dictionary, key)
            key_tuple = record_key(dictionary, validated_key)
            current = next((row for row in current_rows if record_key(dictionary, row) == key_tuple), None)
            if current is None:
                raise NotFoundError("Запись не найдена")
            merged = {**current, **payload}
            record = validate_record(dictionary, merged)
            assert_unique(dictionary, current_rows, record, ignore_key=key_tuple)
            saved = self._repository.update_record(
                name, validated_key, record, author=principal.username, comment=comment or "update record"
            )
        self._refresh(name)
        return saved

    def get_record(self, principal: Principal, name: str, key: dict[str, Any]) -> dict[str, Any]:
        self._ensure(principal, Permission.DICT_READ)
        dictionary = self._repository.get_dictionary(name)
        return self._repository.get_record(name, validate_key(dictionary, key))

    def delete_record(
        self,
        principal: Principal,
        name: str,
        key: dict[str, Any],
        comment: str,
        expected_snapshot_id: int | None = None,
    ) -> None:
        self._ensure(principal, Permission.DICT_WRITE_RECORDS)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            dictionary = self._repository.get_dictionary(name)
            validated = validate_key(dictionary, key)
            self._repository.get_record(name, validated)
            self._repository.delete_record(
                name, validated, author=principal.username, comment=comment or "delete record"
            )
        self._refresh(name)

    def preview_import(
        self, principal: Principal, name: str, filename: str, content: bytes
    ) -> ImportPreview:
        self._ensure(principal, Permission.DICT_IMPORT)
        dictionary = self._repository.get_dictionary(name)
        return self._importer.preview(filename, content, dictionary.fields)

    def validate_import(
        self,
        principal: Principal,
        name: str,
        filename: str,
        content: bytes,
        mapping: dict[str, str],
        mode: str,
    ) -> ImportValidation:
        self._ensure(principal, Permission.DICT_IMPORT)
        rows = self._mapped_rows(name, filename, content, mapping)
        dictionary = self._repository.get_dictionary(name)
        existing = [] if mode == "replace" else self._repository.get_all_records(name)
        errors: list[dict[str, Any]] = []
        accepted: list[dict[str, Any]] = []
        working = list(existing)
        for index, raw in enumerate(rows, start=1):
            try:
                record = validate_record(dictionary, raw)
                assert_unique(dictionary, working, record)
                working.append(record)
                accepted.append(record)
            except ValidationError as exc:
                errors.append({"row": index, "message": exc.message, "details": exc.details})
        return ImportValidation(
            valid=not errors,
            errors=errors,
            accepted_rows=len(accepted),
            rejected_rows=len(errors),
        )

    def commit_import(
        self,
        principal: Principal,
        name: str,
        filename: str,
        content: bytes,
        mapping: dict[str, str],
        mode: str,
        comment: str,
        expected_snapshot_id: int | None = None,
    ) -> ImportValidation:
        validation = self.validate_import(principal, name, filename, content, mapping, mode)
        if not validation.valid:
            raise ValidationError("Импорт содержит ошибки", details={"errors": validation.errors})
        rows = self._mapped_rows(name, filename, content, mapping)
        dictionary = self._repository.get_dictionary(name)
        records = [validate_record(dictionary, row) for row in rows]
        with self._repository.exclusive_write(name, expected_snapshot_id):
            if mode == "replace":
                self._repository.replace_records(
                    name, records, author=principal.username, comment=comment or "import replace"
                )
            elif mode == "append":
                self._repository.append_records(
                    name, records, author=principal.username, comment=comment or "import append"
                )
            else:
                raise ValidationError("Режим импорта должен быть append или replace")
        self._refresh(name)
        return validation

    def export_records(self, principal: Principal, name: str, fmt: str) -> tuple[str, bytes]:
        self._ensure(principal, Permission.DICT_EXPORT)
        dictionary = self._repository.get_dictionary(name)
        rows = self._repository.get_all_records(name)
        filename = f"{name}.{fmt}"
        return filename, self._exporter.export(filename, dictionary.fields, rows, fmt)

    def list_snapshots(self, principal: Principal, name: str) -> list[SnapshotInfo]:
        self._ensure(principal, Permission.DICT_HISTORY)
        return self._history.list_snapshots(name)

    def diff_snapshots(self, principal: Principal, name: str, left_id: int, right_id: int) -> SnapshotDiff:
        self._ensure(principal, Permission.DICT_HISTORY)
        return self._history.diff(name, left_id, right_id)

    def rollback(
        self,
        principal: Principal,
        name: str,
        snapshot_id: int,
        comment: str,
        expected_snapshot_id: int | None = None,
    ) -> SnapshotInfo:
        self._ensure(principal, Permission.DICT_ROLLBACK)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            snapshot = self._history.rollback(
                name, snapshot_id, author=principal.username, comment=comment or "rollback"
            )
        self._refresh(name)
        return snapshot

    def _mapped_rows(
        self, name: str, filename: str, content: bytes, mapping: dict[str, str]
    ) -> list[dict[str, Any]]:
        dictionary = self._repository.get_dictionary(name)
        _, raw_rows = self._importer.parse_rows(filename, content)
        field_names = {field.name for field in dictionary.fields}
        mapped: list[dict[str, Any]] = []
        for raw in raw_rows:
            item: dict[str, Any] = {}
            for source, target in mapping.items():
                if target in field_names:
                    item[target] = raw.get(source)
            mapped.append(item)
        return mapped
