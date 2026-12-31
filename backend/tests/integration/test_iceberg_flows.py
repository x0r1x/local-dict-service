import os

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
        schema="dicts",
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
    added_ru = next(row for row in diff.added if row["code"] == "RU")
    closed_ru = next(item for item in diff.changed if item["before"]["code"] == "RU")
    assert added_ru["name"] == "РФ"
    assert closed_ru["before"]["name"] == "Россия"
    assert closed_ru["after"]["name"] == "Россия"
    assert closed_ru["before"]["valid_from_dttm"] == closed_ru["after"]["valid_from_dttm"]
    assert added_ru["valid_from_dttm"] != closed_ru["after"]["valid_from_dttm"]
    assert closed_ru["after"]["is_current"] in (False, "false")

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
    saved_after_update = next(item.snapshot_id for item in later if item.snapshot_id == after_update)
    before_second = service.get_dictionary(ADMIN, name).current_snapshot_id
    rolled_forward = service.rollback(ADMIN, name, saved_after_update, "rollback after_update")
    assert rolled_forward.snapshot_id != saved_after_update
    assert rolled_forward.snapshot_id != before_second
    page = service.list_records(
        ADMIN, name, search=None, filters={}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert page.total == 2
    assert next(row for row in page.items if row["code"] == "RU")["name"] == "РФ"
    assert {row["code"] for row in page.items} == {"KZ", "RU"}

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


def _prefix_keys(name: str) -> list[str]:
    import boto3
    from botocore.client import Config

    settings = Settings(
        hive_uri=os.getenv("HIVE_URI", "thrift://localhost:9083"),
        s3_endpoint=os.getenv("S3_ENDPOINT", "http://localhost:9000"),
        s3_access_key=os.getenv("S3_ACCESS_KEY", os.getenv("DICT_SERVICE_S3_ACCESS_KEY", "dict-service")),
        s3_secret_key=os.getenv("S3_SECRET_KEY", os.getenv("DICT_SERVICE_S3_SECRET_KEY", "dict-service-secret")),
        seed_demo=False,
    )
    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key,
        region_name=settings.s3_region,
        config=Config(s3={"addressing_style": "path"}),
    )
    keys: list[str] = []
    paginator = client.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=settings.s3_bucket, Prefix=f"dicts/{name}/"):
        keys.extend(item["Key"] for item in page.get("Contents", []))
    return keys


def test_snapshotless_table_is_listed_and_purged(service: DictionaryService) -> None:
    name = "it_nosnap"
    _drop(service, name)
    store = service._repository
    store._catalog.create_table(
        f"dicts.{name}",
        schema=store._schema(
            [
                FieldSchema("code", FieldType.STRING, required=True, primary_key=True),
                FieldSchema("name", FieldType.STRING, required=True),
            ]
        ),
        location=f"{store._settings.warehouse_uri.rstrip('/')}/dicts/{name}",
        properties={"dict.title": "Без снимка", "format-version": "2"},
    )
    listed = service.list_dictionaries(ADMIN)
    assert any(item.name == name and item.current_snapshot_id is None for item in listed)
    current = service.get_dictionary(ADMIN, name)
    assert current.current_snapshot_id is None
    assert current.record_count == 0
    assert _prefix_keys(name)

    from fastapi.testclient import TestClient

    from dict_service.infrastructure.keycloak import FakeTokenValidator
    from dict_service.main import create_app

    client = TestClient(
        create_app(
            dictionary_service=service,
            identity_provider=FakeTokenValidator(
                {"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}}
            ),
        )
    )
    headers = {"Authorization": "Bearer admin-token"}
    fetched = client.get(f"/api/v1/dictionaries/{name}", headers=headers)
    assert fetched.status_code == 200
    assert fetched.headers["etag"] == '"0"'
    assert client.delete(f"/api/v1/dictionaries/{name}", headers=headers).status_code == 428
    assert (
        client.delete(
            f"/api/v1/dictionaries/{name}", headers={**headers, "If-Match": '"9"'}
        ).status_code
        == 412
    )
    deleted = client.delete(
        f"/api/v1/dictionaries/{name}", headers={**headers, "If-Match": '"0"'}
    )
    assert deleted.status_code == 204
    assert client.get(f"/api/v1/dictionaries/{name}", headers=headers).status_code == 404
    listed_after = client.get("/api/v1/dictionaries", headers=headers)
    assert all(item["name"] != name for item in listed_after.json())
    assert _prefix_keys(name) == []


def test_scd2_record_count_is_current_records_not_versions(service: DictionaryService) -> None:
    name = "it_scd2_count"
    _drop(service, name)
    service.create_dictionary(
        ADMIN,
        name=name,
        title="Счётчик",
        description="",
        fields=[
            FieldSchema("sku", FieldType.STRING, required=True, primary_key=True),
            FieldSchema("title", FieldType.STRING, required=True),
        ],
        comment="create",
        schema="dicts",
        historized=True,
    )
    service.insert_record(
        ADMIN, name, {"sku": "A-1", "title": "v1"}, "insert", effective_at="2024-06-09T09:00:00"
    )
    service.update_record(
        ADMIN,
        name,
        {"sku": "A-1"},
        {"sku": "A-1", "title": "v2"},
        "update",
        effective_at="2024-06-12T09:00:00",
    )
    try:
        listed = next(item for item in service.list_dictionaries(ADMIN) if item.name == name)
        fetched = service.get_dictionary(ADMIN, name)
        history = service.record_history(ADMIN, name, {"sku": "A-1"})
        assert len(history) == 2
        assert listed.record_count == 1
        assert fetched.record_count == 1
    finally:
        _drop(service, name)
