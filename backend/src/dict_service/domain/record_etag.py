from __future__ import annotations

import hashlib
import json
from datetime import UTC, date, datetime
from typing import Any

from dict_service.domain.models import Dictionary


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


def _canon_value(value: Any) -> Any:
    if isinstance(value, datetime):
        return _canon_moment(value)
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, str) and "T" in value:
        try:
            return _canon_moment(value)
        except ValueError:
            return value
    return value


def canonical_record_json(row: dict[str, Any]) -> str:
    payload = {key: _canon_value(row[key]) for key in sorted(row)}
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def record_etag(row: dict[str, Any]) -> str:
    digest = hashlib.sha256(canonical_record_json(row).encode("utf-8")).hexdigest()
    return f'"{digest}"'


def record_etags_key(dictionary: Dictionary, row: dict[str, Any]) -> str:
    values = [_canon_value(row.get(field.name)) for field in dictionary.fields if field.primary_key]
    if dictionary.historized:
        values.append(_canon_value(row.get(dictionary.valid_from_column)))
    return json.dumps(values, ensure_ascii=False, separators=(",", ":"))


def record_etags_map(dictionary: Dictionary, rows: list[dict[str, Any]]) -> dict[str, str]:
    return {record_etags_key(dictionary, row): record_etag(row) for row in rows}
