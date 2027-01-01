from __future__ import annotations

import inspect
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pyarrow as pa
import pytest
from fastapi.testclient import TestClient
from pyiceberg.exceptions import CommitFailedException, NoSuchTableError
from pyiceberg.expressions import AlwaysTrue, And, EqualTo

from dict_service.application.services import DictionaryService
from dict_service.config import Settings
from dict_service.domain.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from dict_service.domain.models import FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole
from dict_service.domain.scd.base import ChangeSet
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.iceberg import IcebergDictionaryStore
from dict_service.infrastructure.keycloak import FakeTokenValidator
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine
from dict_service.main import create_app

ADMIN = Principal("admin", AppRole.ADMIN, {"preferred_username": "admin"})
USER = Principal("editor", AppRole.USER, {"preferred_username": "editor"})
ADMIN_AUTH = {"Authorization": "Bearer admin-token"}
QUERY = dict(search=None, filters={}, sort_by=None, sort_dir="asc", page=1, page_size=25)


def _type_name(field_type: FieldType) -> str:
    return {
        FieldType.STRING: "StringType",
        FieldType.INT: "IntegerType",
        FieldType.LONG: "LongType",
        FieldType.FLOAT: "FloatType",
        FieldType.DOUBLE: "DoubleType",
        FieldType.BOOLEAN: "BooleanType",
        FieldType.DATE: "DateType",
        FieldType.TIMESTAMP: "TimestampType",
    }[field_type]


def _arrow_type(field_type: FieldType) -> pa.DataType:
    return {
        FieldType.STRING: pa.string(),
        FieldType.INT: pa.int32(),
        FieldType.LONG: pa.int64(),
        FieldType.FLOAT: pa.float32(),
        FieldType.DOUBLE: pa.float64(),
        FieldType.BOOLEAN: pa.bool_(),
        FieldType.DATE: pa.date32(),
        FieldType.TIMESTAMP: pa.timestamp("us"),
    }[field_type]


