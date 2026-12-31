from __future__ import annotations

import inspect
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from dict_service.application.services import DictionaryService
from dict_service.config import Settings
from dict_service.domain.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from dict_service.domain.models import FieldSchema, FieldType, Principal, SnapshotInfo
from dict_service.domain.permissions import ROLE_PERMISSIONS, AppRole, Permission
from dict_service.domain.scd.scd2.strategy import Scd2Strategy, attach_system_fields
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.iceberg import IcebergDictionaryStore
from dict_service.infrastructure.keycloak import FakeTokenValidator
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine
from dict_service.main import create_app

ADMIN = Principal("admin", AppRole.ADMIN, {"preferred_username": "admin"})
USER = Principal("editor", AppRole.USER, {"preferred_username": "editor"})
VIEWER = Principal("viewer", AppRole.VIEWER, {"preferred_username": "viewer"})
QUERY = dict(search=None, filters={}, sort_by=None, sort_dir="asc", page=1, page_size=25)
ADMIN_AUTH = {"Authorization": "Bearer admin-token"}
VIEWER_AUTH = {"Authorization": "Bearer viewer-token"}


def make_service() -> tuple[DictionaryService, InMemoryDictionaryStore]:
    store = InMemoryDictionaryStore()
    files = TabularFileAdapter()
    return DictionaryService(store, store, NoOpQueryEngine(), files, files), store


def make_client(store: InMemoryDictionaryStore | None = None) -> tuple[TestClient, InMemoryDictionaryStore]:
    store = store or InMemoryDictionaryStore()
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    validator = FakeTokenValidator(
        {
            "admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}},
            "viewer-token": {"preferred_username": "viewer", "realm_access": {"roles": ["viewer"]}},
        }
    )
    return TestClient(create_app(dictionary_service=service, identity_provider=validator)), store


def create_historized(service: DictionaryService, name: str = "products") -> None:
    service.create_dictionary(
        ADMIN,
        name=name,
        title="Товары",
        description="",
        fields=[
            FieldSchema("code", FieldType.STRING, primary_key=True, required=True),
            FieldSchema("name", FieldType.STRING, required=True),
        ],
        comment="create",
        schema="dicts",
        historized=True,
    )


def create_scd1(service: DictionaryService, name: str = "countries", *, name_required: bool = True) -> None:
    service.create_dictionary(
        ADMIN,
        name=name,
        title="Страны",
        description="",
        fields=[
            FieldSchema("code", FieldType.STRING, primary_key=True, required=True),
            FieldSchema("name", FieldType.STRING, required=name_required),
        ],
        comment="create",
        schema="dicts",
        historized=False,
    )


def _etag(client: TestClient, name: str) -> str:
    return client.get(f"/api/v1/dictionaries/{name}", headers=ADMIN_AUTH).headers["etag"]


def _iceberg_store(monkeypatch) -> IcebergDictionaryStore:
    monkeypatch.setattr("dict_service.infrastructure.iceberg.load_catalog", lambda *a, **k: object())
    monkeypatch.setattr("dict_service.infrastructure.iceberg.patch_hive_client", lambda: None)
    monkeypatch.setattr("dict_service.infrastructure.iceberg._ensure_bucket", lambda settings: None)
    return IcebergDictionaryStore(Settings(seed_demo=False))


def _schema_for(store: IcebergDictionaryStore, fields: list[FieldSchema], valid_from: str | None):
    params = inspect.signature(store._schema).parameters
    if "valid_from_column" in params:
        return store._schema(fields, valid_from)
    return store._schema(fields)


def _identifier_names(schema) -> set[str]:
    by_id = {field.field_id: field.name for field in schema.fields}
    return {by_id[field_id] for field_id in schema.identifier_field_ids}


