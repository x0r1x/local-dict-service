import os

import boto3
import pytest
from botocore.client import Config
from botocore.exceptions import ClientError

from dict_service.application.services import DictionaryService
from dict_service.config import Settings
from dict_service.domain.errors import ConflictError, ForbiddenError, NotFoundError
from dict_service.domain.models import FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.iceberg import IcebergDictionaryStore
from dict_service.infrastructure.impala import NoOpQueryEngine

pytestmark = pytest.mark.integration

ADMIN = Principal("admin", AppRole.ADMIN, {"preferred_username": "admin"})
FIELDS = [
    FieldSchema("code", FieldType.STRING, required=True, primary_key=True),
    FieldSchema("name", FieldType.STRING, required=True),
]


def _service_settings() -> Settings:
    return Settings(
        hive_uri=os.getenv("HIVE_URI", "thrift://localhost:9083"),
        s3_endpoint=os.getenv("S3_ENDPOINT", "http://localhost:9000"),
        s3_access_key=os.getenv(
            "S3_ACCESS_KEY",
            os.getenv("DICT_SERVICE_S3_ACCESS_KEY", "dict-service"),
        ),
        s3_secret_key=os.getenv(
            "S3_SECRET_KEY",
            os.getenv("DICT_SERVICE_S3_SECRET_KEY", "dict-service-secret"),
        ),
        seed_demo=False,
    )


def _service() -> DictionaryService:
    settings = _service_settings()
    store = IcebergDictionaryStore(settings)
    files = TabularFileAdapter()
    return DictionaryService(store, store, NoOpQueryEngine(), files, files, "dicts")


def _s3(access_key: str, secret_key: str):
    settings = _service_settings()
    return boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name=settings.s3_region,
        config=Config(s3={"addressing_style": "path"}),
    )


def _dict_service_s3():
    settings = _service_settings()
    return _s3(settings.s3_access_key, settings.s3_secret_key)


def _root_s3():
    return _s3(
        os.getenv("MINIO_ROOT_USER", "minioadmin"),
        os.getenv("MINIO_ROOT_PASSWORD", "minioadmin"),
    )


def _database_location(service: DictionaryService, schema: str) -> str:
    props = service._repository._catalog.load_namespace_properties(schema)
    location = props.get("location") or props.get("LOCATION") or ""
    assert location
    return location.rstrip("/")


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


def _prefix_keys(location: str) -> list[str]:
    settings = _service_settings()
    without_scheme = location.split("://", 1)[-1]
    bucket, _, prefix = without_scheme.partition("/")
    client = _dict_service_s3()
    keys: list[str] = []
    paginator = client.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket or settings.s3_bucket, Prefix=prefix.strip("/") + "/"):
        keys.extend(item["Key"] for item in page.get("Contents", []))
    return keys


def test_stand_lists_default_dicts_and_ops(service: DictionaryService) -> None:
    names = service.list_schemas(ADMIN)
    assert names == sorted(names)
    assert "default" in names
    assert "dicts" in names
    assert "ops" in names
    store = service._repository
    assert store.list_allowed_schemas() == names


def test_create_dictionary_in_ops_and_default(service: DictionaryService) -> None:
    ops_name = "it_regions"
    default_name = "it_default_dict"
    _drop(service, ops_name)
    _drop(service, default_name)
    created = service.create_dictionary(
        ADMIN,
        name=ops_name,
        title="Регионы",
        description="",
        fields=FIELDS,
        comment="create",
        schema="ops",
    )
    assert created.schema == "ops"
    assert created.qualified_name == f"ops.{ops_name}"
    ops_location = _database_location(service, "ops")
    assert created.location == f"{ops_location}/{ops_name}"
    assert created.location.endswith(f"/{ops_name}")
    assert "/ops.db/" in created.location
    fetched = service.get_dictionary(ADMIN, ops_name)
    assert fetched.schema == "ops"
    assert fetched.location == created.location
    in_default = service.create_dictionary(
        ADMIN,
        name=default_name,
        title="Default",
        description="",
        fields=FIELDS,
        comment="create",
        schema="default",
    )
    assert in_default.schema == "default"
    default_location = _database_location(service, "default")
    assert default_location.endswith("/default.db")
    assert in_default.location == f"{default_location}/{default_name}"
    _drop(service, ops_name)
    _drop(service, default_name)


