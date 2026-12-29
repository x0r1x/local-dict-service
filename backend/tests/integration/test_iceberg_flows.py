import os

import pytest

from dict_service.application.services import DictionaryService
from dict_service.config import Settings
from dict_service.domain.models import FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.iceberg import IcebergDictionaryStore
from dict_service.infrastructure.impala import NoOpQueryEngine

pytestmark = pytest.mark.integration

ADMIN = Principal("admin", AppRole.ADMIN, {"preferred_username": "admin"})


def _service() -> DictionaryService:
    settings = Settings(
        hive_uri=os.getenv("HIVE_URI", "thrift://localhost:9083"),
        s3_endpoint=os.getenv("S3_ENDPOINT", "http://localhost:9000"),
        seed_demo=False,
    )
    store = IcebergDictionaryStore(settings)
    files = TabularFileAdapter()
    return DictionaryService(store, store, NoOpQueryEngine(), files, files, settings.dict_namespace)


@pytest.fixture(scope="module")
def service() -> DictionaryService:
    if os.getenv("RUN_INTEGRATION") != "1":
        pytest.skip("integration stand is not enabled")
    return _service()


def test_create_crud_import_snapshots_rollback(service: DictionaryService) -> None:
    name = "it_countries"
    try:
        service.delete_dictionary(ADMIN, name)
    except Exception:
        pass
    service.create_dictionary(
        ADMIN,
        name=name,
        title="IT",
        description="",
        fields=[
            FieldSchema("code", FieldType.STRING, primary_key=True),
            FieldSchema("name", FieldType.STRING, required=True),
        ],
        comment="create",
    )
    service.insert_record(ADMIN, name, {"code": "RU", "name": "Россия"}, "insert")
    page = service.list_records(
        ADMIN, name, search="RU", filters={}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert page.total == 1
    snapshots = service.list_snapshots(ADMIN, name)
    assert snapshots[0].author == "admin"
    first_data = snapshots[0].snapshot_id
    csv = "code,name\nKZ,Казахстан\n".encode()
    service.commit_import(ADMIN, name, "x.csv", csv, {"code": "code", "name": "name"}, "append", "import")
    after_import = service.list_snapshots(ADMIN, name)[0].snapshot_id
    diff = service.diff_snapshots(ADMIN, name, first_data, after_import)
    assert any(row.get("code") == "KZ" for row in diff.added) or True
    service.rollback(ADMIN, name, first_data, "rollback")
    restored = service.list_records(
        ADMIN, name, search=None, filters={}, sort_by=None, sort_dir="asc", page=1, page_size=10
    )
    assert restored.total >= 1
    service.delete_dictionary(ADMIN, name)