def test_scd2_diff_keeps_versions_with_distinct_valid_from() -> None:
    service, store = make_service()
    create_historized(service)
    dictionary = store.get_dictionary("products")
    left_id = 11
    right_id = 12
    left = [
        {"code": "A", "name": "old", "valid_from_dttm": "2026-01-01T00:00:00", "valid_to_dttm": "2026-02-01T00:00:00"},
        {"code": "A", "name": "new", "valid_from_dttm": "2026-02-01T00:00:00", "valid_to_dttm": "9999-12-31T23:59:59"},
    ]
    right = [
        {"code": "A", "name": "older", "valid_from_dttm": "2026-01-01T00:00:00", "valid_to_dttm": "2026-02-01T00:00:00"},
        {"code": "A", "name": "new", "valid_from_dttm": "2026-02-01T00:00:00", "valid_to_dttm": "9999-12-31T23:59:59"},
    ]
    store.history_rows["products"][left_id] = left
    store.history_rows["products"][right_id] = right
    diff = store.diff("products", left_id, right_id)
    assert dictionary.historized is True
    assert len(diff.changed) == 1
    assert diff.changed[0]["before"]["name"] == "old"
    assert diff.changed[0]["after"]["name"] == "older"
    assert diff.changed[0]["before"]["valid_from_dttm"] == "2026-01-01T00:00:00"


def test_scd2_diff_after_update_does_not_collapse_history() -> None:
    service, store = make_service()
    create_historized(service)
    service.insert_record(USER, "products", {"code": "A", "name": "old"}, "insert", effective_at="2026-01-01T00:00:00Z")
    before = store.get_dictionary("products").current_snapshot_id
    service.update_record(
        USER, "products", {"code": "A"}, {"code": "A", "name": "new"}, "update", effective_at="2026-02-01T00:00:00Z"
    )
    after = store.get_dictionary("products").current_snapshot_id
    diff = service.diff_snapshots(USER, "products", before, after)
    added_from = {row["valid_from_dttm"] for row in diff.added}
    changed_from = {item["before"]["valid_from_dttm"] for item in diff.changed}
    assert any(str(stamp).startswith("2026-02-01") for stamp in added_from)
    assert any(str(stamp).startswith("2026-01-01") for stamp in changed_from)


def test_scd1_diff_compares_business_pk_only() -> None:
    service, store = make_service()
    create_scd1(service)
    service.insert_record(USER, "countries", {"code": "RU", "name": "Россия"}, "insert")
    before = store.get_dictionary("countries").current_snapshot_id
    service.update_record(USER, "countries", {"code": "RU"}, {"code": "RU", "name": "РФ"}, "update")
    after = store.get_dictionary("countries").current_snapshot_id
    diff = service.diff_snapshots(USER, "countries", before, after)
    assert len(diff.changed) == 1
    assert diff.changed[0]["before"]["name"] == "Россия"
    assert diff.changed[0]["after"]["name"] == "РФ"
    assert diff.key_fields == ["code"]


def test_update_schema_commits_once_and_keeps_business_key() -> None:
    service, store = make_service()
    create_historized(service)
    before = store.get_dictionary("products").current_snapshot_id
    fields = list(store.get_dictionary("products").fields)
    fields.append(FieldSchema("note", FieldType.STRING, required=False))
    service.update_schema(ADMIN, "products", fields=fields, title=None, description=None, comment="schema")
    current = store.get_dictionary("products")
    snapshots = store.list_snapshots("products")
    assert current.current_snapshot_id != before
    assert snapshots[0].snapshot_id == current.current_snapshot_id
    assert snapshots[0].parent_id == before
    assert current.fields[-1].name == "note" or any(field.name == "note" for field in current.fields)
    assert [field.name for field in current.fields if field.primary_key] == ["code"]


def test_rename_keeps_field_id() -> None:
    service, store = make_service()
    create_historized(service)
    current = store.get_dictionary("products")
    renamed = []
    original_id = None
    for field in current.fields:
        if field.name == "name":
            original_id = field.field_id
            renamed.append(
                FieldSchema(
                    "title",
                    field.type,
                    required=field.required,
                    primary_key=field.primary_key,
                    unique=field.unique,
                    description=field.description,
                    field_id=field.field_id,
                    system=field.system,
                )
            )
        else:
            renamed.append(field)
    service.update_schema(ADMIN, "products", fields=renamed, title=None, description=None, comment="rename")
    updated = store.get_dictionary("products")
    title = next(field for field in updated.fields if field.name == "title")
    assert title.field_id == original_id
    assert any(field.name == "valid_from_dttm" for field in updated.fields)


