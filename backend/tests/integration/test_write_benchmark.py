import os
import statistics
import time
from datetime import UTC, datetime

import pytest

from dict_service.application.services import DictionaryService
from dict_service.config import Settings
from dict_service.domain.errors import NotFoundError, ValidationError
from dict_service.domain.models import FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.iceberg import IcebergDictionaryStore
from dict_service.infrastructure.impala import NoOpQueryEngine

pytestmark = pytest.mark.integration

ADMIN = Principal("admin", AppRole.ADMIN, {"preferred_username": "admin"})
QUERY = dict(search=None, filters={}, sort_by=None, sort_dir="asc", page=1, page_size=25)
MILLION = 1_000_000
BATCH = 100_000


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


def _create_scd1(service: DictionaryService, name: str) -> None:
    _drop(service, name)
    service.create_dictionary(
        ADMIN,
        name=name,
        title="PR2",
        description="",
        fields=[
            FieldSchema("code", FieldType.STRING, required=True, primary_key=True),
            FieldSchema("name", FieldType.STRING, required=True),
        ],
        comment="create",
        schema="dicts",
        historized=False,
    )


def _create_scd2(service: DictionaryService, name: str) -> None:
    _drop(service, name)
    service.create_dictionary(
        ADMIN,
        name=name,
        title="PR2",
        description="",
        fields=[
            FieldSchema("code", FieldType.STRING, required=True, primary_key=True),
            FieldSchema("name", FieldType.STRING, required=True),
        ],
        comment="create",
        schema="dicts",
        historized=True,
    )


def _catalog_snapshots(service: DictionaryService, name: str):
    return list(service._repository._load(name).snapshots())


def _summary(snapshot) -> dict[str, str]:
    raw = snapshot.summary
    if hasattr(raw, "additional_properties"):
        extra = dict(raw.additional_properties)
    elif hasattr(raw, "_additional_properties"):
        extra = dict(raw._additional_properties)
    elif isinstance(raw, dict):
        extra = dict(raw)
    else:
        extra = dict(getattr(raw, "__dict__", {}))
    merged = {str(key): str(value) for key, value in extra.items() if value is not None}
    return merged


def _file_paths(service: DictionaryService, name: str) -> set[str]:
    table = service._repository._load(name)
    files = table.inspect.files()
    rows = files.to_pylist() if hasattr(files, "to_pylist") else list(files)
    paths = set()
    for row in rows:
        path = row.get("file_path") or row.get("file_path".upper())
        if path:
            paths.add(str(path))
    return paths


def test_scd1_single_row_update_does_not_rewrite_every_data_file(service: DictionaryService) -> None:
    name = "it_pr2_files"
    _create_scd1(service, name)
    try:
        store = service._repository
        store.append_records(
            name,
            [{"code": f"A{index}", "name": "one"} for index in range(50)],
            author="admin",
            comment="batch-1",
        )
        store.append_records(
            name,
            [{"code": f"B{index}", "name": "two"} for index in range(50)],
            author="admin",
            comment="batch-2",
        )
        before_files = _file_paths(service, name)
        assert len(before_files) > 1
        service.update_record(ADMIN, name, {"code": "A0"}, {"code": "A0", "name": "changed"}, "update")
        after_files = _file_paths(service, name)
        rewritten = before_files - after_files
        assert len(rewritten) < len(before_files)
        page = service.list_records(ADMIN, name, **QUERY)
        assert next(row for row in page.items if row["code"] == "A0")["name"] == "changed"
        assert page.total == 100
    finally:
        _drop(service, name)


def test_scd2_update_closes_and_opens_in_one_commit(service: DictionaryService) -> None:
    name = "it_pr2_scd2"
    _create_scd2(service, name)
    try:
        service.insert_record(ADMIN, name, {"code": "A", "name": "old"}, "insert", effective_at="2026-01-01T00:00:00Z")
        before_ids = {snapshot.snapshot_id for snapshot in _catalog_snapshots(service, name)}
        before = service.get_dictionary(ADMIN, name).current_snapshot_id
        service.update_record(
            ADMIN, name, {"code": "A"}, {"code": "A", "name": "new"}, "update", effective_at="2026-02-01T00:00:00Z"
        )
        current = service.get_dictionary(ADMIN, name)
        after_ids = {snapshot.snapshot_id for snapshot in _catalog_snapshots(service, name)}
        new_ids = after_ids - before_ids
        visible = service.list_snapshots(ADMIN, name)
        assert current.current_snapshot_id != before
        assert current.current_snapshot_id == visible[0].snapshot_id
        assert new_ids
        history = service.record_history(ADMIN, name, {"code": "A"})
        opened = [row for row in history if row.get("is_current") in (True, "true")]
        assert len(opened) == 1
        assert opened[0]["name"] == "new"
        assert visible[0].summary.get("dict.visible") == "true"
        for snapshot in _catalog_snapshots(service, name):
            summary = _summary(snapshot)
            assert not (summary.get("dict.service") == "true" and summary.get("dict.visible") == "true")
        assert all(item.summary.get("dict.service") != "true" for item in visible)
    finally:
        _drop(service, name)


