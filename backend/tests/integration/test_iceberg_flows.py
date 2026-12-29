import os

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


def _drop(service: DictionaryService, name: str) -> None:
    try:
        service.delete_dictionary(ADMIN, name)
    except NotFoundError:
        pass


def test_unique_metadata_delete_filter_schema_and_rollback(service: DictionaryService) -> None:
    name = "it_countries"
    _drop(service, name)
    created = service.create_dictionary(
        ADMIN,
        name=name,
        title="IT",
        description="",
        fields=[
            FieldSchema("code", FieldType.STRING, required=True, primary_key=True),
            FieldSchema("name", FieldType.STRING, required=True),
            FieldSchema("iso3", FieldType.STRING, required=True, unique=True),
        ],
        comment="create",
    )
    reloaded = service.get_dictionary(ADMIN, name)
    iso3 = next(field for field in reloaded.fields if field.name == "iso3")
    assert iso3.unique is True
    assert iso3.primary_key is False

    service.insert_record(ADMIN, name, {"code": "RU", "name": "Россия", "iso3": "RUS"}, "insert")
    service.insert_record(ADMIN, name, {"code": "KZ", "name": "Казахстан", "iso3": "KAZ"}, "insert")
    with pytest.raises(ValidationError):
        service.insert_record(ADMIN, name, {"code": "BY", "name": "Беларусь", "iso3": "RUS"}, "dup")

    with pytest.raises(NotFoundError):
        service.delete_record(ADMIN, name, {"code": "RU' or code != 'KZ"}, "inject")
    still_there = service.list_records(
        ADMIN, name, search=None, filters={}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert still_there.total == 2

    page = service.list_records(
        ADMIN, name, search=None, filters={}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert page.total == 2
    assert [row["code"] for row in page.items] == ["KZ", "RU"]

    snapshots = service.list_snapshots(ADMIN, name)
    before_update = snapshots[0].snapshot_id
    service.update_record(ADMIN, name, {"code": "RU"}, {"code": "RU", "name": "РФ", "iso3": "RUS"}, "update")
    after_update = service.list_snapshots(ADMIN, name)[0].snapshot_id
    diff = service.diff_snapshots(ADMIN, name, before_update, after_update)
    assert len(diff.changed) == 1
    assert diff.changed[0]["after"]["name"] == "РФ"

    current_fields = service.get_dictionary(ADMIN, name).fields
    evolved = service.update_schema(
        ADMIN,
        name,
        fields=[
            *current_fields,
            FieldSchema("region", FieldType.STRING, required=False, description="Регион"),
        ],
        title="IT",
        description="",
        comment="add region",
    )
    assert any(field.name == "region" and field.required is False for field in evolved.fields)
    assert next(field for field in evolved.fields if field.name == "iso3").unique is True

    rollback_target = before_update
    restored = service.rollback(ADMIN, name, rollback_target, "rollback")
    assert restored.author == "admin"
    assert restored.comment == "rollback"
    assert restored.operation == "rollback"
    page = service.list_records(
        ADMIN, name, search=None, filters={}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert page.total == 2
    assert next(row for row in page.items if row["code"] == "RU")["name"] == "Россия"

    later = service.list_snapshots(ADMIN, name)
    non_ancestor = next(item.snapshot_id for item in later if item.snapshot_id == after_update)
    with pytest.raises(ConflictError):
        service.rollback(ADMIN, name, non_ancestor, "bad rollback")

    service.delete_record(ADMIN, name, {"code": "KZ"}, "delete")
    with pytest.raises(NotFoundError):
        service.delete_record(ADMIN, name, {"code": "KZ"}, "missing")
    remaining = service.list_records(
        ADMIN, name, search=None, filters={"code": "RU"}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert remaining.total == 1
    assert remaining.items[0]["code"] == "RU"

    csv = "code,name,iso3\nBY,Беларусь,BLR\n".encode()
    service.commit_import(
        ADMIN, name, "x.csv", csv, {"code": "code", "name": "name", "iso3": "iso3"}, "append", "import"
    )
    imported = service.list_records(
        ADMIN, name, search=None, filters={}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert imported.total == 2
    assert {row["code"] for row in imported.items} == {"RU", "BY"}
    assert created.name == name
    service.delete_dictionary(ADMIN, name)
    with pytest.raises(NotFoundError):
        service.get_dictionary(ADMIN, name)