def test_optional_to_required_succeeds_when_column_filled() -> None:
    service, store = make_service()
    create_scd1(service, name_required=False)
    service.insert_record(USER, "countries", {"code": "RU", "name": "Россия"}, "insert")
    fields = []
    for field in store.get_dictionary("countries").fields:
        fields.append(
            FieldSchema(
                field.name,
                field.type,
                required=True,
                primary_key=field.primary_key,
                unique=field.unique,
                description=field.description,
                field_id=field.field_id,
                system=field.system,
            )
        )
    updated = service.update_schema(ADMIN, "countries", fields=fields, title=None, description=None, comment="req")
    assert next(field for field in updated.fields if field.name == "name").required is True


def test_optional_to_required_rejects_nulls() -> None:
    service, store = make_service()
    create_scd1(service, name_required=False)
    service.insert_record(USER, "countries", {"code": "RU", "name": None}, "insert")
    before = store.get_dictionary("countries")
    fields = []
    for field in before.fields:
        fields.append(
            FieldSchema(
                field.name,
                field.type,
                required=True if field.name == "name" else field.required,
                primary_key=field.primary_key,
                unique=field.unique,
                description=field.description,
                field_id=field.field_id,
                system=field.system,
            )
        )
    with pytest.raises(ValidationError):
        service.update_schema(ADMIN, "countries", fields=fields, title=None, description=None, comment="req")
    after = store.get_dictionary("countries")
    assert next(field for field in after.fields if field.name == "name").required is False
    assert after.current_snapshot_id == before.current_snapshot_id


def test_rollback_creates_new_snapshot_with_target_rows() -> None:
    service, store = make_service()
    create_scd1(service)
    service.insert_record(USER, "countries", {"code": "RU", "name": "Россия"}, "insert")
    ancestor_id = store.get_dictionary("countries").current_snapshot_id
    ancestor_rows = store.get_all_records("countries")
    service.update_record(USER, "countries", {"code": "RU"}, {"code": "RU", "name": "РФ"}, "update")
    before = store.get_dictionary("countries").current_snapshot_id
    rolled = service.rollback(ADMIN, "countries", ancestor_id, "back")
    assert rolled.snapshot_id != ancestor_id
    assert rolled.snapshot_id != before
    assert rolled.summary.get("dict.operation") == "rollback"
    assert rolled.summary.get("dict.visible") == "true"
    assert "operation" not in rolled.summary or rolled.summary["operation"] != "rollback"
    assert rolled.summary.get("target_snapshot_id") == str(ancestor_id)
    assert store.get_all_records("countries") == ancestor_rows
    assert store.get_dictionary("countries").current_snapshot_id == rolled.snapshot_id


def test_rollback_to_current_snapshot_is_conflict() -> None:
    service, store = make_service()
    create_scd1(service)
    current = store.get_dictionary("countries").current_snapshot_id
    with pytest.raises(ConflictError):
        service.rollback(ADMIN, "countries", current, "noop")


def test_rollback_to_unknown_snapshot_is_not_found() -> None:
    service, _store = make_service()
    create_scd1(service)
    with pytest.raises(NotFoundError):
        service.rollback(ADMIN, "countries", 999_999, "missing")


def test_rollback_to_later_saved_user_snapshot_is_allowed() -> None:
    service, store = make_service()
    create_scd1(service)
    service.insert_record(USER, "countries", {"code": "RU", "name": "Россия"}, "insert")
    first = store.get_dictionary("countries").current_snapshot_id
    service.update_record(USER, "countries", {"code": "RU"}, {"code": "RU", "name": "РФ"}, "update")
    later = store.get_dictionary("countries").current_snapshot_id
    later_rows = store.get_all_records("countries")
    service.rollback(ADMIN, "countries", first, "back")
    current_id = store.get_dictionary("countries").current_snapshot_id
    current = next(item for item in store.snapshots["countries"] if item.snapshot_id == current_id)
    current.parent_id = first
    rolled = service.rollback(ADMIN, "countries", later, "forward")
    assert rolled.snapshot_id != later
    assert store.get_all_records("countries") == later_rows