class RecordingTable:
    """In-memory Iceberg table that records write calls and snapshot properties."""

    def __init__(self, schema: str, name: str, fields: list[FieldSchema], *, historized: bool = False) -> None:
        self._ident = (schema, name)
        self.historized = historized
        self.fields = list(fields)
        self.rows: list[dict[str, Any]] = []
        self.overwrite_calls = 0
        self.upsert_calls = 0
        self.delete_calls = 0
        self.append_calls = 0
        self.transaction_calls = 0
        self.delete_properties: dict[str, str] = {}
        self.append_properties: dict[str, str] = {}
        self.write_log: list[tuple[str, dict[str, str]]] = []
        self._snapshots: list[SimpleNamespace] = []
        self._next_snapshot = 1
        self._write_error: Exception | None = None
        self._commit_error: Exception | None = None
        self.metadata = SimpleNamespace(
            properties={
                "dict.title": name,
                "dict.description": "",
                "dict.schema": schema,
                "dict.historized": "true" if historized else "false",
                "dict.valid-from": "valid_from_dttm",
                "dict.valid-to": "valid_to_dttm",
                "dict.business-key": '["code"]',
                "dict.unique-fields": "[]",
            },
            snapshot_log=[],
        )
        self._commit_snapshot({"dict.operation": "create", "author": "admin", "comment": "create"})

    def name(self):
        return self._ident

    def location(self):
        return f"s3a://warehouse/{self._ident[0]}.db/{self._ident[1]}"

    def current_snapshot(self):
        return self._snapshots[-1] if self._snapshots else None

    def snapshots(self):
        return list(self._snapshots)

    def snapshot_by_id(self, snapshot_id: int):
        return next((item for item in self._snapshots if item.snapshot_id == snapshot_id), None)

    def schema(self):
        nested = []
        identifier_ids = []
        for index, field in enumerate(self.fields, start=1):
            field_id = field.field_id or index
            nested.append(
                SimpleNamespace(
                    name=field.name,
                    field_id=field_id,
                    required=field.required,
                    doc=field.description or "",
                    field_type=type(_type_name(field.type), (), {})(),
                )
            )
            if field.primary_key or (self.historized and field.name == "valid_from_dttm"):
                identifier_ids.append(field_id)
        return SimpleNamespace(fields=nested, identifier_field_ids=identifier_ids)

    def scan(self, **kwargs):
        rows = list(self.rows)
        row_filter = kwargs.get("row_filter")
        if row_filter is not None:
            rows = [row for row in rows if _matches(row, row_filter)]
        selected = kwargs.get("selected_fields")
        columns = [field.name for field in self.fields]
        if selected and selected != ("*",):
            columns = [name for name in columns if name in set(selected)]

        class _Scan:
            def to_arrow(self_inner):
                arrays = {}
                schema_fields = []
                by_name = {field.name: field for field in self.fields}
                for name in columns:
                    field = by_name[name]
                    schema_fields.append(pa.field(name, _arrow_type(field.type), nullable=not field.required))
                    arrays[name] = [row.get(name) for row in rows]
                return pa.Table.from_pydict(arrays, schema=pa.schema(schema_fields))

        return _Scan()

    def overwrite(self, data, snapshot_properties=None):
        self.overwrite_calls += 1
        props = dict(snapshot_properties or {})
        self.write_log.append(("overwrite", props))
        self._raise_write()
        self.rows = data.to_pylist()
        self._commit_snapshot(props)
        return None

    def upsert(self, data, snapshot_properties=None):
        self.upsert_calls += 1
        props = dict(snapshot_properties or {})
        self.write_log.append(("upsert", props))
        self._raise_write()
        incoming = data.to_pylist()
        keys = {tuple(row.get(field.name) for field in self.fields if field.primary_key) for row in incoming}
        kept = [
            row
            for row in self.rows
            if tuple(row.get(field.name) for field in self.fields if field.primary_key) not in keys
        ]
        self.rows = [*kept, *incoming]
        self._commit_snapshot(props)
        return SimpleNamespace(rows_updated=0, rows_inserted=len(incoming))

    def delete(self, predicate, snapshot_properties=None):
        self.delete_calls += 1
        props = dict(snapshot_properties or {})
        self.delete_properties = props
        self.write_log.append(("delete", props))
        self._raise_write()
        self.rows = [row for row in self.rows if not _matches(row, predicate)]
        self._commit_snapshot(props)
        return None

    def append(self, data, snapshot_properties=None):
        self.append_calls += 1
        props = dict(snapshot_properties or {})
        self.append_properties = props
        self.write_log.append(("append", props))
        self._raise_write()
        self.rows.extend(data.to_pylist())
        self._commit_snapshot(props)
        return None

    def transaction(self):
        table = self
        table.transaction_calls += 1

        class _Txn:
            def __enter__(self):
                return self

            def __exit__(self, exctype, exc, tb):
                if exctype is None and table._commit_error is not None:
                    raise table._commit_error
                return None

            def delete(self, predicate, snapshot_properties=None):
                return table.delete(predicate, snapshot_properties=snapshot_properties)

            def append(self, data, snapshot_properties=None):
                return table.append(data, snapshot_properties=snapshot_properties)

            def overwrite(self, data, snapshot_properties=None):
                return table.overwrite(data, snapshot_properties=snapshot_properties)

            def upsert(self, data, snapshot_properties=None):
                return table.upsert(data, snapshot_properties=snapshot_properties)

            def _stage(self, updates, requirements):
                del updates, requirements
                return None

        return _Txn()

    def _raise_write(self) -> None:
        if self._write_error is not None:
            raise self._write_error
        if self._commit_error is not None:
            raise self._commit_error

    def _commit_snapshot(self, props: dict[str, str]) -> None:
        snapshot_id = self._next_snapshot
        self._next_snapshot += 1
        parent = self._snapshots[-1].snapshot_id if self._snapshots else None
        summary = {"total-records": str(len(self.rows)), **props}
        snapshot = SimpleNamespace(
            snapshot_id=snapshot_id,
            parent_snapshot_id=parent,
            timestamp_ms=int(datetime.now(UTC).timestamp() * 1000),
            summary=summary,
        )
        self._snapshots.append(snapshot)
        self.metadata.snapshot_log.append(SimpleNamespace(timestamp_ms=snapshot.timestamp_ms, snapshot_id=snapshot_id))


def _matches(row: dict[str, Any], predicate: Any) -> bool:
    if predicate is None or isinstance(predicate, AlwaysTrue):
        return True
    if isinstance(predicate, EqualTo):
        left = row.get(predicate.term.name if hasattr(predicate.term, "name") else predicate.term)
        right = predicate.literal.value if hasattr(predicate.literal, "value") else predicate.literal
        return str(left) == str(right)
    if isinstance(predicate, And):
        return _matches(row, predicate.left) and _matches(row, predicate.right)
    text = str(predicate)
    for key, value in row.items():
        if f"{key}" in text and str(value) in text:
            return True
    return False


