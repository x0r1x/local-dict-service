import os
from datetime import UTC, datetime

import pytest

from dict_service.application.services import DictionaryService
from dict_service.config import Settings
from dict_service.domain.errors import ConflictError, NotFoundError, ValidationError
from dict_service.domain.models import FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.iceberg import IcebergDictionaryStore
from dict_service.infrastructure.impala import NoOpQueryEngine

pytestmark = pytest.mark.integration

ADMIN = Principal("admin", AppRole.ADMIN, {"preferred_username": "admin"})
QUERY = dict(search=None, filters={}, sort_by=None, sort_dir="asc", page=1, page_size=25)


def _service() -> DictionaryService:
    settings = Settings(
        hive_uri=os.getenv("HIVE_URI", "thrift://localhost:9083"),
        s3_endpoint=os.getenv("S3_ENDPOINT", "http://localhost:9000"),
        s3_access_key=os.getenv("S3_ACCESS_KEY", os.getenv("DICT_SERVICE_S3_ACCESS_KEY", "dict-service")),
        s3_secret_key=os.getenv("S3_SECRET_KEY", os.getenv("DICT_SERVICE_S3_SECRET_KEY", "dict-service-secret")),
        seed_demo=False,
    )
    store = IcebergDictionaryStore(settings)
    files = TabularFileAdapter()
    return DictionaryService(store, store, NoOpQueryEngine(), files, files)


@pytest.fixture(scope="module")
def service() -> DictionaryService:
    if os.getenv("RUN_INTEGRATION") != "1":
        pytest.skip("integration stand is not enabled")
    return _service()


def _drop(service: DictionaryService, name: str) -> None:
    try:
        service.delete_dictionary(ADMIN, name)
    except NotFoundError:
        pass


def _create_historized(service: DictionaryService, name: str) -> None:
    _drop(service, name)
    service.create_dictionary(
        ADMIN,
        name=name,
        title="PR1",
        description="",
        fields=[
            FieldSchema("code", FieldType.STRING, required=True, primary_key=True),
            FieldSchema("name", FieldType.STRING, required=True),
        ],
        comment="create",
        schema="dicts",
        historized=True,
    )


def _create_scd1(service: DictionaryService, name: str, *, name_required: bool = True) -> None:
    _drop(service, name)
    service.create_dictionary(
        ADMIN,
        name=name,
        title="PR1",
        description="",
        fields=[
            FieldSchema("code", FieldType.STRING, required=True, primary_key=True),
            FieldSchema("name", FieldType.STRING, required=name_required),
        ],
        comment="create",
        schema="dicts",
        historized=False,
    )


def _identifier_names(service: DictionaryService, name: str) -> set[str]:
    store = service._repository
    table = store._load(name)
    by_id = {field.field_id: field.name for field in table.schema().fields}
    return {by_id[field_id] for field_id in (table.schema().identifier_field_ids or [])}


def _catalog_snapshots(service: DictionaryService, name: str):
    table = service._repository._load(name)
    return list(table.snapshots())


def test_iceberg_scd2_diff_keeps_versions_with_distinct_valid_from(service: DictionaryService) -> None:
    name = "it_pr1_diff"
    _create_historized(service, name)
    try:
        service.insert_record(ADMIN, name, {"code": "A", "name": "old"}, "insert", effective_at="2026-01-01T00:00:00Z")
        before = service.get_dictionary(ADMIN, name).current_snapshot_id
        service.update_record(
            ADMIN, name, {"code": "A"}, {"code": "A", "name": "new"}, "update", effective_at="2026-02-01T00:00:00Z"
        )
        after = service.get_dictionary(ADMIN, name).current_snapshot_id
        diff = service.diff_snapshots(ADMIN, name, before, after)
        added_from = {str(row.get("valid_from_dttm")) for row in diff.added}
        changed_from = {str(item["before"].get("valid_from_dttm")) for item in diff.changed}
        assert any(stamp.startswith("2026-02-01") for stamp in added_from)
        assert any(stamp.startswith("2026-01-01") for stamp in changed_from)
    finally:
        _drop(service, name)