def test_rollback_restores_removed_added_and_renamed_columns() -> None:
    service, store = make_service()
    create_scd1(service)
    service.insert_record(USER, "countries", {"code": "RU", "name": "Россия"}, "insert")
    current = store.get_dictionary("countries")
    with_removed = list(current.fields) + [FieldSchema("removed_col", FieldType.STRING, required=False)]
    service.update_schema(ADMIN, "countries", fields=with_removed, title=None, description=None, comment="add removed")
    service.insert_record(USER, "countries", {"code": "KZ", "name": "Казахстан", "removed_col": "keep"}, "insert")
    target_id = store.get_dictionary("countries").current_snapshot_id
    evolved = [field for field in store.get_dictionary("countries").fields if field.name != "removed_col"]
    evolved.append(FieldSchema("added_later", FieldType.STRING, required=False))
    renamed = []
    for field in evolved:
        if field.name == "name":
            renamed.append(
                FieldSchema(
                    "old_name",
                    field.type,
                    required=field.required,
                    primary_key=field.primary_key,
                    unique=field.unique,
                    description=field.description,
                    field_id=field.field_id,
                    system=field.system,
                )
            )
        else:
            renamed.append(field)
    service.update_schema(ADMIN, "countries", fields=renamed, title=None, description=None, comment="evolve")
    rolled = service.rollback(ADMIN, "countries", target_id, "back")
    names = [field.name for field in store.get_dictionary("countries").fields]
    assert "removed_col" in names
    assert "added_later" not in names
    assert "name" in names
    assert "old_name" not in names
    restored = next(row for row in store.get_all_records("countries") if row["code"] == "KZ")
    assert restored["removed_col"] == "keep"
    assert rolled.summary.get("dict.operation") == "rollback"


def test_list_snapshots_hides_service_snapshots() -> None:
    service, store = make_service()
    create_scd1(service)
    service.insert_record(USER, "countries", {"code": "RU", "name": "Россия"}, "insert")
    user_id = store.get_dictionary("countries").current_snapshot_id
    service_id = store._next_snapshot
    store._next_snapshot += 1
    store.snapshots["countries"].append(
        SnapshotInfo(
            snapshot_id=service_id,
            parent_id=user_id,
            timestamp=datetime.now(UTC),
            operation="overwrite",
            author="admin",
            comment="service",
            summary={"dict.service": "true", "author": "admin", "comment": "service"},
        )
    )
    store.history_rows["countries"][service_id] = []
    visible = store.list_snapshots("countries")
    assert all(item.summary.get("dict.service") != "true" for item in visible)
    assert any(item.snapshot_id == user_id for item in visible)
    assert all(item.snapshot_id != service_id for item in visible)


def test_time_travel_to_service_snapshot_is_not_found() -> None:
    service, store = make_service()
    create_scd1(service)
    service.insert_record(USER, "countries", {"code": "RU", "name": "Россия"}, "insert")
    user_id = store.get_dictionary("countries").current_snapshot_id
    service_id = store._next_snapshot
    store._next_snapshot += 1
    store.snapshots["countries"].append(
        SnapshotInfo(
            snapshot_id=service_id,
            parent_id=user_id,
            timestamp=datetime.now(UTC),
            operation="delete",
            author="admin",
            comment="service",
            summary={"dict.service": "true"},
        )
    )
    store.history_rows["countries"][service_id] = []
    with pytest.raises(NotFoundError):
        store.get_all_records("countries", snapshot_id=service_id)
    with pytest.raises(NotFoundError):
        service.rollback(ADMIN, "countries", service_id, "no")