class FakeCatalog:
    def __init__(self, table: RecordingTable) -> None:
        self.table = table
        self.namespaces = ["dicts"]

    def list_namespaces(self):
        return [("dicts",)]

    def load_namespace_properties(self, namespace: str):
        return {"location": "s3a://warehouse/dicts.db"}

    def list_tables(self, namespace: str):
        return [self.table.name()]

    def load_table(self, identifier: str):
        ident = identifier if isinstance(identifier, str) else ".".join(identifier)
        expected = f"{self.table._ident[0]}.{self.table._ident[1]}"
        if ident != expected:
            raise NoSuchTableError(ident)
        return self.table


class GetAllRecordsSpy(InMemoryDictionaryStore):
    def __init__(self) -> None:
        super().__init__()
        self.get_all_records_calls = 0

    def get_all_records(self, name: str, *, snapshot_id: int | None = None, as_of: datetime | None = None):
        self.get_all_records_calls += 1
        return super().get_all_records(name, snapshot_id=snapshot_id, as_of=as_of)


def _scd1_fields() -> list[FieldSchema]:
    return [
        FieldSchema("code", FieldType.STRING, primary_key=True, required=True, field_id=1),
        FieldSchema("name", FieldType.STRING, required=True, field_id=2),
    ]


def _scd2_fields() -> list[FieldSchema]:
    return [
        *_scd1_fields(),
        FieldSchema("valid_from_dttm", FieldType.TIMESTAMP, required=True, field_id=3, system=True),
        FieldSchema("valid_to_dttm", FieldType.TIMESTAMP, required=True, field_id=4, system=True),
        FieldSchema("is_current", FieldType.BOOLEAN, required=True, field_id=5, system=True),
        FieldSchema("deleted_flg", FieldType.BOOLEAN, required=True, field_id=6, system=True),
        FieldSchema("changed_by", FieldType.STRING, required=True, field_id=7, system=True),
        FieldSchema("change_comment", FieldType.STRING, required=False, field_id=8, system=True),
    ]


def _store(monkeypatch, table: RecordingTable) -> IcebergDictionaryStore:
    catalog = FakeCatalog(table)
    monkeypatch.setattr("dict_service.infrastructure.iceberg.load_catalog", lambda *a, **k: catalog)
    monkeypatch.setattr("dict_service.infrastructure.iceberg.patch_hive_client", lambda: None)
    monkeypatch.setattr("dict_service.infrastructure.iceberg._ensure_bucket", lambda settings: None)
    store = IcebergDictionaryStore(Settings(seed_demo=False))
    store._open_catalog()
    return store


def _service_with_spy() -> tuple[DictionaryService, GetAllRecordsSpy]:
    store = GetAllRecordsSpy()
    files = TabularFileAdapter()
    return DictionaryService(store, store, NoOpQueryEngine(), files, files), store


def _create_scd1(service: DictionaryService, name: str = "cities") -> None:
    service.create_dictionary(
        ADMIN,
        name=name,
        title="Города",
        description="",
        fields=_scd1_fields(),
        comment="create",
        schema="dicts",
        historized=False,
    )


def _create_scd2(service: DictionaryService, name: str = "products") -> None:
    service.create_dictionary(
        ADMIN,
        name=name,
        title="Товары",
        description="",
        fields=_scd1_fields(),
        comment="create",
        schema="dicts",
        historized=True,
    )


def _assert_no_stock_write(table: RecordingTable) -> None:
    assert table.overwrite_calls == 0
    assert table.upsert_calls == 0


def _assert_snapshot_flags(table: RecordingTable) -> None:
    for snapshot in table.snapshots():
        summary = snapshot.summary if isinstance(snapshot.summary, dict) else dict(getattr(snapshot.summary, "_additional_properties", {}))
        assert not (summary.get("dict.service") == "true" and summary.get("dict.visible") == "true")


def test_write_methods_do_not_call_upsert_or_overwrite() -> None:
    for method in (
        IcebergDictionaryStore.apply_changeset,
        IcebergDictionaryStore.insert_record,
        IcebergDictionaryStore.update_record,
        IcebergDictionaryStore.replace_records,
    ):
        source = inspect.getsource(method)
        assert ".upsert(" not in source
        assert ".overwrite(" not in source
        assert "upsert(" not in source
        assert "overwrite(" not in source


