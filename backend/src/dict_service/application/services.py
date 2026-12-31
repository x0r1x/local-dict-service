from collections import Counter
from datetime import date, datetime
from typing import Any

from dict_service.application.ports import (
    DictionaryRepository,
    FileExporter,
    FileImporter,
    QueryEngine,
    SnapshotExpectation,
    SnapshotHistory,
)
from dict_service.application.querying import apply_query
from dict_service.application.scd_factory import strategy_for
from dict_service.domain.errors import ForbiddenError, NotFoundError, ValidationError, field_error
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
from dict_service.domain.scd import (
    attach_system_fields,
    business_fields,
    parse_moment,
    resolve_validity_columns,
)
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
        business_timezone: str = "Europe/Moscow",
    ) -> None:
        self._repository = repository
        self._history = history
        self._query_engine = query_engine
        self._importer = importer
        self._exporter = exporter
        self._business_timezone = business_timezone

    def _ensure(self, principal: Principal, permission: Permission) -> None:
        if not has_permission(principal.role, permission):
            raise ForbiddenError("Недостаточно прав")

    def ping(self) -> None:
        self._repository.list_dictionaries()

    def _refresh(self, name: str, *, invalidate: bool = False, schema: str | None = None) -> None:
        resolved = schema if schema is not None else self._repository.get_dictionary(name).schema
        self._query_engine.refresh_table(resolved, name, invalidate=invalidate)

    def list_schemas(self, principal: Principal) -> list[str]:
        self._ensure(principal, Permission.DICT_CREATE)
        return self._repository.list_allowed_schemas()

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
        historized: bool = True,
        validity_preset: str = "valid",
        valid_from_column: str | None = None,
        valid_to_column: str | None = None,
        schema: str = "",
    ) -> Dictionary:
        self._ensure(principal, Permission.DICT_CREATE)
        if not schema:
            raise ValidationError("Поле schema обязательно", code="required", field="schema")
        schema = self._repository.require_schema(schema)
        business = validate_schema(fields)
        from_column, to_column = resolve_validity_columns(validity_preset, valid_from_column, valid_to_column)
        stored_fields = attach_system_fields(business, from_column, to_column) if historized else business
        dictionary = Dictionary(
            name=validate_table_name(name),
            title=title.strip() or name,
            description=description.strip(),
            fields=stored_fields,
            historized=historized,
            valid_from_column=from_column,
            valid_to_column=to_column,
            schema=schema,
            qualified_name=f"{schema}.{validate_table_name(name)}",
        )
        created = self._repository.create_dictionary(
            dictionary, author=principal.username, comment=comment or "create table"
        )
        self._refresh(created.name, invalidate=True, schema=created.schema)
        return created

    def delete_dictionary(self, principal: Principal, name: str, expected_snapshot_id: SnapshotExpectation = None) -> None:
        self._ensure(principal, Permission.DICT_DELETE)
        schema = self._repository.get_dictionary(name).schema
        with self._repository.exclusive_write(name, expected_snapshot_id):
            self._repository.delete_dictionary(name)
        self._refresh(name, invalidate=True, schema=schema)

    def update_schema(
        self,
        principal: Principal,
        name: str,
        *,
        fields: list[FieldSchema],
        title: str | None,
        description: str | None,
        comment: str,
        expected_snapshot_id: SnapshotExpectation = None,
    ) -> Dictionary:
        self._ensure(principal, Permission.DICT_SCHEMA)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            current = self._repository.get_dictionary(name)
            business = [field for field in fields if not field.system]
            normalized = validate_schema(business)
            if current.historized:
                normalized = attach_system_fields(normalized, current.valid_from_column, current.valid_to_column)
                current_business = [field for field in current.fields if not field.system]
                validate_schema_evolution(current_business, [field for field in normalized if not field.system])
            else:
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
        as_of_date: date | None = None,
        as_of_dttm: datetime | None = None,
    ) -> RecordPage:
        permission = Permission.DICT_HISTORY if snapshot_id or as_of else Permission.DICT_READ
        self._ensure(principal, permission)
        if sort_dir not in {"asc", "desc"}:
            raise ValidationError("sort_dir должен быть asc или desc", code="invalid_sort_dir")
        dictionary = self._repository.get_dictionary(name)
        known = {field.name for field in dictionary.fields}
        unknown = [field for field in filters if field not in known]
        if unknown:
            raise ValidationError(
                "Неизвестное поле фильтра",
                details={"fields": unknown},
                errors=[field_error("unknown_filter_field", "Неизвестное поле фильтра", name) for name in unknown],
            )
        if sort_by and sort_by not in known:
            raise ValidationError(f"Неизвестное поле сортировки {sort_by}", code="unknown_sort_field", field=sort_by)
        if snapshot_id is None and as_of is None:
            if as_of_date is not None and as_of_dttm is not None:
                raise ValidationError("Укажите либо as_of_date, либо as_of_dttm", code="conflicting_as_of")
            strategy = strategy_for(dictionary, self._business_timezone)
            stored = self._repository.get_all_records(name)
            if as_of_date is not None:
                rows = strategy.read_as_of_date(dictionary, stored, as_of_date)
            elif as_of_dttm is not None:
                rows = strategy.read_as_of(dictionary, stored, parse_moment(as_of_dttm))
            else:
                rows = strategy.read_current(dictionary, stored)
            return apply_query(
                dictionary,
                rows,
                search=search,
                filters=filters,
                sort_by=sort_by,
                sort_dir=sort_dir,
                page=page,
                page_size=page_size,
            )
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
        expected_snapshot_id: SnapshotExpectation = None,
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
        records = [validate_record(self._business_view(dictionary), payload) for payload in rows]
        self._reject_duplicate_keys(dictionary, records)
        plan = strategy_for(dictionary, self._business_timezone).plan_import(
            dictionary,
            self._planning_rows(dictionary, records),
            records,
            mode="append",
            effective_at=parse_moment(None, default_now=True),
            author=principal.username,
            comment=comment or "bulk upsert",
        )
        self._repository.apply_changeset(name, plan, author=principal.username, comment=comment or "bulk upsert")
        return len(records)

    def insert_record(
        self,
        principal: Principal,
        name: str,
        payload: dict[str, Any],
        comment: str,
        expected_snapshot_id: SnapshotExpectation = None,
        effective_at: datetime | str | None = None,
    ) -> dict[str, Any]:
        self._ensure(principal, Permission.DICT_WRITE_RECORDS)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            dictionary = self._repository.get_dictionary(name)
            record = validate_record(self._business_view(dictionary), payload)
            existing = self._planning_rows(dictionary, [record])
            plan = strategy_for(dictionary, self._business_timezone).plan_insert(
                dictionary,
                existing,
                record,
                effective_at=parse_moment(effective_at, default_now=True),
                author=principal.username,
                comment=comment or "insert record",
            )
            self._repository.apply_changeset(name, plan, author=principal.username, comment=comment or "insert record")
            saved = plan.result or record
        self._refresh(name)
        return saved

    def update_record(
        self,
        principal: Principal,
        name: str,
        key: dict[str, Any],
        payload: dict[str, Any],
        comment: str,
        expected_snapshot_id: SnapshotExpectation = None,
        effective_at: datetime | str | None = None,
    ) -> dict[str, Any]:
        self._ensure(principal, Permission.DICT_WRITE_RECORDS)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            dictionary = self._repository.get_dictionary(name)
            validated_key = validate_key(self._business_view(dictionary), key)
            current_rows = self._planning_rows(dictionary, [{**validated_key, **payload}], keys=[validated_key])
            key_tuple = record_key(dictionary, validated_key)
            strategy = strategy_for(dictionary, self._business_timezone)
            moment = parse_moment(effective_at, default_now=True)
            visible = strategy.read_as_of(dictionary, current_rows, moment)
            current = next((row for row in visible if record_key(dictionary, row) == key_tuple), None)
            if current is None:
                raise NotFoundError("Запись не найдена")
            merged = {**{field.name: current.get(field.name) for field in business_fields(dictionary)}, **payload}
            record = validate_record(self._business_view(dictionary), merged)
            current_rows = self._planning_rows(dictionary, [record], keys=[validated_key])
            plan = strategy.plan_update(
                dictionary,
                current_rows,
                validated_key,
                record,
                effective_at=moment,
                author=principal.username,
                comment=comment or "update record",
            )
            self._repository.apply_changeset(name, plan, author=principal.username, comment=comment or "update record")
            saved = plan.result or record
        self._refresh(name)
        return saved

    def get_record(self, principal: Principal, name: str, key: dict[str, Any]) -> dict[str, Any]:
        self._ensure(principal, Permission.DICT_READ)
        dictionary = self._repository.get_dictionary(name)
        validated = validate_key(self._business_view(dictionary), key)
        current = strategy_for(dictionary, self._business_timezone).read_current(
            dictionary, self._repository.get_all_records(name)
        )
        match = next((row for row in current if record_key(dictionary, row) == record_key(dictionary, validated)), None)
        if match is None:
            raise NotFoundError("Запись не найдена")
        return match

    def delete_record(
        self,
        principal: Principal,
        name: str,
        key: dict[str, Any],
        comment: str,
        expected_snapshot_id: SnapshotExpectation = None,
        effective_at: datetime | str | None = None,
    ) -> None:
        self._ensure(principal, Permission.DICT_WRITE_RECORDS)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            dictionary = self._repository.get_dictionary(name)
            validated = validate_key(self._business_view(dictionary), key)
            plan = strategy_for(dictionary, self._business_timezone).plan_delete(
                dictionary,
                self._planning_rows(dictionary, [validated], keys=[validated]),
                validated,
                effective_at=parse_moment(effective_at, default_now=True),
                author=principal.username,
                comment=comment or "delete record",
            )
            self._repository.apply_changeset(name, plan, author=principal.username, comment=comment or "delete record")
        self._refresh(name)

    def preview_import(
        self, principal: Principal, name: str, filename: str, content: bytes
    ) -> ImportPreview:
        self._ensure(principal, Permission.DICT_IMPORT)
        dictionary = self._repository.get_dictionary(name)
        return self._importer.preview(filename, content, business_fields(dictionary))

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
        mapped_records = []
        for raw in rows:
            try:
                mapped_records.append(validate_record(self._business_view(dictionary), raw))
            except ValidationError:
                continue
        existing = strategy_for(dictionary, self._business_timezone).read_current(
            dictionary, self._planning_rows(dictionary, mapped_records, replace=mode == "replace")
        )
        if mode == "replace" and not dictionary.historized:
            existing = []
        errors: list[dict[str, Any]] = []
        accepted: list[dict[str, Any]] = []
        working = list(existing)
        seen_file_keys: set[tuple[Any, ...]] = set()
        for index, raw in enumerate(rows, start=1):
            try:
                record = validate_record(self._business_view(dictionary), raw)
                key = record_key(dictionary, record)
                if dictionary.historized and key in seen_file_keys:
                    raise ValidationError(
                        "Файл содержит повторяющийся первичный ключ",
                        details={"row": index},
                        code="duplicate_key",
                    )
                seen_file_keys.add(key)
                existing_same = next((row for row in working if record_key(dictionary, row) == key), None)
                if existing_same is not None and dictionary.historized:
                    assert_unique(dictionary, working, record, ignore_key=key)
                    working = [record if record_key(dictionary, row) == key else row for row in working]
                else:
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
        expected_snapshot_id: SnapshotExpectation = None,
        effective_at: datetime | str | None = None,
    ) -> ImportValidation:
        validation = self.validate_import(principal, name, filename, content, mapping, mode)
        if not validation.valid:
            raise ValidationError(
                "Импорт содержит ошибки",
                details={"errors": validation.errors},
                errors=[
                    field_error("import_invalid", "Импорт содержит ошибки"),
                    *[field_error("import_row", str(item["message"])) for item in validation.errors],
                ],
            )
        rows = self._mapped_rows(name, filename, content, mapping)
        dictionary = self._repository.get_dictionary(name)
        records = [validate_record(self._business_view(dictionary), row) for row in rows]
        self._reject_duplicate_keys(dictionary, records)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            plan = strategy_for(dictionary, self._business_timezone).plan_import(
                dictionary,
                self._planning_rows(dictionary, records, replace=mode == "replace"),
                records,
                mode=mode,
                effective_at=parse_moment(effective_at, default_now=True),
                author=principal.username,
                comment=comment or f"import {mode}",
            )
            self._repository.apply_changeset(name, plan, author=principal.username, comment=comment or f"import {mode}")
        self._refresh(name)
        return validation

    def export_records(self, principal: Principal, name: str, fmt: str) -> tuple[str, bytes]:
        self._ensure(principal, Permission.DICT_EXPORT)
        dictionary = self._repository.get_dictionary(name)
        rows = strategy_for(dictionary, self._business_timezone).read_current(
            dictionary, self._repository.get_all_records(name)
        )
        filename = f"{name}.{fmt}"
        export_fields = business_fields(dictionary) if dictionary.historized else dictionary.fields
        return filename, self._exporter.export(filename, export_fields, rows, fmt)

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
        expected_snapshot_id: SnapshotExpectation = None,
    ) -> SnapshotInfo:
        self._ensure(principal, Permission.DICT_ROLLBACK)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            snapshot = self._history.rollback(
                name, snapshot_id, author=principal.username, comment=comment or "rollback"
            )
        self._refresh(name)
        return snapshot

    def record_history(
        self,
        principal: Principal,
        name: str,
        key: dict[str, Any],
        granularity: str = "version",
    ) -> list[dict[str, Any]]:
        self._ensure(principal, Permission.DICT_HISTORY)
        if granularity not in {"version", "day"}:
            raise ValidationError("granularity должен быть version или day", code="invalid_granularity")
        dictionary = self._repository.get_dictionary(name)
        validated = validate_key(self._business_view(dictionary), key)
        key_tuple = record_key(dictionary, validated)
        rows = [row for row in self._repository.get_all_records(name) if record_key(dictionary, row) == key_tuple]
        if dictionary.historized:
            rows.sort(key=lambda row: str(row.get(dictionary.valid_from_column)))
            if granularity == "day":
                return strategy_for(dictionary, self._business_timezone).history_by_day(dictionary, rows)
        return rows

    def purge_record(self, principal: Principal, name: str, key: dict[str, Any], expected_snapshot_id: SnapshotExpectation = None) -> None:
        self._ensure(principal, Permission.DICT_DELETE)
        with self._repository.exclusive_write(name, expected_snapshot_id):
            dictionary = self._repository.get_dictionary(name)
            validated = validate_key(self._business_view(dictionary), key)
            key_tuple = record_key(dictionary, validated)
            rows = self._repository.get_all_records(name)
            remaining = [row for row in rows if record_key(dictionary, row) != key_tuple]
            if len(remaining) == len(rows):
                raise NotFoundError("Запись не найдена")
            self._repository.replace_records(name, remaining, author=principal.username, comment="physical purge")
        self._refresh(name)

    def _reject_duplicate_keys(self, dictionary: Dictionary, records: list[dict[str, Any]]) -> None:
        counts = Counter(record_key(dictionary, record) for record in records)
        duplicate = next((key for key, count in counts.items() if count > 1), None)
        if duplicate is not None:
            raise ValidationError(
                "Пакет содержит повторяющийся первичный ключ",
                details={"key": list(duplicate)},
                code="duplicate_key",
            )

    def _planning_rows(
        self,
        dictionary: Dictionary,
        records: list[dict[str, Any]],
        *,
        keys: list[dict[str, Any]] | None = None,
        replace: bool = False,
    ) -> list[dict[str, Any]]:
        if replace and not dictionary.historized:
            return []
        key_fields = [field.name for field in dictionary.fields if field.primary_key]
        unique_fields = [field.name for field in dictionary.fields if field.unique and not field.primary_key]
        lookup_keys = list(keys or [])
        lookup_keys.extend({name: record.get(name) for name in key_fields} for record in records)
        if replace and dictionary.historized:
            lookup_keys.extend(
                {name: row.get(name) for name in key_fields} for row in self._repository.current_records(dictionary.name)
            )
        return self._repository.find_records_for_write(
            dictionary.name,
            keys=lookup_keys,
            unique_fields=unique_fields,
            candidates=records,
        )

    def _business_view(self, dictionary: Dictionary) -> Dictionary:
        return Dictionary(
            name=dictionary.name,
            title=dictionary.title,
            description=dictionary.description,
            fields=business_fields(dictionary),
            historized=dictionary.historized,
            valid_from_column=dictionary.valid_from_column,
            valid_to_column=dictionary.valid_to_column,
        )

    def _mapped_rows(
        self, name: str, filename: str, content: bytes, mapping: dict[str, str]
    ) -> list[dict[str, Any]]:
        dictionary = self._repository.get_dictionary(name)
        _, raw_rows = self._importer.parse_rows(filename, content)
        field_names = {field.name for field in business_fields(dictionary)}
        mapped: list[dict[str, Any]] = []
        for raw in raw_rows:
            item: dict[str, Any] = {}
            for source, target in mapping.items():
                if target in field_names:
                    item[target] = raw.get(source)
            mapped.append(item)
        return mapped
