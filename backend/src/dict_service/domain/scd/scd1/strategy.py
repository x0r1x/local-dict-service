from __future__ import annotations

from datetime import date, datetime
from typing import Any

from dict_service.domain.errors import ConflictError, DuplicateKeyError, NotFoundError, ValidationError
from dict_service.domain.models import Dictionary
from dict_service.domain.scd.base import ChangeSet
from dict_service.domain.validation import assert_unique, record_key


class Scd1Strategy:
    """SCD Type 1: overwrite the current row and delete it physically."""

    historized = False

    def plan_insert(
        self,
        dictionary: Dictionary,
        rows: list[dict[str, Any]],
        record: dict[str, Any],
        *,
        effective_at: datetime,
        author: str,
        comment: str,
    ) -> ChangeSet:
        del effective_at, author, comment
        if any(record_key(dictionary, row) == record_key(dictionary, record) for row in rows):
            raise DuplicateKeyError("Запись с таким первичным ключом уже существует")
        assert_unique(dictionary, rows, record)
        self.validate_invariants(dictionary, [*rows, record])
        return ChangeSet(inserts=[record], result=record)

    def plan_update(
        self,
        dictionary: Dictionary,
        rows: list[dict[str, Any]],
        key: dict[str, Any],
        record: dict[str, Any],
        *,
        effective_at: datetime,
        author: str,
        comment: str,
    ) -> ChangeSet:
        del effective_at, author, comment
        key_tuple = record_key(dictionary, key)
        if not any(record_key(dictionary, row) == key_tuple for row in rows):
            raise NotFoundError("Запись не найдена")
        assert_unique(dictionary, rows, record, ignore_key=key_tuple)
        next_rows = [record if record_key(dictionary, row) == key_tuple else row for row in rows]
        self.validate_invariants(dictionary, next_rows)
        return ChangeSet(updates=[record], result=record)

    def plan_delete(
        self,
        dictionary: Dictionary,
        rows: list[dict[str, Any]],
        key: dict[str, Any],
        *,
        effective_at: datetime,
        author: str,
        comment: str,
    ) -> ChangeSet:
        del effective_at, author, comment
        key_tuple = record_key(dictionary, key)
        if not any(record_key(dictionary, row) == key_tuple for row in rows):
            raise NotFoundError("Запись не найдена")
        return ChangeSet(deletes=[key])

    def plan_import(
        self,
        dictionary: Dictionary,
        rows: list[dict[str, Any]],
        records: list[dict[str, Any]],
        *,
        mode: str,
        effective_at: datetime,
        author: str,
        comment: str,
    ) -> ChangeSet:
        del effective_at, author, comment
        if mode == "replace":
            self.validate_invariants(dictionary, records)
            return ChangeSet(replace_all=records)
        if mode != "append":
            raise ValidationError("Режим импорта должен быть append или replace", code="invalid_import_mode")
        working = list(rows)
        inserts: list[dict[str, Any]] = []
        updates: list[dict[str, Any]] = []
        for record in records:
            key = record_key(dictionary, record)
            current = next((row for row in working if record_key(dictionary, row) == key), None)
            if current is None:
                assert_unique(dictionary, working, record)
                working.append(record)
                inserts.append(record)
            else:
                assert_unique(dictionary, working, record, ignore_key=key)
                working = [record if record_key(dictionary, row) == key else row for row in working]
                updates.append(record)
        self.validate_invariants(dictionary, working)
        return ChangeSet(inserts=inserts, updates=updates)

    def read_current(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        del dictionary
        return rows

    def read_as_of(self, dictionary: Dictionary, rows: list[dict[str, Any]], moment: datetime) -> list[dict[str, Any]]:
        del dictionary, moment
        return rows

    def read_as_of_date(self, dictionary: Dictionary, rows: list[dict[str, Any]], day: date) -> list[dict[str, Any]]:
        del dictionary, day
        return rows

    def history_by_day(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        del dictionary
        return rows

    def validate_invariants(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> None:
        seen: set[tuple[Any, ...]] = set()
        for row in rows:
            key = record_key(dictionary, row)
            if key in seen:
                raise ConflictError("Первичный ключ должен быть уникальным")
            seen.add(key)