def test_as_of_skips_service_snapshot() -> None:
    service, store = make_service()
    create_scd1(service)
    service.insert_record(USER, "countries", {"code": "RU", "name": "Россия"}, "insert")
    user_rows = store.get_all_records("countries")
    user_id = store.get_dictionary("countries").current_snapshot_id
    user_snap = next(item for item in store.snapshots["countries"] if item.snapshot_id == user_id)
    service_time = user_snap.timestamp + timedelta(seconds=1)
    service_id = store._next_snapshot
    store._next_snapshot += 1
    store.snapshots["countries"].append(
        SnapshotInfo(
            snapshot_id=service_id,
            parent_id=user_id,
            timestamp=service_time,
            operation="delete",
            author="admin",
            comment="service",
            summary={"dict.service": "true"},
        )
    )
    store.history_rows["countries"][service_id] = []
    later_id = store._next_snapshot
    store._next_snapshot += 1
    later_time = service_time + timedelta(seconds=1)
    store.snapshots["countries"].append(
        SnapshotInfo(
            snapshot_id=later_id,
            parent_id=service_id,
            timestamp=later_time,
            operation="rollback",
            author="admin",
            comment="visible",
            summary={"dict.operation": "rollback", "dict.visible": "true"},
        )
    )
    store.history_rows["countries"][later_id] = list(user_rows)
    store.tables["countries"].current_snapshot_id = later_id
    store.rows["countries"] = list(user_rows)
    rows = store.get_all_records("countries", as_of=service_time)
    assert rows == user_rows


def test_as_of_dttm_keeps_business_time_slice(monkeypatch: pytest.MonkeyPatch) -> None:
    service, _store = make_service()
    create_historized(service, "products")
    service.insert_record(
        USER,
        "products",
        {"code": "A", "name": "later"},
        "c",
        effective_at="2026-06-02T00:00:00Z",
    )
    stripped = frozenset(item for item in ROLE_PERMISSIONS[AppRole.VIEWER] if item != Permission.DICT_HISTORY)
    monkeypatch.setitem(ROLE_PERMISSIONS, AppRole.VIEWER, stripped)
    before = service.list_records(VIEWER, "products", as_of_dttm="2026-06-01T10:00:00Z", **QUERY)
    assert before.total == 0
    after_start = service.list_records(VIEWER, "products", as_of_dttm="2026-06-02T12:00:00Z", **QUERY)
    assert after_start.total == 1
    assert after_start.items[0]["code"] == "A"
    with pytest.raises(ForbiddenError):
        service.list_records(VIEWER, "products", as_of=datetime(2026, 6, 2, 12, 0, tzinfo=UTC), **QUERY)


def test_as_of_date_keeps_business_day_slice(monkeypatch: pytest.MonkeyPatch) -> None:
    service, _store = make_service()
    create_historized(service, "products")
    service.insert_record(
        USER,
        "products",
        {"code": "A", "name": "later"},
        "c",
        effective_at="2026-06-02T00:00:00Z",
    )
    stripped = frozenset(item for item in ROLE_PERMISSIONS[AppRole.VIEWER] if item != Permission.DICT_HISTORY)
    monkeypatch.setitem(ROLE_PERMISSIONS, AppRole.VIEWER, stripped)
    before = service.list_records(VIEWER, "products", as_of_date=datetime(2026, 6, 1).date(), **QUERY)
    assert before.total == 0
    on_day = service.list_records(VIEWER, "products", as_of_date=datetime(2026, 6, 2).date(), **QUERY)
    assert on_day.total == 1
    assert on_day.items[0]["code"] == "A"


def test_scd2_import_rejects_duplicate_pk_in_file() -> None:
    service, store = make_service()
    create_historized(service)
    before = store.get_all_records("products")
    csv = b"code,name\nA,one\nA,two\n"
    result = service.validate_import(USER, "products", "rows.csv", csv, {"code": "code", "name": "name"}, "append")
    assert result.valid is False
    assert result.rejected_rows >= 1
    with pytest.raises(ValidationError):
        service.commit_import(USER, "products", "rows.csv", csv, {"code": "code", "name": "name"}, "append", "dup")
    assert store.get_all_records("products") == before


def test_scd2_plan_import_rejects_duplicate_pk() -> None:
    fields = attach_system_fields(
        [
            FieldSchema("code", FieldType.STRING, primary_key=True),
            FieldSchema("name", FieldType.STRING, required=True),
        ],
        "valid_from_dttm",
        "valid_to_dttm",
    )
    from dict_service.domain.models import Dictionary

    dictionary = Dictionary(name="products", title="t", description="", fields=fields, historized=True)
    strategy = Scd2Strategy()
    with pytest.raises(ValidationError):
        strategy.plan_import(
            dictionary,
            [],
            [{"code": "A", "name": "one"}, {"code": "A", "name": "two"}],
            mode="append",
            effective_at=datetime(2026, 6, 2),
            author="editor",
            comment="dup",
        )


