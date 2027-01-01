from __future__ import annotations

from collections import Counter
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from dict_service.domain.errors import ConflictError, DuplicateKeyError, NotFoundError, ValidationError, field_error
from dict_service.domain.models import Dictionary, FieldSchema, FieldType
from dict_service.domain.scd.base import ChangeSet, ValidityInterval
from dict_service.domain.validation import assert_unique, record_key

OPEN_END = datetime(9999, 12, 31, 23, 59, 59)
PRESETS = {
    "valid": ("valid_from_dttm", "valid_to_dttm"),
    "start_end": ("start_dttm", "end_dttm"),
}
FLAG_CURRENT = "is_current"
FLAG_DELETED = "deleted_flg"
CHANGED_BY = "changed_by"
CHANGE_COMMENT = "change_comment"
SYSTEM_FLAGS = (FLAG_CURRENT, FLAG_DELETED, CHANGED_BY, CHANGE_COMMENT)


def resolve_validity_columns(preset: str, valid_from: str | None, valid_to: str | None) -> tuple[str, str]:
    if preset == "custom":
        if not valid_from or not valid_to:
            raise ValidationError("Для custom нужно задать имена колонок начала и окончания", code="missing_interval_columns")
        return valid_from, valid_to
    if preset not in PRESETS:
        raise ValidationError("Пресет интервала должен быть valid, start_end или custom", code="invalid_validity_preset")
    return PRESETS[preset]


def system_fields(valid_from: str, valid_to: str) -> list[FieldSchema]:
    return [
        FieldSchema(valid_from, FieldType.TIMESTAMP, required=True, description="Начало интервала действия", system=True),
        FieldSchema(valid_to, FieldType.TIMESTAMP, required=True, description="Конец интервала, не включая границу", system=True),
        FieldSchema(FLAG_CURRENT, FieldType.BOOLEAN, required=True, description="Открытая текущая версия", system=True),
        FieldSchema(FLAG_DELETED, FieldType.BOOLEAN, required=True, description="Версия закрыта логическим удалением", system=True),
        FieldSchema(CHANGED_BY, FieldType.STRING, required=True, description="Автор бизнес-изменения", system=True),
        FieldSchema(CHANGE_COMMENT, FieldType.STRING, required=False, description="Комментарий бизнес-изменения", system=True),
    ]


def attach_system_fields(fields: list[FieldSchema], valid_from: str, valid_to: str) -> list[FieldSchema]:
    reserved = {valid_from, valid_to, *SYSTEM_FLAGS}
    clash = [field.name for field in fields if field.name in reserved]
    if clash:
        raise ValidationError(
            "Имена системных колонок SCD2 заняты",
            details={"fields": clash},
            errors=[field_error("scd2_column_conflict", "Имена системных колонок SCD2 заняты", name) for name in clash],
        )
    if valid_from == valid_to:
        raise ValidationError("Колонки начала и окончания интервала должны различаться", code="interval_columns_equal")
    return [*fields, *system_fields(valid_from, valid_to)]


def require_zoned_moment(value: datetime | str | None) -> datetime | None:
    """Accept an instant only when the client sent an explicit offset or Z.

    Stored SCD2 values stay naive UTC. A naive client value is rejected so a
    browser's local clock cannot be mistaken for UTC.
    """
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            raise ValidationError(
                "Момент времени должен содержать часовой пояс, например 2024-06-10T10:00:00Z",
                code="timezone_required",
            )
        return value.astimezone(UTC).replace(tzinfo=None)
    text = str(value).strip()
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValidationError("Некорректная дата действия", code="invalid_effective_at") from exc
    if parsed.tzinfo is None:
        raise ValidationError(
            "Момент времени должен содержать часовой пояс, например 2024-06-10T10:00:00Z",
            code="timezone_required",
        )
    return parsed.astimezone(UTC).replace(tzinfo=None)