def test_scd1_update_uses_delete_then_append(monkeypatch: pytest.MonkeyPatch) -> None:
    table = RecordingTable("dicts", "cities", _scd1_fields())
    table.rows = [{"code": "A", "name": "old"}]
    store = _store(monkeypatch, table)
    store.apply_changeset(
        "cities",
        ChangeSet(updates=[{"code": "A", "name": "B"}]),
        author="u",
        comment="c",
    )
    _assert_no_stock_write(table)
    assert table.delete_calls == 1
    assert table.append_calls == 1
    assert table.delete_properties.get("dict.service") == "true"
    assert "dict.visible" not in table.delete_properties
    assert table.append_properties.get("dict.visible") == "true"
    assert "dict.service" not in table.append_properties
    _assert_snapshot_flags(table)


def test_store_scd1_update_record_uses_delete_then_append(monkeypatch: pytest.MonkeyPatch) -> None:
    table = RecordingTable("dicts", "cities", _scd1_fields())
    table.rows = [{"code": "A", "name": "old"}]
    store = _store(monkeypatch, table)
    store.update_record("cities", {"code": "A"}, {"code": "A", "name": "B"}, author="u", comment="c")
    _assert_no_stock_write(table)
    assert table.delete_calls == 1
    assert table.append_calls == 1
    assert table.delete_properties.get("dict.service") == "true"
    assert table.append_properties.get("dict.visible") == "true"


def test_scd1_insert_appends_visible_snapshot(monkeypatch: pytest.MonkeyPatch) -> None:
    table = RecordingTable("dicts", "cities", _scd1_fields())
    store = _store(monkeypatch, table)
    store.apply_changeset(
        "cities",
        ChangeSet(inserts=[{"code": "Z", "name": "n"}]),
        author="u",
        comment="insert",
    )
    _assert_no_stock_write(table)
    assert table.delete_calls == 0
    assert table.append_calls == 1
    assert table.append_properties.get("dict.visible") == "true"
    assert table.append_properties.get("dict.service") != "true"
    assert table.append_properties.get("dict.operation") == "overwrite"


def test_scd1_delete_uses_delete_without_overwrite(monkeypatch: pytest.MonkeyPatch) -> None:
    table = RecordingTable("dicts", "cities", _scd1_fields())
    table.rows = [{"code": "A", "name": "old"}]
    store = _store(monkeypatch, table)
    store.apply_changeset("cities", ChangeSet(deletes=[{"code": "A"}]), author="u", comment="delete")
    _assert_no_stock_write(table)
    assert table.delete_calls == 1
    assert table.append_calls == 0
    assert table.delete_properties.get("dict.visible") == "true"
    assert table.delete_properties.get("dict.service") != "true"


def test_mixed_update_and_insert_hides_intermediate_snapshots(monkeypatch: pytest.MonkeyPatch) -> None:
    table = RecordingTable("dicts", "cities", _scd1_fields())
    table.rows = [{"code": "A", "name": "old"}]
    store = _store(monkeypatch, table)
    before = {item.snapshot_id for item in store.list_snapshots("cities")}
    store.apply_changeset(
        "cities",
        ChangeSet(updates=[{"code": "A", "name": "B"}], inserts=[{"code": "C", "name": "D"}]),
        author="u",
        comment="mixed",
    )
    visible = [item for item in store.list_snapshots("cities") if item.snapshot_id not in before]
    assert len(visible) == 1
    assert visible[0].summary.get("dict.visible") == "true"
    service_ids = [
        snapshot.snapshot_id
        for snapshot in table.snapshots()
        if (snapshot.summary if isinstance(snapshot.summary, dict) else {}).get("dict.service") == "true"
    ]
    assert service_ids
    assert table.transaction_calls == 1
    _assert_no_stock_write(table)
    _assert_snapshot_flags(table)
    update_appends = [props for kind, props in table.write_log if kind == "append"]
    assert update_appends
    assert update_appends[0].get("dict.service") == "true"
    assert update_appends[-1].get("dict.visible") == "true"


