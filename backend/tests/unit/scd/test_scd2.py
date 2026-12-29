from datetime import datetime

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
    assert updated.updates[0]["valid_to_dttm"] == "2024-02-01T00:00:00"
    assert updated.updates[0]["is_current"] is False
    assert updated.inserts[0]["valid_from_dttm"] == "2024-02-01T00:00:00"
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
    assert earlier.inserts[0]["valid_to_dttm"] == "2024-03-01T00:00:00"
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
    assert opened[0]["valid_from_dttm"] == "2024-05-01T00:00:00"
