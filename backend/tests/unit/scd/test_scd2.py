from datetime import date, datetime

import pytest

from dict_service.domain.errors import ConflictError, ValidationError
from dict_service.domain.models import Dictionary, FieldSchema, FieldType
from dict_service.domain.scd.scd2.strategy import Scd2Strategy, attach_system_fields

FIELDS = attach_system_fields(
    [
        FieldSchema("sku", FieldType.STRING, primary_key=True),
        FieldSchema("title", FieldType.STRING, required=True),
    ],
    "valid_from_dttm",
    "valid_to_dttm",
)
DICTIONARY = Dictionary(
    name="products",
    title="Товары",
    description="",
    fields=FIELDS,
    historized=True,
)


def test_scd2_update_closes_previous_version_and_opens_next() -> None:
    strategy = Scd2Strategy()
    inserted = strategy.plan_insert(
        DICTIONARY,
        [],
        {"sku": "A-1", "title": "Alpha"},
        effective_at=datetime(2024, 1, 1),
        author="admin",
        comment="insert",
    )
    rows = list(inserted.inserts)
    updated = strategy.plan_update(
        DICTIONARY,
        rows,
        {"sku": "A-1"},
        {"sku": "A-1", "title": "Alpha 2"},
        effective_at=datetime(2024, 2, 1),
        author="admin",
        comment="update",
    )
    assert updated.updates[0]["valid_to_dttm"] == "2024-02-01T00:00:00.000000"
    assert updated.updates[0]["is_current"] is False
    assert updated.inserts[0]["valid_from_dttm"] == "2024-02-01T00:00:00.000000"
    assert updated.inserts[0]["valid_to_dttm"].startswith("9999-12-31")
    assert updated.inserts[0]["is_current"] is True
    history = [*updated.updates, *updated.inserts]
    strategy.validate_invariants(DICTIONARY, history)
    assert strategy.read_current(DICTIONARY, history)[0]["title"] == "Alpha 2"
    assert strategy.read_as_of(DICTIONARY, history, datetime(2024, 1, 15))[0]["title"] == "Alpha"


def test_scd2_backdated_insert_and_logical_delete() -> None:
    strategy = Scd2Strategy()
    first = strategy.plan_insert(
        DICTIONARY,
        [],
        {"sku": "B-2", "title": "Beta"},
        effective_at=datetime(2024, 3, 1),
        author="admin",
        comment="insert",
    )
    rows = list(first.inserts)
    earlier = strategy.plan_insert(
        DICTIONARY,
        rows,
        {"sku": "B-2", "title": "Beta old"},
        effective_at=datetime(2024, 1, 1),
        author="admin",
        comment="backdate",
    )
    assert earlier.inserts[0]["valid_to_dttm"] == "2024-03-01T00:00:00.000000"
    assert earlier.inserts[0]["is_current"] is False
    rows = [*rows, *earlier.inserts]
    deleted = strategy.plan_delete(
        DICTIONARY, rows, {"sku": "B-2"}, effective_at=datetime(2024, 4, 1), author="admin", comment="delete"
    )
    assert deleted.updates[0]["deleted_flg"] is True
    assert deleted.updates[0]["is_current"] is False
    rows = [deleted.updates[0] if row["valid_from_dttm"] == deleted.updates[0]["valid_from_dttm"] else row for row in rows]
    assert strategy.read_current(DICTIONARY, rows) == []
    assert strategy.read_as_of(DICTIONARY, rows, datetime(2024, 3, 15))[0]["title"] == "Beta"


def test_scd2_future_change_stays_out_of_the_current_view() -> None:
    strategy = Scd2Strategy()
    inserted = strategy.plan_insert(
        DICTIONARY,
        [],
        {"sku": "F-1", "title": "Now"},
        effective_at=datetime(2024, 1, 1),
        author="admin",
        comment="insert",
    )
    updated = strategy.plan_update(
        DICTIONARY,
        list(inserted.inserts),
        {"sku": "F-1"},
        {"sku": "F-1", "title": "Later"},
        effective_at=datetime(2099, 1, 1),
        author="admin",
        comment="future",
    )
    history = [*updated.updates, *updated.inserts]
    assert strategy.read_current(DICTIONARY, history)[0]["title"] == "Now"
    assert strategy.read_as_of(DICTIONARY, history, datetime(2099, 1, 2))[0]["title"] == "Later"


def test_scd2_rejects_overlapping_insert() -> None:
    strategy = Scd2Strategy()
    inserted = strategy.plan_insert(
        DICTIONARY,
        [],
        {"sku": "A-1", "title": "Alpha"},
        effective_at=datetime(2024, 1, 1),
        author="admin",
        comment="insert",
    )
    with pytest.raises((ConflictError, ValidationError)):
        strategy.plan_insert(
            DICTIONARY,
            inserted.inserts,
            {"sku": "A-1", "title": "Other"},
            effective_at=datetime(2024, 1, 2),
            author="admin",
            comment="dup",
        )