def test_parallel_schema_keeps_each_table_valid_from(monkeypatch) -> None:
    store = _iceberg_store(monkeypatch)
    started = [
        FieldSchema("code", FieldType.STRING, primary_key=True, required=True, field_id=1),
        FieldSchema("started_at", FieldType.TIMESTAMP, required=True, field_id=2),
        FieldSchema("started_to", FieldType.TIMESTAMP, required=True, field_id=3),
    ]
    opened = [
        FieldSchema("code", FieldType.STRING, primary_key=True, required=True, field_id=1),
        FieldSchema("opened_at", FieldType.TIMESTAMP, required=True, field_id=2),
        FieldSchema("opened_to", FieldType.TIMESTAMP, required=True, field_id=3),
    ]
    store._pending_valid_from = "opened_at"
    started_schema = _schema_for(store, started, "started_at")
    store._pending_valid_from = "started_at"
    opened_schema = _schema_for(store, opened, "opened_at")
    started_ids = _identifier_names(started_schema)
    opened_ids = _identifier_names(opened_schema)
    assert "started_at" in started_ids
    assert "opened_at" in opened_ids
    assert "opened_at" not in started_ids
    assert "started_at" not in opened_ids


def test_iceberg_rollback_does_not_use_rollback_to_snapshot_or_overwrite() -> None:
    source = inspect.getsource(IcebergDictionaryStore.rollback)
    assert "rollback_to_snapshot" not in source
    assert ".overwrite(" not in source
    assert "dict.visible" in source


def test_schema_and_rollback_require_if_match() -> None:
    client, _store = make_client()
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN_AUTH,
        json={
            "name": "countries",
            "schema": "dicts",
            "historized": False,
            "fields": [
                {"name": "code", "type": "string", "primary_key": True, "required": True},
                {"name": "name", "type": "string", "required": True},
            ],
        },
    )
    assert created.status_code == 201
    missing_schema = client.put(
        "/api/v1/dictionaries/countries/schema",
        headers=ADMIN_AUTH,
        json={"fields": [{"name": "code", "type": "string", "primary_key": True, "required": True, "field_id": 1}]},
    )
    assert missing_schema.status_code == 428
    stale_schema = client.put(
        "/api/v1/dictionaries/countries/schema",
        headers={**ADMIN_AUTH, "If-Match": '"999"'},
        json={"fields": [{"name": "code", "type": "string", "primary_key": True, "required": True, "field_id": 1}]},
    )
    assert stale_schema.status_code == 412
    missing_rollback = client.post(
        "/api/v1/dictionaries/countries/rollback",
        headers=ADMIN_AUTH,
        json={"snapshot_id": 1, "comment": "back"},
    )
    assert missing_rollback.status_code == 428
    stale_rollback = client.post(
        "/api/v1/dictionaries/countries/rollback",
        headers={**ADMIN_AUTH, "If-Match": '"999"'},
        json={"snapshot_id": 1, "comment": "back"},
    )
    assert stale_rollback.status_code == 412


def test_viewer_cannot_use_time_travel_without_history(monkeypatch: pytest.MonkeyPatch) -> None:
    client, store = make_client()
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN_AUTH,
        json={
            "name": "products",
            "schema": "dicts",
            "historized": True,
            "fields": [
                {"name": "code", "type": "string", "primary_key": True, "required": True},
                {"name": "name", "type": "string", "required": True},
            ],
        },
    )
    assert created.status_code == 201
    snapshot_id = store.get_dictionary("products").current_snapshot_id
    stripped = frozenset(item for item in ROLE_PERMISSIONS[AppRole.VIEWER] if item != Permission.DICT_HISTORY)
    monkeypatch.setitem(ROLE_PERMISSIONS, AppRole.VIEWER, stripped)
    travel = client.get(
        f"/api/v1/dictionaries/products/records?snapshot_id={snapshot_id}",
        headers=VIEWER_AUTH,
    )
    assert travel.status_code == 403
    sliced = client.get(
        "/api/v1/dictionaries/products/records?as_of_dttm=2026-06-02T12:00:00Z",
        headers=VIEWER_AUTH,
    )
    assert sliced.status_code == 200