def test_iceberg_schema_update_is_one_commit_and_keeps_valid_from(service: DictionaryService) -> None:
    name = "it_pr1_schema"
    _create_historized(service, name)
    try:
        store = service._repository
        before = service.get_dictionary(ADMIN, name)
        before_ids = {snapshot.snapshot_id for snapshot in _catalog_snapshots(service, name)}
        fields = list(before.fields) + [FieldSchema("note", FieldType.STRING, required=False)]
        updated = service.update_schema(ADMIN, name, fields=fields, title=None, description=None, comment="schema")
        after_ids = {snapshot.snapshot_id for snapshot in _catalog_snapshots(service, name)}
        new_ids = after_ids - before_ids
        visible = service.list_snapshots(ADMIN, name)
        table = store._load(name)
        business_key = table.metadata.properties.get("dict.business-key")
        assert updated.current_snapshot_id != before.current_snapshot_id
        assert len(new_ids) == 1
        assert visible[0].snapshot_id == updated.current_snapshot_id
        assert all(item.summary.get("dict.service") != "true" for item in visible)
        identifiers = _identifier_names(service, name)
        assert "code" in identifiers
        assert "valid_from_dttm" in identifiers
        assert business_key == '["code"]'
        current = next(snapshot for snapshot in _catalog_snapshots(service, name) if snapshot.snapshot_id == updated.current_snapshot_id)
        summary = store.list_snapshots(name)[0].summary
        assert summary.get("dict.visible") == "true"
        assert current.snapshot_id == updated.current_snapshot_id
    finally:
        _drop(service, name)