def test_scd2_import_replace_closes_missing_key() -> None:
    strategy = Scd2Strategy()
    first = strategy.plan_import(
        DICTIONARY,
        [],
        [{"sku": "A-1", "title": "Alpha"}, {"sku": "B-2", "title": "Beta"}],
        mode="append",
        effective_at=datetime(2024, 1, 1),
        author="admin",
        comment="import",
    )
    rows = list(first.inserts)
    replaced = strategy.plan_import(
        DICTIONARY,
        rows,
        [{"sku": "A-1", "title": "Alpha 2"}],
        mode="replace",
        effective_at=datetime(2024, 5, 1),
        author="admin",
        comment="replace",
    )
    closed = [row for row in replaced.updates if row["sku"] == "B-2"]
    assert closed[0]["deleted_flg"] is True
    opened = [row for row in replaced.inserts if row["sku"] == "A-1"]
    assert opened[0]["title"] == "Alpha 2"
    assert opened[0]["valid_from_dttm"] == "2024-05-01T00:00:00.000000"


def _apply(rows: list[dict], plan) -> list[dict]:
    updated = list(rows)
    for row in plan.updates:
        key = (row["sku"], row["valid_from_dttm"])
        updated = [row if (item["sku"], item["valid_from_dttm"]) == key else item for item in updated]
    updated.extend(plan.inserts)
    return updated


def test_scd2_as_of_date_returns_last_intraday_version() -> None:
    strategy = Scd2Strategy("Europe/Moscow")
    rows: list[dict] = []
    rows = _apply(
        rows,
        strategy.plan_insert(
            DICTIONARY, rows, {"sku": "A-1", "title": "v1"}, effective_at=datetime(2024, 6, 10, 8, 0), author="a", comment=""
        ),
    )
    for hour, title in ((10, "v2"), (12, "v3"), (15, "v4")):
        rows = _apply(
            rows,
            strategy.plan_update(
                DICTIONARY,
                rows,
                {"sku": "A-1"},
                {"sku": "A-1", "title": title},
                effective_at=datetime(2024, 6, 10, hour, 0, 0, 123456),
                author="a",
                comment="",
            ),
        )
    assert len(rows) == 4
    end_of_day = strategy.read_as_of_date(DICTIONARY, rows, date(2024, 6, 10))
    assert end_of_day[0]["title"] == "v4"
    assert strategy.read_as_of(DICTIONARY, rows, datetime(2024, 6, 10, 11, 0))[0]["title"] == "v2"
    daily = strategy.history_by_day(DICTIONARY, rows)
    assert daily[0]["record"]["title"] == "v4"
    assert {row["record"]["title"] for row in daily} == {"v4"}
    assert all(set(item) == {"day", "record"} for item in daily)


def test_scd2_same_day_open_and_close_is_absent_at_end_of_day() -> None:
    strategy = Scd2Strategy("Europe/Moscow")
    rows = _apply(
        [],
        strategy.plan_insert(
            DICTIONARY,
            [],
            {"sku": "A-1", "title": "short"},
            effective_at=datetime(2024, 6, 10, 9, 0),
            author="a",
            comment="",
        ),
    )
    rows = _apply(
        rows,
        strategy.plan_delete(
            DICTIONARY, rows, {"sku": "A-1"}, effective_at=datetime(2024, 6, 10, 18, 0), author="a", comment=""
        ),
    )
    assert strategy.read_as_of(DICTIONARY, rows, datetime(2024, 6, 10, 12, 0))[0]["title"] == "short"
    assert strategy.read_as_of_date(DICTIONARY, rows, date(2024, 6, 10)) == []
    assert strategy.history_by_day(DICTIONARY, rows) == []


def test_scd2_midday_delete_hides_record_for_that_business_date() -> None:
    strategy = Scd2Strategy("Europe/Moscow")
    rows = _apply(
        [],
        strategy.plan_insert(
            DICTIONARY,
            [],
            {"sku": "A-1", "title": "live"},
            effective_at=datetime(2024, 6, 9, 9, 0),
            author="a",
            comment="",
        ),
    )
    rows = _apply(
        rows,
        strategy.plan_delete(
            DICTIONARY, rows, {"sku": "A-1"}, effective_at=datetime(2024, 6, 10, 12, 0), author="a", comment=""
        ),
    )
    assert strategy.read_as_of_date(DICTIONARY, rows, date(2024, 6, 9))[0]["title"] == "live"
    assert strategy.read_as_of_date(DICTIONARY, rows, date(2024, 6, 10)) == []
    assert strategy.read_as_of(DICTIONARY, rows, datetime(2024, 6, 10, 11, 0))[0]["title"] == "live"