def parse_moment(value: datetime | str | None, *, default_now: bool = False) -> datetime:
    if value is None or value == "":
        if default_now:
            return datetime.now(UTC).replace(tzinfo=None)
        raise ValidationError("Не задана дата действия", code="missing_effective_at")
    try:
        moment = value if isinstance(value, datetime) else datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValidationError("Некорректная дата действия", code="invalid_effective_at") from exc
    if moment.tzinfo is not None:
        moment = moment.astimezone(UTC).replace(tzinfo=None)
    return moment


def business_fields(dictionary: Dictionary) -> list[FieldSchema]:
    return [field for field in dictionary.fields if not field.system]


def _interval(dictionary: Dictionary, row: dict[str, Any]) -> ValidityInterval:
    return ValidityInterval(
        parse_moment(row.get(dictionary.valid_from_column)),
        parse_moment(row.get(dictionary.valid_to_column)),
    )


def _version_key(dictionary: Dictionary, row: dict[str, Any]) -> tuple[Any, ...]:
    return (*record_key(dictionary, row), str(row.get(dictionary.valid_from_column)))


def _stamp(
    dictionary: Dictionary,
    row: dict[str, Any],
    *,
    valid_from: datetime,
    valid_to: datetime,
    current: bool,
    deleted: bool,
    author: str,
    comment: str,
) -> dict[str, Any]:
    stamped = {field.name: row.get(field.name) for field in business_fields(dictionary)}
    stamped[dictionary.valid_from_column] = valid_from.isoformat(timespec="microseconds")
    stamped[dictionary.valid_to_column] = valid_to.isoformat(timespec="microseconds")
    stamped[FLAG_CURRENT] = current
    stamped[FLAG_DELETED] = deleted
    stamped[CHANGED_BY] = author
    stamped[CHANGE_COMMENT] = comment
    return stamped


