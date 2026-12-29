from dict_service.application.services import DictionaryService
from dict_service.domain.errors import ForbiddenError
from dict_service.domain.models import FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine

ADMIN = Principal("admin", AppRole.ADMIN, {"preferred_username": "admin"})
USER = Principal("editor", AppRole.USER, {"preferred_username": "editor"})
VIEWER = Principal("viewer", AppRole.VIEWER, {"preferred_username": "viewer"})


def make_service() -> DictionaryService:
    store = InMemoryDictionaryStore()
    files = TabularFileAdapter()
    return DictionaryService(store, store, NoOpQueryEngine(), files, files, "dicts")


def test_create_crud_and_history() -> None:
    service = make_service()
    service.create_dictionary(
        ADMIN,
        name="countries",
        title="Страны",
        description="",
        fields=[
            FieldSchema("code", FieldType.STRING, primary_key=True),
            FieldSchema("name", FieldType.STRING, required=True),
        ],
        comment="create",
    )
    service.insert_record(USER, "countries", {"code": "RU", "name": "Россия"}, "insert")
    page = service.list_records(
        VIEWER, "countries", search="рос", filters={}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert page.total == 1
    snapshots = service.list_snapshots(VIEWER, "countries")
    assert snapshots[0].author == "editor"
    inserted = snapshots[0].snapshot_id
    service.update_record(USER, "countries", {"code": "RU"}, {"code": "RU", "name": "РФ"}, "update")
    current = service.list_snapshots(USER, "countries")[0].snapshot_id
    diff = service.diff_snapshots(USER, "countries", inserted, current)
    assert diff.changed
    assert diff.changed[0]["after"]["name"] == "РФ"
    restored = service.rollback(ADMIN, "countries", inserted, "rollback")
    assert restored.author == "admin"
    assert restored.operation == "rollback"
    page = service.list_records(
        VIEWER, "countries", search=None, filters={}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert page.items[0]["name"] == "Россия"


def test_viewer_cannot_write() -> None:
    service = make_service()
    service.create_dictionary(
        ADMIN,
        name="currencies",
        title="Валюты",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, primary_key=True)],
        comment="create",
    )
    try:
        service.insert_record(VIEWER, "currencies", {"code": "RUB"}, "nope")
        raise AssertionError("viewer must not write")
    except ForbiddenError:
        pass


def test_user_cannot_rollback_or_change_schema() -> None:
    service = make_service()
    created = service.create_dictionary(
        ADMIN,
        name="currencies",
        title="Валюты",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, primary_key=True)],
        comment="create",
    )
    try:
        service.rollback(USER, "currencies", created.current_snapshot_id or 1, "no")
        raise AssertionError("user must not rollback")
    except ForbiddenError:
        pass
    try:
        service.update_schema(
            USER,
            "currencies",
            fields=[FieldSchema("code", FieldType.STRING, primary_key=True, field_id=1)],
            title=None,
            description=None,
            comment="no",
        )
        raise AssertionError("user must not change schema")
    except ForbiddenError:
        pass


def test_import_csv_preview_and_commit() -> None:
    service = make_service()
    service.create_dictionary(
        ADMIN,
        name="countries",
        title="Страны",
        description="",
        fields=[
            FieldSchema("code", FieldType.STRING, primary_key=True),
            FieldSchema("name", FieldType.STRING, required=True),
        ],
        comment="create",
    )
    content = "code,name\nKZ,Казахстан\n".encode()
    preview = service.preview_import(USER, "countries", "countries.csv", content)
    assert preview.suggested_mapping["code"] == "code"
    result = service.commit_import(
        USER,
        "countries",
        "countries.csv",
        content,
        {"code": "code", "name": "name"},
        "append",
        "import",
    )
    assert result.valid
    page = service.list_records(
        USER, "countries", search=None, filters={}, sort_by=None, sort_dir="asc", page=1, page_size=10
    )
    assert page.total == 1