def test_iceberg_optional_to_required_and_null_reject(service: DictionaryService) -> None:
    name = "it_pr1_required"
    _create_scd1(service, name, name_required=False)
    try:
        service.insert_record(ADMIN, name, {"code": "RU", "name": "Россия"}, "insert")
        filled = []
        for field in service.get_dictionary(ADMIN, name).fields:
            filled.append(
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
        updated = service.update_schema(ADMIN, name, fields=filled, title=None, description=None, comment="req")
        assert next(field for field in updated.fields if field.name == "name").required is True

        empty_name = "it_pr1_required_null"
        _create_scd1(service, empty_name, name_required=False)
        service.insert_record(ADMIN, empty_name, {"code": "RU", "name": None}, "insert")
        before = service.get_dictionary(ADMIN, empty_name)
        requested = []
        for field in before.fields:
            requested.append(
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
            service.update_schema(ADMIN, empty_name, fields=requested, title=None, description=None, comment="req")
        after = service.get_dictionary(ADMIN, empty_name)
        assert next(field for field in after.fields if field.name == "name").required is False
        assert after.current_snapshot_id == before.current_snapshot_id
        _drop(service, empty_name)
    finally:
        _drop(service, name)


def test_iceberg_rollback_writes_new_visible_snapshot(service: DictionaryService) -> None:
    name = "it_pr1_rollback"
    _create_scd1(service, name)
    try:
        service.insert_record(ADMIN, name, {"code": "RU", "name": "Россия"}, "insert")
        ancestor_id = service.get_dictionary(ADMIN, name).current_snapshot_id
        ancestor_rows = service._repository.get_all_records(name)
        service.update_record(ADMIN, name, {"code": "RU"}, {"code": "RU", "name": "РФ"}, "update")
        before = service.get_dictionary(ADMIN, name).current_snapshot_id
        rolled = service.rollback(ADMIN, name, ancestor_id, "back")
        assert rolled.snapshot_id != ancestor_id
        assert rolled.snapshot_id != before
        assert rolled.summary.get("dict.operation") == "rollback"
        assert rolled.summary.get("dict.visible") == "true"
        assert rolled.summary.get("operation") != "rollback"
        assert rolled.summary.get("target_snapshot_id") == str(ancestor_id)
        assert rolled.summary.get("author") == "admin"
        assert service._repository.get_all_records(name) == ancestor_rows
        with pytest.raises(ConflictError):
            service.rollback(ADMIN, name, rolled.snapshot_id, "current")
        with pytest.raises(NotFoundError):
            service.rollback(ADMIN, name, 1, "foreign")
    finally:
        _drop(service, name)


def test_iceberg_rollback_restores_schema_of_target(service: DictionaryService) -> None:
    name = "it_pr1_rollback_schema"
    _create_scd1(service, name)
    try:
        service.insert_record(ADMIN, name, {"code": "RU", "name": "Россия"}, "insert")
        current = service.get_dictionary(ADMIN, name)
        with_removed = list(current.fields) + [FieldSchema("removed_col", FieldType.STRING, required=False)]
        service.update_schema(ADMIN, name, fields=with_removed, title=None, description=None, comment="add")
        service.insert_record(ADMIN, name, {"code": "KZ", "name": "Казахстан", "removed_col": "keep"}, "insert")
        target_id = service.get_dictionary(ADMIN, name).current_snapshot_id
        evolved = [field for field in service.get_dictionary(ADMIN, name).fields if field.name != "removed_col"]
        evolved.append(FieldSchema("added_later", FieldType.STRING, required=False))
        renamed = []
        for field in evolved:
            if field.name == "name":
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
        service.update_schema(ADMIN, name, fields=renamed, title=None, description=None, comment="evolve")
        rolled = service.rollback(ADMIN, name, target_id, "back")
        names = [field.name for field in service.get_dictionary(ADMIN, name).fields]
        restored = next(row for row in service._repository.get_all_records(name) if row["code"] == "KZ")
        assert "removed_col" in names
        assert "added_later" not in names
        assert "name" in names
        assert "title" not in names
        assert restored["removed_col"] == "keep"
        assert rolled.summary.get("dict.operation") == "rollback"
        identifiers = _identifier_names(service, name)
        assert "code" in identifiers
    finally:
        _drop(service, name)


def test_iceberg_as_of_skips_service_snapshot(service: DictionaryService) -> None:
    name = "it_pr1_as_of"
    _create_scd1(service, name)
    try:
        service.insert_record(ADMIN, name, {"code": "RU", "name": "Россия"}, "insert")
        ancestor_id = service.get_dictionary(ADMIN, name).current_snapshot_id
        service.update_record(ADMIN, name, {"code": "RU"}, {"code": "RU", "name": "РФ"}, "update")
        updated_rows = service._repository.get_all_records(name)
        service.rollback(ADMIN, name, ancestor_id, "back")
        catalog = _catalog_snapshots(service, name)
        service_snaps = []
        store = service._repository
        for snapshot in catalog:
            raw = snapshot.summary
            mapping = raw.model_dump() if hasattr(raw, "model_dump") else dict(raw or {})
            additional = getattr(raw, "_additional_properties", {}) if raw is not None else {}
            merged = {**mapping, **additional}
            if str(merged.get("dict.service")) == "true":
                service_snaps.append(snapshot)
        assert service_snaps, "откат должен оставить промежуточный служебный снимок"
        service_snap = max(service_snaps, key=lambda item: item.timestamp_ms)
        service_time = datetime.fromtimestamp(service_snap.timestamp_ms / 1000, tz=UTC)
        rows = store.get_all_records(name, as_of=service_time)
        assert rows
        assert rows == updated_rows
        assert next(row for row in rows if row["code"] == "RU")["name"] == "РФ"
        visible_ids = {item.snapshot_id for item in service.list_snapshots(ADMIN, name)}
        assert service_snap.snapshot_id not in visible_ids
        with pytest.raises(NotFoundError):
            store.get_all_records(name, snapshot_id=service_snap.snapshot_id)
        with pytest.raises(NotFoundError):
            service.rollback(ADMIN, name, service_snap.snapshot_id, "service")
    finally:
        _drop(service, name)


def test_iceberg_as_of_dttm_is_current_snapshot_business_slice(service: DictionaryService) -> None:
    name = "it_pr1_slice"
    _create_historized(service, name)
    try:
        service.insert_record(ADMIN, name, {"code": "A", "name": "later"}, "c", effective_at="2026-06-02T00:00:00Z")
        before = service.list_records(ADMIN, name, as_of_dttm="2026-06-01T10:00:00Z", **QUERY)
        after_start = service.list_records(ADMIN, name, as_of_dttm="2026-06-02T12:00:00Z", **QUERY)
        assert before.total == 0
        assert after_start.total == 1
        assert after_start.items[0]["code"] == "A"
        travel = service.list_records(ADMIN, name, as_of=datetime(2026, 6, 2, 12, 0, tzinfo=UTC), **QUERY)
        assert travel.total == 0
    finally:
        _drop(service, name)


