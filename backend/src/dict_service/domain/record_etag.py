from __future__ import annotations

import hashlib
import json
from datetime import UTC, date, datetime
from typing import Any

from dict_service.domain.models import Dictionary, FieldType


def _canon_moment(value: datetime | str) -> str:
    if isinstance(value, datetime):
        parsed = value
    else:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    utc = parsed.astimezone(UTC)
    timespec = "microseconds" if utc.microsecond else "seconds"
    return utc.replace(tzinfo=None).isoformat(timespec=timespec) + "Z"


def _moment_columns(dictionary: Dictionary | None) -> frozenset[str]:
    names = {"valid_from_dttm", "valid_to_dttm"}
    if dictionary is None:
        return frozenset(names)
    names = {dictionary.valid_from_column, dictionary.valid_to_column}
    names.update(field.name for field in dictionary.fields if field.type == FieldType.TIMESTAMP)
    return frozenset(names)


def _canon_value(value: Any, *, moment: bool = False) -> Any:
    if isinstance(value, datetime):
        return _canon_moment(value)
    if isinstance(value, date):
        return value.isoformat()
    if moment and isinstance(value, str):
        try:
            return _canon_moment(value)
        except ValueError:
            return value
    return value


def canonical_record_json(row: dict[str, Any], dictionary: Dictionary | None = None) -> str:
    moments = _moment_columns(dictionary)
    payload = {key: _canon_value(row[key], moment=key in moments) for key in sorted(row)}
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def record_etag(row: dict[str, Any], dictionary: Dictionary | None = None) -> str:
    digest = hashlib.sha256(canonical_record_json(row, dictionary).encode("utf-8")).hexdigest()
    return f'"{digest}"'


def record_etags_key(dictionary: Dictionary, row: dict[str, Any]) -> str:
    moments = _moment_columns(dictionary)
    values = [
        _canon_value(row.get(field.name), moment=field.name in moments)
        for field in dictionary.fields
        if field.primary_key
    ]
    if dictionary.historized:
        values.append(_canon_value(row.get(dictionary.valid_from_column), moment=True))
    return json.dumps(values, ensure_ascii=False, separators=(",", ":"))


def record_etags_keys(dictionary: Dictionary, rows: list[dict[str, Any]]) -> list[str]:
    return [record_etags_key(dictionary, row) for row in rows]


def record_etags_map(dictionary: Dictionary, rows: list[dict[str, Any]]) -> dict[str, str]:
    return {record_etags_key(dictionary, row): record_etag(row, dictionary) for row in rows}
