from datetime import datetime

import pytest

from dict_service.domain.errors import ConflictError, NotFoundError
from dict_service.domain.models import Dictionary, FieldSchema, FieldType
from dict_service.domain.scd.scd1.strategy import Scd1Strategy

DICTIONARY = Dictionary(
    name="countries",
    title="Страны",
    description="",
    fields=[
        FieldSchema("code", FieldType.STRING, primary_key=True),
        FieldSchema("name", FieldType.STRING, required=True, unique=True),
    ],
)
NOW = datetime(2024, 1, 1)


def test_scd1_insert_update_and_physical_delete() -> None:
    strategy = Scd1Strategy()
    inserted = strategy.plan_insert(
        DICTIONARY, [], {"code": "RU", "name": "Россия"}, effective_at=NOW, author="admin", comment="insert"
    )
    assert inserted.inserts == [{"code": "RU", "name": "Россия"}]
    rows = list(inserted.inserts)
    updated = strategy.plan_update(
        DICTIONARY,
        rows,
        {"code": "RU"},
        {"code": "RU", "name": "РФ"},
        effective_at=NOW,
        author="admin",
        comment="update",
    )
    assert updated.updates[0]["name"] == "РФ"
    deleted = strategy.plan_delete(
        DICTIONARY, updated.updates, {"code": "RU"}, effective_at=NOW, author="admin", comment="delete"
    )
    assert deleted.deletes == [{"code": "RU"}]


def test_scd1_rejects_duplicate_key_and_missing_delete() -> None:
    strategy = Scd1Strategy()
    rows = [{"code": "RU", "name": "Россия"}]
    with pytest.raises(ConflictError):
        strategy.plan_insert(DICTIONARY, rows, {"code": "RU", "name": "РФ"}, effective_at=NOW, author="a", comment="")
    with pytest.raises(NotFoundError):
        strategy.plan_delete(DICTIONARY, rows, {"code": "KZ"}, effective_at=NOW, author="a", comment="")


def test_scd1_import_replace_returns_full_plan() -> None:
    strategy = Scd1Strategy()
    plan = strategy.plan_import(
        DICTIONARY,
        [{"code": "RU", "name": "Россия"}],
        [{"code": "KZ", "name": "Казахстан"}],
        mode="replace",
        effective_at=NOW,
        author="admin",
        comment="replace",
    )
    assert plan.replace_all == [{"code": "KZ", "name": "Казахстан"}]
    assert strategy.read_current(DICTIONARY, plan.replace_all or []) == plan.replace_all
