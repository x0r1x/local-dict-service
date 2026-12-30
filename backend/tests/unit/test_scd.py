from datetime import date

from dict_service.application.services import DictionaryService
from dict_service.domain.models import FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine

ADMIN = Principal("admin", AppRole.ADMIN, {"preferred_username": "admin"})


def make_service() -> DictionaryService:
    store = InMemoryDictionaryStore()
    files = TabularFileAdapter()
    return DictionaryService(store, store, NoOpQueryEngine(), files, files, "dicts")


def test_scd2_update_backdate_delete_and_as_of() -> None:
    service = make_service()
    service.create_dictionary(
        ADMIN,
        name="products",
        title="Товары",
        description="",
        fields=[
            FieldSchema("sku", FieldType.STRING, primary_key=True),
            FieldSchema("title", FieldType.STRING, required=True, unique=True),
        ],
        comment="create",
        schema="dicts",
    )
    service.insert_record(
        ADMIN, "products", {"sku": "A-1", "title": "Alpha"}, "insert", effective_at="2024-01-01T00:00:00"
    )
    service.update_record(
        ADMIN,
        "products",
        {"sku": "A-1"},
        {"sku": "A-1", "title": "Alpha 2"},
        "update",
        effective_at="2024-02-01T00:00:00",
    )
    history = service.record_history(ADMIN, "products", {"sku": "A-1"})
    assert len(history) == 2
    assert history[0]["title"] == "Alpha"
    assert history[0]["valid_to_dttm"] == "2024-02-01T00:00:00.000000"
    assert history[0]["is_current"] is False
    assert history[1]["title"] == "Alpha 2"
    assert history[1]["valid_from_dttm"] == "2024-02-01T00:00:00.000000"
    assert history[1]["valid_to_dttm"].startswith("9999-12-31")
    assert history[1]["is_current"] is True

    january = service.list_records(
        ADMIN,
        "products",
        search=None,
        filters={},
        sort_by="sku",
        sort_dir="asc",
        page=1,
        page_size=10,
        as_of_date=date(2024, 1, 15),
    )
    assert january.items[0]["title"] == "Alpha"
    current = service.list_records(
        ADMIN, "products", search=None, filters={}, sort_by="sku", sort_dir="asc", page=1, page_size=10
    )
    assert current.items[0]["title"] == "Alpha 2"

    service.insert_record(
        ADMIN, "products", {"sku": "B-2", "title": "Beta"}, "backdated", effective_at="2023-12-01T00:00:00"
    )
    service.delete_record(ADMIN, "products", {"sku": "B-2"}, "delete", effective_at="2024-03-01T00:00:00")
    current = service.list_records(
        ADMIN, "products", search=None, filters={}, sort_by="sku", sort_dir="asc", page=1, page_size=10
    )
    assert [row["sku"] for row in current.items] == ["A-1"]
    before_delete = service.list_records(
        ADMIN,
        "products",
        search=None,
        filters={},
        sort_by="sku",
        sort_dir="asc",
        page=1,
        page_size=10,
        as_of_date=date(2024, 2, 1),
    )
    assert {row["sku"] for row in before_delete.items} == {"A-1", "B-2"}
    deleted = service.record_history(ADMIN, "products", {"sku": "B-2"})
    assert deleted[0]["deleted_flg"] is True
    assert deleted[0]["valid_to_dttm"] == "2024-03-01T00:00:00.000000"


def test_scd2_import_closes_missing_keys() -> None:
    service = make_service()
    service.create_dictionary(
        ADMIN,
        name="products",
        title="Товары",
        description="",
        fields=[
            FieldSchema("sku", FieldType.STRING, primary_key=True),
            FieldSchema("title", FieldType.STRING, required=True),
        ],
        comment="create",
        schema="dicts",
    )
    service.commit_import(
        ADMIN,
        "products",
        "a.csv",
        b"sku,title\nA-1,Alpha\nB-2,Beta\n",
        {"sku": "sku", "title": "title"},
        "append",
        "import",
        effective_at="2024-01-01T00:00:00",
    )
    service.commit_import(
        ADMIN,
        "products",
        "b.csv",
        b"sku,title\nA-1,Alpha 2\n",
        {"sku": "sku", "title": "title"},
        "replace",
        "replace",
        effective_at="2024-04-01T00:00:00",
    )
    current = service.list_records(
        ADMIN, "products", search=None, filters={}, sort_by="sku", sort_dir="asc", page=1, page_size=10
    )
    assert [(row["sku"], row["title"]) for row in current.items] == [("A-1", "Alpha 2")]
    history = service.record_history(ADMIN, "products", {"sku": "A-1"})
    assert len(history) == 2
    assert history[0]["valid_to_dttm"] == history[1]["valid_from_dttm"]
    closed = service.record_history(ADMIN, "products", {"sku": "B-2"})
    assert closed[0]["deleted_flg"] is True