def test_duplicate_name_in_another_schema_conflicts(service: DictionaryService) -> None:
    name = "it_dup_schema"
    _drop(service, name)
    service.create_dictionary(
        ADMIN,
        name=name,
        title="Dup",
        description="",
        fields=FIELDS,
        comment="create",
        schema="dicts",
    )
    with pytest.raises(ConflictError):
        service.create_dictionary(
            ADMIN,
            name=name,
            title="Dup",
            description="",
            fields=FIELDS,
            comment="create",
            schema="ops",
        )
    _drop(service, name)


def test_missing_schema_is_forbidden_and_table_is_absent(service: DictionaryService) -> None:
    name = "it_missing_schema"
    _drop(service, name)
    with pytest.raises(ForbiddenError, match="недоступна"):
        service.create_dictionary(
            ADMIN,
            name=name,
            title="Нет схемы",
            description="",
            fields=FIELDS,
            comment="create",
            schema="missing_schema",
        )
    with pytest.raises(NotFoundError):
        service.get_dictionary(ADMIN, name)


def test_table_without_dict_schema_property_is_readable(service: DictionaryService) -> None:
    name = "it_legacy_schema"
    _drop(service, name)
    store = service._repository
    store._catalog.create_table(
        f"dicts.{name}",
        schema=store._schema(FIELDS),
        location=f"{store._settings.warehouse_uri.rstrip('/')}/dicts/{name}",
        properties={"dict.title": "Без свойства схемы", "format-version": "2"},
    )
    loaded = service.get_dictionary(ADMIN, name)
    assert loaded.schema == "dicts"
    assert loaded.qualified_name == f"dicts.{name}"
    assert loaded.location == f"{store._settings.warehouse_uri.rstrip('/')}/dicts/{name}"
    store._catalog.load_table(f"dicts.{name}")
    assert store._catalog.load_table(f"dicts.{name}").location() == loaded.location
    _drop(service, name)


def test_foreign_hive_table_is_hidden_from_catalog(service: DictionaryService) -> None:
    name = "it_foreign_plain"
    store = service._repository
    try:
        store._catalog.drop_table(f"dicts.{name}")
    except Exception:
        pass
    store._catalog.create_table(
        f"dicts.{name}",
        schema=store._schema(FIELDS),
        location=f"{store._settings.warehouse_uri.rstrip('/')}/dicts/{name}",
        properties={"format-version": "2"},
    )
    listed = service.list_dictionaries(ADMIN)
    assert all(item.name != name for item in listed)
    store._catalog.drop_table(f"dicts.{name}")


def test_delete_purges_schema_prefix(service: DictionaryService) -> None:
    name = "it_ops_purge"
    _drop(service, name)
    service.create_dictionary(
        ADMIN,
        name=name,
        title="Purge",
        description="",
        fields=FIELDS,
        comment="create",
        schema="ops",
    )
    created = service.get_dictionary(ADMIN, name)
    assert created.location.endswith(f"/ops.db/{name}")
    assert _prefix_keys(created.location)
    service.delete_dictionary(ADMIN, name)
    assert _prefix_keys(created.location) == []


def test_dict_service_key_cannot_write_outside_allowed_prefix(service: DictionaryService) -> None:
    client = _dict_service_s3()
    with pytest.raises(ClientError):
        client.put_object(Bucket="warehouse", Key="outside-allowed/probe", Body=b"probe")
    listed = _root_s3().list_objects_v2(Bucket="warehouse", Prefix="outside-allowed/probe")
    assert listed.get("KeyCount", 0) == 0
    probe = "dicts.db/probe-dict-service"
    client.put_object(Bucket="warehouse", Key=probe, Body=b"ok")
    body = client.get_object(Bucket="warehouse", Key=probe)["Body"].read()
    assert body == b"ok"
    client.delete_object(Bucket="warehouse", Key=probe)


def test_dict_service_key_cannot_create_or_list_buckets(service: DictionaryService) -> None:
    client = _dict_service_s3()
    with pytest.raises(ClientError):
        client.list_buckets()
    with pytest.raises(ClientError):
        client.create_bucket(Bucket="dict-service-should-not-create")
    buckets = [item["Name"] for item in _root_s3().list_buckets().get("Buckets", [])]
    assert "warehouse" in buckets
    assert "dict-service-should-not-create" not in buckets
    service.list_dictionaries(ADMIN)