def _comparable(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    if hasattr(value, "isoformat") and not isinstance(value, str):
        return value.isoformat()
    return value


def business_equal(dictionary: Dictionary, left: dict[str, Any], right: dict[str, Any]) -> bool:
    return all(_comparable(left.get(field.name)) == _comparable(right.get(field.name)) for field in business_fields(dictionary))


def business_zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError as exc:
        raise ValidationError(
            "Неизвестный часовой пояс бизнес-даты",
            details={"timezone": name},
            code="unknown_timezone",
        ) from exc


def day_end_utc(day: date, timezone: str) -> datetime:
    """UTC instant of the next business midnight. The business day is [midnight, next midnight)."""
    zone = business_zone(timezone)
    next_midnight = datetime(day.year, day.month, day.day, tzinfo=zone) + timedelta(days=1)
    return next_midnight.astimezone(UTC).replace(tzinfo=None)


def business_date(moment: datetime, timezone: str) -> date:
    return moment.replace(tzinfo=UTC).astimezone(business_zone(timezone)).date()


class Scd2Strategy:
    """SCD Type 2: close the current interval and insert a new version."""

    historized = True

    def __init__(self, timezone: str = "Europe/Moscow") -> None:
        self.timezone = timezone
        business_zone(timezone)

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
        visible = self.read_as_of(dictionary, rows, effective_at)
        if any(record_key(dictionary, row) == record_key(dictionary, record) for row in visible):
            raise DuplicateKeyError("Запись с таким первичным ключом уже существует")
        assert_unique(dictionary, visible, record)
        created = self._insert_row(dictionary, rows, record, effective_at, author, comment)
        self.validate_invariants(dictionary, [*rows, created])
        return ChangeSet(inserts=[created], result=created)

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
        visible = self.read_as_of(dictionary, rows, effective_at)
        assert_unique(dictionary, visible, record, ignore_key=record_key(dictionary, key))
        current = self._version_at(dictionary, rows, record_key(dictionary, key), effective_at)
        start = parse_moment(current.get(dictionary.valid_from_column))
        end = parse_moment(current.get(dictionary.valid_to_column))
        if effective_at == start:
            raise ConflictError("Изменение с той же меткой времени уже есть")
        closed = _stamp(
            dictionary,
            current,
            valid_from=start,
            valid_to=effective_at,
            current=False,
            deleted=False,
            author=str(current.get(CHANGED_BY) or author),
            comment=str(current.get(CHANGE_COMMENT) or ""),
        )
        opened = _stamp(
            dictionary,
            record,
            valid_from=effective_at,
            valid_to=end,
            current=end == OPEN_END,
            deleted=False,
            author=author,
            comment=comment,
        )
        next_rows = [closed if _version_key(dictionary, row) == _version_key(dictionary, current) else row for row in rows]
        next_rows.append(opened)
        self.validate_invariants(dictionary, next_rows)
        return ChangeSet(updates=[closed], inserts=[opened], result=opened)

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
        current = self._version_at(dictionary, rows, record_key(dictionary, key), effective_at)
        start = parse_moment(current.get(dictionary.valid_from_column))
        closed = _stamp(
            dictionary,
            current,
            valid_from=start,
            valid_to=effective_at if effective_at > start else start,
            current=False,
            deleted=True,
            author=author,
            comment=comment,
        )
        next_rows = [closed if _version_key(dictionary, row) == _version_key(dictionary, current) else row for row in rows]
        self.validate_invariants(dictionary, next_rows)
        return ChangeSet(updates=[closed], result=closed)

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
        if mode not in {"append", "replace"}:
            raise ValidationError("Режим импорта должен быть append или replace", code="invalid_import_mode")
        counts = Counter(record_key(dictionary, record) for record in records)
        duplicate = next((key for key, count in counts.items() if count > 1), None)
        if duplicate is not None:
            raise ValidationError(
                "Файл содержит повторяющийся первичный ключ",
                details={"key": list(duplicate)},
                code="duplicate_key",
            )
        working = list(rows)
        inserts: list[dict[str, Any]] = []
        updates: list[dict[str, Any]] = []
        current = {record_key(dictionary, row): row for row in self.read_as_of(dictionary, working, effective_at)}
        incoming = {record_key(dictionary, record): record for record in records}
        for key, record in incoming.items():
            previous = current.get(key)
            if previous is None:
                plan = self.plan_insert(
                    dictionary, working, record, effective_at=effective_at, author=author, comment=comment
                )
            elif not business_equal(dictionary, previous, record):
                plan = self.plan_update(
                    dictionary, working, record, record, effective_at=effective_at, author=author, comment=comment
                )
            else:
                continue
            inserts.extend(plan.inserts)
            updates.extend(plan.updates)
            working = _apply_local(dictionary, working, plan)
        if mode == "replace":
            for key, previous in current.items():
                if key not in incoming:
                    plan = self.plan_delete(
                        dictionary, working, previous, effective_at=effective_at, author=author, comment=comment
                    )
                    updates.extend(plan.updates)
                    working = _apply_local(dictionary, working, plan)
        self.validate_invariants(dictionary, working)
        return ChangeSet(inserts=inserts, updates=updates)

    def read_current(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        # The open version may start in the future; the current view is the state at this moment.
        now = datetime.now(UTC).replace(tzinfo=None)
        return self.read_as_of(dictionary, rows, now)

    def read_as_of(self, dictionary: Dictionary, rows: list[dict[str, Any]], moment: datetime) -> list[dict[str, Any]]:
        return [row for row in rows if _interval(dictionary, row).contains(moment)]

    def read_as_of_date(self, dictionary: Dictionary, rows: list[dict[str, Any]], day: date) -> list[dict[str, Any]]:
        """State at the end of the business day.

        A version is returned when valid_from < next midnight and valid_to >= next midnight.
        That is the version covering the last microsecond of the day. A version opened and
        closed on the same day does not reach the next midnight, and a record deleted during
        the day is absent.
        """
        boundary = day_end_utc(day, self.timezone)
        return [
            row
            for row in rows
            if parse_moment(row.get(dictionary.valid_from_column)) < boundary
            and parse_moment(row.get(dictionary.valid_to_column)) >= boundary
        ]

    def history_by_day(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not rows:
            return []
        ordered = sorted(rows, key=lambda row: parse_moment(row.get(dictionary.valid_from_column)))
        first = business_date(parse_moment(ordered[0].get(dictionary.valid_from_column)), self.timezone)
        if any(row.get(FLAG_CURRENT) and not row.get(FLAG_DELETED) for row in ordered):
            last = business_date(datetime.now(UTC).replace(tzinfo=None), self.timezone)
        else:
            final_close = max(parse_moment(row.get(dictionary.valid_to_column)) for row in ordered)
            last = business_date(final_close - timedelta(microseconds=1), self.timezone)
        collapsed: list[dict[str, Any]] = []
        day = first
        while day <= last:
            for row in self.read_as_of_date(dictionary, ordered, day):
                collapsed.append({"day": day.isoformat(), "record": dict(row)})
            day += timedelta(days=1)
        return collapsed

    def validate_invariants(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> None:
        grouped: dict[tuple[Any, ...], list[dict[str, Any]]] = {}
        for row in rows:
            grouped.setdefault(record_key(dictionary, row), []).append(row)
        for key, versions in grouped.items():
            ordered = sorted(versions, key=lambda row: parse_moment(row.get(dictionary.valid_from_column)))
            previous_end: datetime | None = None
            previous_deleted = False
            open_count = 0
            for row in ordered:
                interval = _interval(dictionary, row)
                if interval.valid_to < interval.valid_from or (
                    interval.valid_to == interval.valid_from and not row.get(FLAG_DELETED)
                ):
                    raise ValidationError(f"Пустой интервал версии ключа {key}", code="empty_interval")
                if previous_end is not None and interval.valid_from < previous_end:
                    raise ConflictError(f"Интервалы версий ключа {key} пересекаются")
                if previous_end is not None and interval.valid_from > previous_end and not previous_deleted:
                    raise ValidationError(f"Разрыв между версиями ключа {key}", code="version_gap")
                previous_end = interval.valid_to
                previous_deleted = bool(row.get(FLAG_DELETED))
                if row.get(FLAG_CURRENT) and not row.get(FLAG_DELETED):
                    open_count += 1
                    if interval.valid_to != OPEN_END:
                        raise ValidationError(
                            "Открытая версия должна заканчиваться максимальной датой",
                            code="open_version_end",
                        )
            if open_count > 1:
                raise ConflictError(f"У ключа {key} больше одной текущей версии")

    def _insert_row(
        self,
        dictionary: Dictionary,
        rows: list[dict[str, Any]],
        record: dict[str, Any],
        effective_at: datetime,
        author: str,
        comment: str,
    ) -> dict[str, Any]:
        key = record_key(dictionary, record)
        versions = [row for row in rows if record_key(dictionary, row) == key]
        if any(parse_moment(row.get(dictionary.valid_from_column)) == effective_at for row in versions):
            raise ConflictError("Изменение с той же меткой времени уже есть")
        if any(_interval(dictionary, row).contains(effective_at) for row in versions):
            raise ConflictError("На дату действия уже есть версия этого ключа")
        later = [
            parse_moment(row.get(dictionary.valid_from_column))
            for row in versions
            if parse_moment(row.get(dictionary.valid_from_column)) > effective_at
        ]
        valid_to = min(later) if later else OPEN_END
        return _stamp(
            dictionary,
            record,
            valid_from=effective_at,
            valid_to=valid_to,
            current=valid_to == OPEN_END,
            deleted=False,
            author=author,
            comment=comment,
        )

    def _version_at(
        self, dictionary: Dictionary, rows: list[dict[str, Any]], key: tuple[Any, ...], moment: datetime
    ) -> dict[str, Any]:
        matches = [row for row in rows if record_key(dictionary, row) == key and _interval(dictionary, row).contains(moment)]
        if not matches:
            raise NotFoundError("На дату действия запись не найдена")
        if len(matches) > 1:
            raise ConflictError("На дату действия найдено несколько версий")
        return matches[0]


def _apply_local(dictionary: Dictionary, rows: list[dict[str, Any]], plan: ChangeSet) -> list[dict[str, Any]]:
    updated = list(rows)
    for row in plan.updates:
        key = _version_key(dictionary, row)
        updated = [row if _version_key(dictionary, item) == key else item for item in updated]
    updated.extend(plan.inserts)
    return updated