def test_scd2_moscow_day_boundary_uses_utc_storage() -> None:
    strategy = Scd2Strategy("Europe/Moscow")
    rows = _apply(
        [],
        strategy.plan_insert(
            DICTIONARY,
            [],
            {"sku": "A-1", "title": "before midnight"},
            effective_at=datetime(2024, 1, 15, 20, 30),
            author="a",
            comment="",
        ),
    )
    rows = _apply(
        rows,
        strategy.plan_update(
            DICTIONARY,
            rows,
            {"sku": "A-1"},
            {"sku": "A-1", "title": "after midnight"},
            effective_at=datetime(2024, 1, 15, 21, 30),
            author="a",
            comment="",
        ),
    )
    assert strategy.read_as_of_date(DICTIONARY, rows, date(2024, 1, 15))[0]["title"] == "before midnight"
    assert strategy.read_as_of_date(DICTIONARY, rows, date(2024, 1, 16))[0]["title"] == "after midnight"
    utc = Scd2Strategy("UTC")
    assert utc.read_as_of_date(DICTIONARY, rows, date(2024, 1, 15))[0]["title"] == "after midnight"


def test_scd2_rejects_identical_timestamps() -> None:
    strategy = Scd2Strategy()
    rows = _apply(
        [],
        strategy.plan_insert(
            DICTIONARY,
            [],
            {"sku": "A-1", "title": "v1"},
            effective_at=datetime(2024, 6, 10, 8, 0, 0, 1),
            author="a",
            comment="",
        ),
    )
    rows = _apply(
        rows,
        strategy.plan_update(
            DICTIONARY,
            rows,
            {"sku": "A-1"},
            {"sku": "A-1", "title": "v2"},
            effective_at=datetime(2024, 6, 10, 9, 0, 0, 1),
            author="a",
            comment="",
        ),
    )
    with pytest.raises(ConflictError):
        strategy.plan_update(
            DICTIONARY,
            rows,
            {"sku": "A-1"},
            {"sku": "A-1", "title": "v3"},
            effective_at=datetime(2024, 6, 10, 9, 0, 0, 1),
            author="a",
            comment="",
        )


def test_history_by_day_wraps_day_and_skips_absent_days() -> None:
    strategy = Scd2Strategy("Europe/Moscow")
    rows = _apply(
        [],
        strategy.plan_insert(
            DICTIONARY,
            [],
            {"sku": "A-1", "title": "v1"},
            effective_at=datetime(2024, 6, 9, 9, 0),
            author="a",
            comment="",
        ),
    )
    rows = _apply(
        rows,
        strategy.plan_delete(
            DICTIONARY,
            rows,
            {"sku": "A-1"},
            effective_at=datetime(2024, 6, 10, 12, 0),
            author="a",
            comment="",
        ),
    )
    rows = _apply(
        rows,
        strategy.plan_insert(
            DICTIONARY,
            rows,
            {"sku": "A-1", "title": "v2"},
            effective_at=datetime(2024, 6, 12, 9, 0),
            author="a",
            comment="",
        ),
    )
    daily = strategy.history_by_day(DICTIONARY, rows)
    days = [item["day"] for item in daily]
    assert date(2024, 6, 10).isoformat() not in days
    assert date(2024, 6, 11).isoformat() not in days
    assert days[0] == "2024-06-09"
    assert "2024-06-12" in days
    assert all(set(item) == {"day", "record"} for item in daily)
    assert all(item["record"]["sku"] == "A-1" for item in daily)
    assert all("day" not in item["record"] for item in daily)
    by_day = {item["day"]: item["record"]["title"] for item in daily}
    assert by_day["2024-06-09"] == "v1"
    assert by_day["2024-06-12"] == "v2"


def test_history_by_day_keeps_user_field_named_day() -> None:
    fields = attach_system_fields(
        [
            FieldSchema("day", FieldType.STRING, primary_key=True),
            FieldSchema("title", FieldType.STRING, required=True),
        ],
        "valid_from_dttm",
        "valid_to_dttm",
    )
    dictionary = Dictionary(
        name="calendar",
        title="Календарь",
        description="",
        fields=fields,
        historized=True,
    )
    strategy = Scd2Strategy("Europe/Moscow")
    inserted = strategy.plan_insert(
        dictionary,
        [],
        {"day": "2024-01-01", "title": "v1"},
        effective_at=datetime(2024, 6, 9, 9, 0),
        author="a",
        comment="",
    )
    daily = strategy.history_by_day(dictionary, list(inserted.inserts))
    assert daily[0]["record"]["day"] == "2024-01-01"
    assert daily[0]["day"] == "2024-06-09"
    assert set(daily[0]) == {"day", "record"}
