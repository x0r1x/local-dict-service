from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Protocol

from dict_service.domain.models import Dictionary


@dataclass(frozen=True)
class ValidityInterval:
    valid_from: datetime
    valid_to: datetime

    def contains(self, moment: datetime) -> bool:
        return self.valid_from <= moment < self.valid_to


@dataclass
class ChangeSet:
    inserts: list[dict[str, Any]] = field(default_factory=list)
    updates: list[dict[str, Any]] = field(default_factory=list)
    deletes: list[dict[str, Any]] = field(default_factory=list)
    replace_all: list[dict[str, Any]] | None = None
    result: dict[str, Any] | None = None


class ScdStrategy(Protocol):
    historized: bool

    def plan_insert(
        self,
        dictionary: Dictionary,
        rows: list[dict[str, Any]],
        record: dict[str, Any],
        *,
        effective_at: datetime,
        author: str,
        comment: str,
    ) -> ChangeSet: ...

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
    ) -> ChangeSet: ...

    def plan_delete(
        self,
        dictionary: Dictionary,
        rows: list[dict[str, Any]],
        key: dict[str, Any],
        *,
        effective_at: datetime,
        author: str,
        comment: str,
    ) -> ChangeSet: ...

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
    ) -> ChangeSet: ...

    def read_current(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> list[dict[str, Any]]: ...

    def read_as_of(self, dictionary: Dictionary, rows: list[dict[str, Any]], moment: datetime) -> list[dict[str, Any]]: ...

    def read_as_of_date(self, dictionary: Dictionary, rows: list[dict[str, Any]], day: date) -> list[dict[str, Any]]: ...

    def history_by_day(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> list[dict[str, Any]]: ...

    def validate_invariants(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> None: ...