def test_mixed_bulk_hides_service_snapshots_and_keeps_one_visible(service: DictionaryService) -> None:
    name = "it_pr2_mixed"
    _create_scd1(service, name)
    try:
        service.insert_record(ADMIN, name, {"code": "A", "name": "old"}, "insert")
        before_visible = {item.snapshot_id for item in service.list_snapshots(ADMIN, name)}
        before_catalog = {snapshot.snapshot_id for snapshot in _catalog_snapshots(service, name)}
        service.bulk_upsert(
            ADMIN,
            name,
            [{"code": "A", "name": "B"}, {"code": "C", "name": "D"}],
            "mixed",
        )
        visible = [item for item in service.list_snapshots(ADMIN, name) if item.snapshot_id not in before_visible]
        catalog_new = [snapshot for snapshot in _catalog_snapshots(service, name) if snapshot.snapshot_id not in before_catalog]
        service_ids = [snapshot.snapshot_id for snapshot in catalog_new if _summary(snapshot).get("dict.service") == "true"]
        current = service.get_dictionary(ADMIN, name)
        assert len(visible) == 1
        assert visible[0].summary.get("dict.visible") == "true"
        assert visible[0].snapshot_id == current.current_snapshot_id
        assert service_ids
        page = service.list_records(ADMIN, name, **QUERY)
        names = {row["code"]: row["name"] for row in page.items}
        assert names == {"A": "B", "C": "D"}
        for snapshot in catalog_new:
            summary = _summary(snapshot)
            assert not (summary.get("dict.service") == "true" and summary.get("dict.visible") == "true")
    finally:
        _drop(service, name)


def test_bulk_duplicate_pk_does_not_change_iceberg_table(service: DictionaryService) -> None:
    name = "it_pr2_dup"
    _create_scd1(service, name)
    try:
        service.insert_record(ADMIN, name, {"code": "A", "name": "old"}, "insert")
        before_rows = service._repository.get_all_records(name)
        before = service.get_dictionary(ADMIN, name).current_snapshot_id
        with pytest.raises(ValidationError):
            service.bulk_upsert(
                ADMIN,
                name,
                [{"code": "B", "name": "one"}, {"code": "B", "name": "two"}],
                "dup",
            )
        assert service._repository.get_all_records(name) == before_rows
        assert service.get_dictionary(ADMIN, name).current_snapshot_id == before
    finally:
        _drop(service, name)


def _median(samples: list[float]) -> float:
    return float(statistics.median(samples))


def test_write_benchmark_million_rows_does_not_read_full_table(service: DictionaryService) -> None:
    name = "it_pr2_bench"
    _create_scd1(service, name)
    store = service._repository
    original_get_all = store.get_all_records
    original_rows = store._rows
    full_reads = {"get_all": 0, "unfiltered_rows": 0}

    def wrapped_get_all(table_name: str, *, snapshot_id=None, as_of=None):
        full_reads["get_all"] += 1
        return original_get_all(table_name, snapshot_id=snapshot_id, as_of=as_of)

    def wrapped_rows(table_name: str, snapshot_id=None, as_of=None, row_filter=None, stringify=True):
        if row_filter is None and snapshot_id is None and as_of is None:
            full_reads["unfiltered_rows"] += 1
        return original_rows(table_name, snapshot_id=snapshot_id, as_of=as_of, row_filter=row_filter, stringify=stringify)

    try:
        for batch in range(MILLION // BATCH):
            start = batch * BATCH
            store.append_records(
                name,
                [{"code": f"R{index}", "name": "n"} for index in range(start, start + BATCH)],
                author="admin",
                comment=f"bench-{batch}",
            )
        store.get_all_records = wrapped_get_all  # type: ignore[method-assign]
        store._rows = wrapped_rows  # type: ignore[method-assign]
        single_samples: list[float] = []
        for index in range(5):
            full_reads["get_all"] = 0
            full_reads["unfiltered_rows"] = 0
            started = time.perf_counter()
            service.update_record(
                ADMIN,
                name,
                {"code": "R0"},
                {"code": "R0", "name": f"s{index}"},
                "bench-one",
            )
            single_samples.append(time.perf_counter() - started)
            assert full_reads["get_all"] == 0
            assert full_reads["unfiltered_rows"] == 0
        batch_samples: list[float] = []
        for index in range(3):
            full_reads["get_all"] = 0
            full_reads["unfiltered_rows"] = 0
            started = time.perf_counter()
            service.bulk_upsert(
                ADMIN,
                name,
                [{"code": f"R{offset}", "name": f"b{index}"} for offset in range(10)],
                "bench-batch",
            )
            batch_samples.append(time.perf_counter() - started)
            assert full_reads["get_all"] == 0
            assert full_reads["unfiltered_rows"] == 0
        print(
            {
                "rows": MILLION,
                "single_update_median_s": _median(single_samples),
                "batch_update_median_s": _median(batch_samples),
                "measured_at": datetime.now(UTC).isoformat(),
            }
        )
        current = store.get_record(name, {"code": "R0"})
        assert current["code"] == "R0"
    finally:
        store.get_all_records = original_get_all  # type: ignore[method-assign]
        store._rows = original_rows  # type: ignore[method-assign]
        _drop(service, name)