def test_scd2_update_deletes_physical_key_and_appends_versions(monkeypatch: pytest.MonkeyPatch) -> None:
    table = RecordingTable("dicts", "products", _scd2_fields(), historized=True)
    opened = {
        "code": "A",
        "name": "old",
        "valid_from_dttm": datetime(2026, 1, 1),
        "valid_to_dttm": datetime(9999, 12, 31, 23, 59, 59),
        "is_current": True,
        "deleted_flg": False,
        "changed_by": "admin",
        "change_comment": "insert",
    }
    table.rows = [opened]
    store = _store(monkeypatch, table)
    closed = {**opened, "valid_to_dttm": datetime(2026, 2, 1), "is_current": False}
    newer = {
        **opened,
        "name": "new",
        "valid_from_dttm": datetime(2026, 2, 1),
        "changed_by": "u",
        "change_comment": "update",
    }
    before = store.get_dictionary("products").current_snapshot_id
    store.apply_changeset("products", ChangeSet(updates=[closed], inserts=[newer]), author="u", comment="update")
    current = store.get_dictionary("products")
    _assert_no_stock_write(table)
    assert table.delete_calls == 1
    assert table.append_calls == 1
    assert table.delete_properties.get("dict.service") == "true"
    assert table.append_properties.get("dict.visible") == "true"
    assert current.current_snapshot_id != before
    visible = store.list_snapshots("products")
    assert visible[0].snapshot_id == current.current_snapshot_id
    _assert_snapshot_flags(table)


def test_replace_deletes_current_rows_then_appends(monkeypatch: pytest.MonkeyPatch) -> None:
    table = RecordingTable("dicts", "cities", _scd1_fields())
    table.rows = [{"code": "A", "name": "old"}]
    store = _store(monkeypatch, table)
    store.apply_changeset(
        "cities",
        ChangeSet(replace_all=[{"code": "B", "name": "new"}]),
        author="u",
        comment="replace",
    )
    _assert_no_stock_write(table)
    assert table.delete_calls == 1
    assert table.append_calls == 1
    assert table.delete_properties.get("dict.service") == "true"
    assert table.append_properties.get("dict.visible") == "true"
    store.replace_records("cities", [{"code": "C", "name": "c"}], author="u", comment="replace")
    _assert_no_stock_write(table)


def test_insert_does_not_load_all_records() -> None:
    service, repo = _service_with_spy()
    _create_scd1(service)
    repo.get_all_records_calls = 0
    service.insert_record(USER, "cities", {"code": "Z", "name": "n"}, "c")
    assert repo.get_all_records_calls == 0


def test_update_does_not_load_all_records() -> None:
    service, repo = _service_with_spy()
    _create_scd1(service)
    service.insert_record(USER, "cities", {"code": "A", "name": "old"}, "c")
    repo.get_all_records_calls = 0
    service.update_record(USER, "cities", {"code": "A"}, {"code": "A", "name": "B"}, "c")
    assert repo.get_all_records_calls == 0


def test_delete_does_not_load_all_records() -> None:
    service, repo = _service_with_spy()
    _create_scd1(service)
    service.insert_record(USER, "cities", {"code": "A", "name": "old"}, "c")
    repo.get_all_records_calls = 0
    service.delete_record(USER, "cities", {"code": "A"}, "c")
    assert repo.get_all_records_calls == 0


def test_bulk_upsert_does_not_load_all_records() -> None:
    service, repo = _service_with_spy()
    _create_scd1(service)
    service.insert_record(USER, "cities", {"code": "A", "name": "old"}, "c")
    repo.get_all_records_calls = 0
    service.bulk_upsert(USER, "cities", [{"code": "A", "name": "B"}, {"code": "C", "name": "D"}], "bulk")
    assert repo.get_all_records_calls == 0


def test_commit_import_does_not_load_all_records() -> None:
    service, repo = _service_with_spy()
    _create_scd1(service)
    service.insert_record(USER, "cities", {"code": "A", "name": "old"}, "c")
    repo.get_all_records_calls = 0
    service.commit_import(
        ADMIN,
        "cities",
        "rows.csv",
        b"code,name\nB,new\n",
        {"code": "code", "name": "name"},
        "append",
        "import",
    )
    assert repo.get_all_records_calls == 0


def test_bulk_duplicate_pk_is_validation_error_and_table_unchanged() -> None:
    service, store = _service_with_spy()
    _create_scd1(service)
    service.insert_record(USER, "cities", {"code": "A", "name": "old"}, "c")
    before_rows = store.get_all_records("cities")
    before_snapshot = store.get_dictionary("cities").current_snapshot_id
    with pytest.raises(ValidationError):
        service.bulk_upsert(
            USER,
            "cities",
            [{"code": "B", "name": "one"}, {"code": "B", "name": "two"}],
            "dup",
        )
    assert store.get_all_records("cities") == before_rows
    assert store.get_dictionary("cities").current_snapshot_id == before_snapshot


