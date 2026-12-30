import os

import boto3
import pytest
from botocore.client import Config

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


def _service() -> DictionaryService:
    settings = Settings(
        hive_uri=os.getenv("HIVE_URI", "thrift://localhost:9083"),
        s3_endpoint=os.getenv("S3_ENDPOINT", "http://localhost:9000"),
        seed_demo=False,
    )
    store = IcebergDictionaryStore(settings)
    files = TabularFileAdapter()
    return DictionaryService(store, store, NoOpQueryEngine(), files, files, "dicts")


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


def _prefix_keys(schema: str, name: str) -> list[str]:
    settings = Settings(
        hive_uri=os.getenv("HIVE_URI", "thrift://localhost:9083"),
        s3_endpoint=os.getenv("S3_ENDPOINT", "http://localhost:9000"),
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
    for page in paginator.paginate(Bucket=settings.s3_bucket, Prefix=f"{schema}/{name}/"):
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
    fetched = service.get_dictionary(ADMIN, ops_name)
    assert fetched.schema == "ops"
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
    assert _prefix_keys("ops", name)
    service.delete_dictionary(ADMIN, name)
    assert _prefix_keys("ops", name) == []
