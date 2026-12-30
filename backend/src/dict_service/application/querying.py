import re
from typing import Any

from dict_service.domain.models import Dictionary, RecordPage

_INT = re.compile(r"-?\d+")
_FLOAT = re.compile(r"-?\d+\.\d+")


def _sort_key(value: Any) -> tuple[int, int, Any]:
    if value is None or value == "":
        return (0, 0, "")
    if isinstance(value, bool):
        return (1, 2, str(value).lower())
    if isinstance(value, (int, float)):
        return (1, 1, value)
    text = str(value)
    if _INT.fullmatch(text):
        return (1, 1, int(text))
    if _FLOAT.fullmatch(text):
        return (1, 1, float(text))
    return (1, 2, text.lower())


def apply_query(
    dictionary: Dictionary,
    rows: list[dict[str, Any]],
    *,
    search: str | None,
    filters: dict[str, str],
    sort_by: str | None,
    sort_dir: str,
    page: int,
    page_size: int,
) -> RecordPage:
    filtered = rows
    if search:
        needle = search.lower()
        filtered = [
            row
            for row in filtered
            if any(needle in str(value).lower() for value in row.values() if value is not None)
        ]
    for field, expected in filters.items():
        if expected == "":
            continue
        filtered = [row for row in filtered if str(row.get(field, "")).lower() == expected.lower()]
    if sort_by:
        reverse = sort_dir.lower() == "desc"
        filtered = sorted(filtered, key=lambda row: _sort_key(row.get(sort_by)), reverse=reverse)
    total = len(filtered)
    start = max(page - 1, 0) * page_size
    end = start + page_size
    return RecordPage(items=filtered[start:end], total=total, page=page, page_size=page_size)
