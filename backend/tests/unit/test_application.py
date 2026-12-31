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
    return DictionaryService(store, store, NoOpQueryEngine(), files, files)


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
        schema="dicts",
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
    added_ru = next(row for row in diff.added if row["code"] == "RU")
    closed_ru = next(item for item in diff.changed if item["before"]["code"] == "RU")
    assert added_ru["name"] == "РФ"
    assert closed_ru["before"]["name"] == "Россия"
    assert closed_ru["after"]["name"] == "Россия"
    assert closed_ru["before"]["valid_from_dttm"] == closed_ru["after"]["valid_from_dttm"]
    assert added_ru["valid_from_dttm"] != closed_ru["after"]["valid_from_dttm"]
    assert closed_ru["after"]["is_current"] is False
    restored = service.rollback(ADMIN, "countries", inserted, "rollback")
    assert restored.author == "admin"
    assert restored.operation == "rollback"
    page = service.list_records(
        VIEWER, "countries", search=None, filters={}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert page.items[0]["name"] == "Россия"


class RecordingQueryEngine:
    def __init__(self) -> None:
        self.refreshed: list[tuple[str, str]] = []

    def refresh_table(self, namespace: str, table: str, *, invalidate: bool = False) -> None:
        self.refreshed.append((namespace, table))


def make_schema_service(schemas: list[str], engine: RecordingQueryEngine | None = None) -> DictionaryService:
    store = InMemoryDictionaryStore(schemas=schemas)
    files = TabularFileAdapter()
    return DictionaryService(store, store, engine or NoOpQueryEngine(), files, files)


def test_list_schemas_requires_create_permission() -> None:
    service = make_schema_service(["ops", "dicts"])
    assert service.list_schemas(ADMIN) == ["dicts", "ops"]
    try:
        service.list_schemas(USER)
        raise AssertionError("editor must not list schemas")
    except ForbiddenError:
        pass
    try:
        service.list_schemas(VIEWER)
        raise AssertionError("viewer must not list schemas")
    except ForbiddenError:
        pass


def test_create_dictionary_in_chosen_schema() -> None:
    engine = RecordingQueryEngine()
    service = make_schema_service(["default", "dicts", "ops"], engine)
    created = service.create_dictionary(
        ADMIN,
        name="regions",
        title="Регионы",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, primary_key=True)],
        comment="create",
        schema="ops",
    )
    assert created.schema == "ops"
    assert created.qualified_name == "ops.regions"
    assert ("ops", "regions") in engine.refreshed


def test_duplicate_dictionary_name_across_schemas() -> None:
    service = make_schema_service(["dicts", "ops"])
    service.create_dictionary(
        ADMIN,
        name="regions",
        title="Регионы",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, primary_key=True)],
        comment="create",
        schema="dicts",
    )
    try:
        service.create_dictionary(
            ADMIN,
            name="regions",
            title="Регионы",
            description="",
            fields=[FieldSchema("code", FieldType.STRING, primary_key=True)],
            comment="create",
            schema="ops",
        )
        raise AssertionError("same name in another schema must conflict")
    except Exception as exc:
        assert exc.__class__.__name__ == "ConflictError"


def test_viewer_cannot_write() -> None:
    service = make_service()
    service.create_dictionary(
        ADMIN,
        name="currencies",
        title="Валюты",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, primary_key=True)],
        comment="create",
        schema="dicts",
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
        schema="dicts",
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
        schema="dicts",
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


def test_scd2_record_count_is_current_undeleted_records() -> None:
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
        historized=True,
    )
    service.insert_record(
        ADMIN, "products", {"sku": "A-1", "title": "v1"}, "insert", effective_at="2024-06-09T09:00:00"
    )
    service.update_record(
        ADMIN,
        "products",
        {"sku": "A-1"},
        {"sku": "A-1", "title": "v2"},
        "update",
        effective_at="2024-06-12T09:00:00",
    )
    listed = next(item for item in service.list_dictionaries(ADMIN) if item.name == "products")
    fetched = service.get_dictionary(ADMIN, "products")
    assert listed.record_count == 1
    assert fetched.record_count == 1
    history = service.record_history(ADMIN, "products", {"sku": "A-1"})
    assert len(history) == 2
    daily = service.record_history(ADMIN, "products", {"sku": "A-1"}, granularity="day")
    assert daily
    assert all(set(item) == {"day", "record"} for item in daily)
    versions = service.record_history(ADMIN, "products", {"sku": "A-1"}, granularity="version")
    assert all("record" not in item and "title" in item for item in versions)


def test_scd1_record_count_keeps_row_total() -> None:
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
        schema="dicts",
        historized=False,
    )
    service.insert_record(ADMIN, "countries", {"code": "RU", "name": "Россия"}, "insert")
    service.insert_record(ADMIN, "countries", {"code": "KZ", "name": "Казахстан"}, "insert")
    listed = next(item for item in service.list_dictionaries(ADMIN) if item.name == "countries")
    fetched = service.get_dictionary(ADMIN, "countries")
    assert listed.record_count == 2
    assert fetched.record_count == 2
