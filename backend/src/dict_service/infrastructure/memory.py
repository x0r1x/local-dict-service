from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from copy import deepcopy
from datetime import UTC, datetime
from typing import Any

from dict_service.application.querying import apply_query
from dict_service.domain.errors import ConflictError, ForbiddenError, NotFoundError, PreconditionError, ValidationError
from dict_service.domain.models import Dictionary, FieldSchema, RecordPage, SnapshotDiff, SnapshotInfo
from dict_service.domain.validation import record_key, snapshot_row_key, validate_table_name


class InMemoryDictionaryStore:
    """Combined repository and snapshot history used by unit tests."""

    def __init__(self, schemas: list[str] | None = None, refuse_open: set[str] | None = None) -> None:
        self.tables: dict[str, Dictionary] = {}
        self.rows: dict[str, list[dict[str, Any]]] = {}
        self.snapshots: dict[str, list[SnapshotInfo]] = {}
        self.history_rows: dict[str, dict[int, list[dict[str, Any]]]] = {}
        self.history_fields: dict[str, dict[int, list[FieldSchema]]] = {}
        self._next_snapshot = 1
        self._schemas = list(schemas) if schemas is not None else ["dicts"]
        self._refuse_open = refuse_open or set()

    def list_allowed_schemas(self) -> list[str]:
        names: list[str] = []
        for name in self._schemas:
            if name not in names:
                names.append(name)
        return sorted(names)

    def require_schema(self, schema: str) -> str:
        schema = validate_table_name(schema)
        allowed = self.list_allowed_schemas()
        if not allowed:
            raise ForbiddenError("Нет разрешённых схем. Обратитесь к администратору системы.")
        if schema not in allowed or schema in self._refuse_open:
            raise ForbiddenError(f"Схема {schema} недоступна. Выберите схему из списка разрешённых.")
        return schema

    def _identify(self, dictionary: Dictionary) -> Dictionary:
        if dictionary.schema and not dictionary.qualified_name:
            dictionary.qualified_name = f"{dictionary.schema}.{dictionary.name}"
        elif dictionary.schema:
            dictionary.qualified_name = f"{dictionary.schema}.{dictionary.name}"
        return dictionary

    @contextmanager
    def exclusive_write(self, name: str, expected_snapshot_id: int | None | str) -> Iterator[None]:
        if expected_snapshot_id == "absent":
            if self.get_dictionary(name).current_snapshot_id is not None:
                raise PreconditionError()
        elif expected_snapshot_id is not None:
            current = self.get_dictionary(name).current_snapshot_id
            if current != expected_snapshot_id:
                raise PreconditionError()
        yield

    def list_dictionaries(self) -> list[Dictionary]:
        result = []
        for table in self.tables.values():
            clone = deepcopy(table)
            if clone.historized:
                clone.record_count = sum(
                    1
                    for row in self.rows.get(table.name, [])
                    if row.get("is_current") and not row.get("deleted_flg")
                )
            else:
                clone.record_count = len(self.rows.get(table.name, []))
            result.append(self._identify(clone))
        return result

    def get_dictionary(self, name: str) -> Dictionary:
        if name not in self.tables:
            raise NotFoundError(f"Справочник {name} не найден")
        clone = deepcopy(self.tables[name])
        if clone.historized:
            clone.record_count = sum(1 for row in self.rows.get(name, []) if row.get("is_current") and not row.get("deleted_flg"))
        else:
            clone.record_count = len(self.rows.get(name, []))
        return self._identify(clone)

    def create_dictionary(self, dictionary: Dictionary, *, author: str, comment: str) -> Dictionary:
        if dictionary.name in self.tables:
            raise ConflictError(f"Справочник {dictionary.name} уже существует")
        stored = deepcopy(dictionary)
        stored.schema = self.require_schema(stored.schema)
        stored.qualified_name = f"{stored.schema}.{stored.name}"
        stored.fields = [
            FieldSchema(
                name=field.name,
                type=field.type,
                required=field.required,
                primary_key=field.primary_key,
                unique=field.unique,
                description=field.description,
                field_id=index + 1,
                system=field.system,
            )
            for index, field in enumerate(stored.fields)
        ]
        self.tables[stored.name] = stored
        self.rows[stored.name] = []
        self._commit(stored.name, author, comment, "create")
        return self.get_dictionary(stored.name)

    def delete_dictionary(self, name: str) -> None:
        self.get_dictionary(name)
        self.tables.pop(name)
        self.rows.pop(name, None)
        self.snapshots.pop(name, None)
        self.history_rows.pop(name, None)
        self.history_fields.pop(name, None)

    def update_schema(
        self,
        name: str,
        fields: list[FieldSchema],
        *,
        title: str | None,
        description: str | None,
        author: str,
        comment: str,
    ) -> Dictionary:
        table = self.get_dictionary(name)
        current_by_id = {field.field_id: field for field in table.fields if field.field_id is not None}
        current_by_name = {field.name: field for field in table.fields}
        for field in fields:
            previous = current_by_id.get(field.field_id) if field.field_id is not None else None
            if previous is None:
                previous = current_by_name.get(field.name)
            if previous is not None and field.required and not previous.required:
                if any(row.get(previous.name) is None for row in self.rows[name]):
                    raise ValidationError(
                        f"Поле {field.name} содержит пустые значения",
                        code="schema_required",
                        field=field.name,
                    )
        table.fields = fields
        if title is not None:
            table.title = title
        if description is not None:
            table.description = description
        self.tables[name] = table
        self._commit(name, author, comment, "schema")
        return self.get_dictionary(name)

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
    ) -> RecordPage:
        dictionary = self.get_dictionary(name)
        rows = self.get_all_records(name, snapshot_id=snapshot_id, as_of=as_of)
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

    def get_all_records(
        self,
        name: str,
        *,
        snapshot_id: int | None = None,
        as_of: datetime | None = None,
    ) -> list[dict[str, Any]]:
        self.get_dictionary(name)
        if snapshot_id is not None:
            snapshot = next((item for item in self.snapshots[name] if item.snapshot_id == snapshot_id), None)
            if snapshot is None or snapshot_id not in self.history_rows[name]:
                raise NotFoundError("Снимок не найден")
            if snapshot.summary.get("dict.service") == "true":
                raise NotFoundError("Снимок не найден")
            return deepcopy(self.history_rows[name][snapshot_id])
        if as_of is not None:
            chosen = None
            for snapshot in self.snapshots[name]:
                if snapshot.timestamp <= as_of and snapshot.summary.get("dict.service") != "true":
                    chosen = snapshot.snapshot_id
            if chosen is None:
                return []
            return deepcopy(self.history_rows[name][chosen])
        return deepcopy(self.rows[name])

    def find_records_for_write(
        self,
        name: str,
        *,
        keys: list[dict[str, Any]],
        unique_fields: list[str],
        candidates: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        dictionary = self.get_dictionary(name)
        key_tuples = {record_key(dictionary, key) for key in keys}
        unique_wanted = {
            field: {candidate.get(field) for candidate in candidates if candidate.get(field) is not None}
            for field in unique_fields
        }
        matched: list[dict[str, Any]] = []
        for row in self.rows[name]:
            if record_key(dictionary, row) in key_tuples:
                matched.append(deepcopy(row))
                continue
            if any(row.get(field) in values for field, values in unique_wanted.items() if values):
                matched.append(deepcopy(row))
        return matched

    def current_records(self, name: str) -> list[dict[str, Any]]:
        dictionary = self.get_dictionary(name)
        rows = self.rows[name]
        if dictionary.historized:
            rows = [row for row in rows if row.get("is_current")]
        return deepcopy(rows)

    def get_record(self, name: str, key: dict[str, Any]) -> dict[str, Any]:
        dictionary = self.get_dictionary(name)
        key_tuple = record_key(dictionary, key)
        for row in self.rows[name]:
            if record_key(dictionary, row) == key_tuple:
                return deepcopy(row)
        raise NotFoundError("Запись не найдена")

    def insert_record(self, name: str, record: dict[str, Any], *, author: str, comment: str) -> dict[str, Any]:
        self.get_dictionary(name)
        self.rows[name].append(deepcopy(record))
        self._commit(name, author, comment, "append")
        return deepcopy(record)

    def update_record(
        self,
        name: str,
        key: dict[str, Any],
        record: dict[str, Any],
        *,
        author: str,
        comment: str,
    ) -> dict[str, Any]:
        dictionary = self.get_dictionary(name)
        key_tuple = record_key(dictionary, key)
        updated = False
        for index, row in enumerate(self.rows[name]):
            if record_key(dictionary, row) == key_tuple:
                self.rows[name][index] = deepcopy(record)
                updated = True
                break
        if not updated:
            raise NotFoundError("Запись не найдена")
        self._commit(name, author, comment, "overwrite")
        return deepcopy(record)

    def delete_record(self, name: str, key: dict[str, Any], *, author: str, comment: str) -> None:
        dictionary = self.get_dictionary(name)
        key_tuple = record_key(dictionary, key)
        before = len(self.rows[name])
        self.rows[name] = [row for row in self.rows[name] if record_key(dictionary, row) != key_tuple]
        if len(self.rows[name]) == before:
            raise NotFoundError("Запись не найдена")
        self._commit(name, author, comment, "delete")

    def apply_changeset(self, name: str, change_set: object, *, author: str, comment: str) -> int:
        from dict_service.domain.scd.base import ChangeSet

        if not isinstance(change_set, ChangeSet):
            raise NotFoundError("Некорректный план изменения")
        dictionary = self.get_dictionary(name)
        if change_set.replace_all is not None:
            self.rows[name] = deepcopy(change_set.replace_all)
        else:
            def physical(row: dict[str, Any]) -> tuple[Any, ...]:
                key = record_key(dictionary, row)
                if dictionary.historized:
                    stamp = row.get(dictionary.valid_from_column)
                    if isinstance(stamp, str):
                        stamp = datetime.fromisoformat(stamp)
                    if isinstance(stamp, datetime):
                        stamp = stamp.isoformat(timespec="microseconds")
                    return (*key, str(stamp))
                return key

            delete_keys = {physical(item) for item in change_set.deletes}
            next_rows = [row for row in self.rows[name] if physical(row) not in delete_keys]
            for updated in change_set.updates:
                key = physical(updated)
                next_rows = [deepcopy(updated) if physical(row) == key else row for row in next_rows]
            next_rows.extend(deepcopy(change_set.inserts))
            self.rows[name] = next_rows
        self._commit(name, author, comment, "overwrite")
        return len(change_set.inserts) + len(change_set.updates) + len(change_set.deletes)

    def replace_records(self, name: str, records: list[dict[str, Any]], *, author: str, comment: str) -> int:
        self.get_dictionary(name)
        self.rows[name] = deepcopy(records)
        self._commit(name, author, comment, "overwrite")
        return len(records)

    def append_records(self, name: str, records: list[dict[str, Any]], *, author: str, comment: str) -> int:
        self.get_dictionary(name)
        self.rows[name].extend(deepcopy(records))
        self._commit(name, author, comment, "append")
        return len(records)

    def list_snapshots(self, name: str) -> list[SnapshotInfo]:
        self.get_dictionary(name)
        current = self.tables[name].current_snapshot_id
        result = []
        for snapshot in reversed(self.snapshots[name]):
            if snapshot.summary.get("dict.service") == "true":
                continue
            clone = deepcopy(snapshot)
            clone.is_current = clone.snapshot_id == current
            result.append(clone)
        return result

    def diff(self, name: str, left_id: int, right_id: int) -> SnapshotDiff:
        dictionary = self.get_dictionary(name)
        left = {snapshot_row_key(dictionary, row): row for row in self.history_rows[name][left_id]}
        right = {snapshot_row_key(dictionary, row): row for row in self.history_rows[name][right_id]}
        added = [right[key] for key in right.keys() - left.keys()]
        removed = [left[key] for key in left.keys() - right.keys()]
        changed = []
        for key in left.keys() & right.keys():
            if left[key] != right[key]:
                key_names = [f.name for f in dictionary.fields if f.primary_key]
                changed.append(
                    {
                        "key": dict(zip(key_names, key, strict=False)),
                        "before": left[key],
                        "after": right[key],
                    }
                )
        return SnapshotDiff(
            added=added,
            removed=removed,
            changed=changed,
            key_fields=[field.name for field in dictionary.fields if field.primary_key],
        )

    def rollback(self, name: str, snapshot_id: int, *, author: str, comment: str) -> SnapshotInfo:
        self.get_dictionary(name)
        target = next((item for item in self.snapshots[name] if item.snapshot_id == snapshot_id), None)
        if target is None or snapshot_id not in self.history_rows[name]:
            raise NotFoundError("Снимок не найден")
        if target.summary.get("dict.service") == "true":
            raise NotFoundError("Снимок не найден")
        current_id = self.tables[name].current_snapshot_id
        if current_id == snapshot_id:
            raise ConflictError("Нельзя откатиться к текущему снимку")
        if snapshot_id in self.history_fields.get(name, {}):
            self.tables[name].fields = deepcopy(self.history_fields[name][snapshot_id])
        self.rows[name] = deepcopy(self.history_rows[name][snapshot_id])
        return self._commit(
            name,
            author,
            comment,
            "rollback",
            extra={"dict.operation": "rollback", "dict.visible": "true", "target_snapshot_id": str(snapshot_id)},
        )

    def _commit(
        self,
        name: str,
        author: str,
        comment: str,
        operation: str,
        extra: dict[str, str] | None = None,
    ) -> SnapshotInfo:
        snapshot_id = self._next_snapshot
        self._next_snapshot += 1
        parent = self.tables[name].current_snapshot_id
        summary = {"author": author, "comment": comment, "operation": operation}
        if extra:
            summary.update(extra)
            summary.pop("operation", None)
        info = SnapshotInfo(
            snapshot_id=snapshot_id,
            parent_id=parent,
            timestamp=datetime.now(UTC),
            operation=operation,
            author=author,
            comment=comment,
            summary=summary,
        )
        self.snapshots.setdefault(name, []).append(info)
        self.history_rows.setdefault(name, {})[snapshot_id] = deepcopy(self.rows[name])
        self.history_fields.setdefault(name, {})[snapshot_id] = deepcopy(self.tables[name].fields)
        self.tables[name].current_snapshot_id = snapshot_id
        return info


class NoOpQueryEngine:
    def refresh_table(self, namespace: str, table: str, *, invalidate: bool = False) -> None:
        return None