def test_delete_missing_key_is_404_and_keeps_snapshot() -> None:
    service, store = _service_with_spy()
    _create_scd1(service)
    service.insert_record(USER, "cities", {"code": "A", "name": "old"}, "c")
    before = store.get_dictionary("cities").current_snapshot_id
    with pytest.raises(NotFoundError):
        service.delete_record(USER, "cities", {"code": "MISSING"}, "missing")
    assert store.get_dictionary("cities").current_snapshot_id == before


def test_same_values_write_does_not_require_second_commit() -> None:
    service, store = _service_with_spy()
    _create_scd1(service)
    service.insert_record(USER, "cities", {"code": "A", "name": "same"}, "c")
    before = store.get_dictionary("cities").current_snapshot_id
    service.update_record(USER, "cities", {"code": "A"}, {"code": "A", "name": "same"}, "noop")
    after = store.get_dictionary("cities").current_snapshot_id
    visible = [item for item in store.list_snapshots("cities") if item.snapshot_id > (before or 0)]
    assert after is not None
    assert len(visible) <= 1
    page = service.list_records(USER, "cities", **QUERY)
    assert page.items[0]["name"] == "same"


def test_commit_conflict_is_not_masked_by_overwrite(monkeypatch: pytest.MonkeyPatch) -> None:
    table = RecordingTable("dicts", "cities", _scd1_fields())
    table.rows = [{"code": "A", "name": "old"}]
    store = _store(monkeypatch, table)
    table._commit_error = CommitFailedException("conflict")
    with pytest.raises(ConflictError):
        store.apply_changeset(
            "cities",
            ChangeSet(updates=[{"code": "A", "name": "B"}]),
            author="u",
            comment="c",
        )
    assert table.overwrite_calls == 0
    assert table.upsert_calls == 0


def test_write_access_denied_stays_403(monkeypatch: pytest.MonkeyPatch) -> None:
    table = RecordingTable("dicts", "cities", _scd1_fields())
    table.rows = [{"code": "A", "name": "old"}]
    table._write_error = PermissionError("AccessDenied")
    store = _store(monkeypatch, table)
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    client = TestClient(
        create_app(
            dictionary_service=service,
            identity_provider=FakeTokenValidator(
                {"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}}
            ),
        )
    )
    response = client.put(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN_AUTH, "If-Match": '"1"'},
        json={"values": {"code": "A", "name": "B"}, "comment": "denied"},
    )
    assert response.status_code == 403
    assert response.headers["content-type"].startswith("application/problem+json")
    with pytest.raises(ForbiddenError):
        store.apply_changeset(
            "cities",
            ChangeSet(updates=[{"code": "A", "name": "B"}]),
            author="admin",
            comment="denied",
        )


def test_record_write_still_requires_if_match() -> None:
    store = InMemoryDictionaryStore()
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    client = TestClient(
        create_app(
            dictionary_service=service,
            identity_provider=FakeTokenValidator(
                {"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}}
            ),
        )
    )
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN_AUTH,
        json={
            "name": "cities",
            "schema": "dicts",
            "historized": False,
            "fields": [
                {"name": "code", "type": "string", "primary_key": True, "required": True},
                {"name": "name", "type": "string", "required": True},
            ],
        },
    )
    assert created.status_code == 201
    created_row = client.post(
        "/api/v1/dictionaries/cities/records",
        headers=ADMIN_AUTH,
        json={"values": {"code": "A", "name": "n"}, "comment": "insert"},
    )
    assert created_row.status_code == 201
    stale_insert = client.post(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN_AUTH, "If-Match": '"999"'},
        json={"values": {"code": "B", "name": "n"}, "comment": "insert"},
    )
    assert stale_insert.status_code == 201
    missing = client.put(
        "/api/v1/dictionaries/cities/records",
        headers=ADMIN_AUTH,
        json={"values": {"code": "A", "name": "m"}, "comment": "update"},
    )
    assert missing.status_code == 428
    stale = client.put(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN_AUTH, "If-Match": '"999"'},
        json={"values": {"code": "A", "name": "m"}, "comment": "update"},
    )
    assert stale.status_code == 412
