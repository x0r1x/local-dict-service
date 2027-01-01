from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
from fastapi.testclient import TestClient

from dict_service.application.services import DictionaryService
from dict_service.config import Settings
from dict_service.domain.models import FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.iceberg import IcebergDictionaryStore
from dict_service.infrastructure.impala import NoOpQueryEngine
from dict_service.infrastructure.keycloak import FakeTokenValidator
from dict_service.main import create_app

pytestmark = pytest.mark.integration

ADMIN = Principal("admin", AppRole.ADMIN, {"preferred_username": "admin"})
AUTH = {"Authorization": "Bearer admin-token"}
FULL_US_KEY = '["A-1","2024-06-10T16:45:00.123456Z"]'
TRUNCATED_MS_KEY = '["A-1","2024-06-10T16:45:00.123Z"]'


def _settings() -> Settings:
    return Settings(
        hive_uri=os.getenv("HIVE_URI", "thrift://localhost:9083"),
        s3_endpoint=os.getenv("S3_ENDPOINT", "http://localhost:9000"),
        s3_access_key=os.getenv("S3_ACCESS_KEY", os.getenv("DICT_SERVICE_S3_ACCESS_KEY", "dict-service")),
        s3_secret_key=os.getenv("S3_SECRET_KEY", os.getenv("DICT_SERVICE_S3_SECRET_KEY", "dict-service-secret")),
        seed_demo=False,
    )


def _service() -> DictionaryService:
    store = IcebergDictionaryStore(_settings())
    files = TabularFileAdapter()
    return DictionaryService(store, store, NoOpQueryEngine(), files, files)


def _client(service: DictionaryService) -> TestClient:
    validator = FakeTokenValidator({"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}})
    return TestClient(create_app(dictionary_service=service, identity_provider=validator))


@pytest.fixture(scope="module")
def stand() -> None:
    if os.getenv("RUN_INTEGRATION") != "1":
        pytest.skip("integration stand is not enabled")


def _drop(service: DictionaryService, name: str) -> None:
    try:
        service.delete_dictionary(ADMIN, name)
    except Exception:
        pass


def _create(service: DictionaryService, name: str, *, historized: bool) -> None:
    _drop(service, name)
    service.create_dictionary(
        ADMIN,
        name=name,
        title="PR3 microseconds",
        description="",
        fields=(
            [
                FieldSchema("sku", FieldType.STRING, required=True, primary_key=True),
                FieldSchema("title", FieldType.STRING, required=True),
            ]
            if historized
            else [
                FieldSchema("code", FieldType.STRING, required=True, primary_key=True),
                FieldSchema("name", FieldType.STRING, required=True),
            ]
        ),
        comment="create",
        schema="dicts",
        historized=historized,
    )


def _page(client: TestClient, name: str) -> dict[str, Any]:
    response = client.get(f"/api/v1/dictionaries/{name}/records", headers=AUTH)
    assert response.status_code == 200, response.text
    return response.json()


def _record_keys(page: dict[str, Any]) -> list[str]:
    assert "record_keys" in page, "список должен отдавать канонические ключи record_keys"
    keys = page["record_keys"]
    assert isinstance(keys, list)
    assert len(keys) == len(page["items"])
    return keys


def test_iceberg_scd1_list_returns_backend_record_keys(stand: None) -> None:
    service = _service()
    name = "pr3_us_scd1"
    _create(service, name, historized=False)
    client = _client(service)
    created = client.post(
        f"/api/v1/dictionaries/{name}/records",
        headers=AUTH,
        json={"values": {"code": "A", "name": "one"}},
    )
    assert created.status_code == 201, created.text
    page = _page(client, name)
    keys = _record_keys(page)
    assert keys == ['["A"]']
    etag = page["record_etags"][keys[0]]
    saved = client.put(
        f"/api/v1/dictionaries/{name}/records",
        headers={**AUTH, "If-Match": etag},
        json={"values": {"code": "A", "name": "two"}, "comment": "правка"},
    )
    assert saved.status_code == 200, saved.text
    _drop(service, name)


def test_iceberg_scd2_put_uses_backend_key_with_microseconds(stand: None) -> None:
    service = _service()
    name = "pr3_us_scd2"
    _create(service, name, historized=True)
    client = _client(service)
    created = client.post(
        f"/api/v1/dictionaries/{name}/records",
        headers=AUTH,
        json={
            "values": {"sku": "A-1", "title": "Ставка 4"},
            "comment": "insert",
            "effective_at": "2024-06-10T16:45:00.123456Z",
        },
    )
    assert created.status_code == 201, created.text
    page = _page(client, name)
    keys = _record_keys(page)
    assert keys[0] == FULL_US_KEY
    assert "123456" in keys[0]
    assert TRUNCATED_MS_KEY not in page["record_etags"]
    item = page["items"][0]
    assert "123456" in str(item["valid_from_dttm"])
    etag = page["record_etags"][keys[0]]
    lookup = client.get(
        f"/api/v1/dictionaries/{name}/records/lookup",
        headers=AUTH,
        params={"sku": "A-1"},
    )
    assert lookup.headers["ETag"] == etag
    saved = client.put(
        f"/api/v1/dictionaries/{name}/records",
        headers={**AUTH, "If-Match": etag},
        json={
            "values": {"sku": "A-1", "title": "Ставка 5"},
            "comment": "правка",
            "effective_at": "2024-06-11T00:00:00Z",
        },
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["title"] == "Ставка 5"
    _drop(service, name)


def test_iceberg_scd2_parallel_put_same_microsecond_record_conflicts(stand: None) -> None:
    writer = _service()
    name = "pr3_us_scd2_conflict"
    _create(writer, name, historized=True)
    client_a = _client(_service())
    client_b = _client(_service())
    created = client_a.post(
        f"/api/v1/dictionaries/{name}/records",
        headers=AUTH,
        json={
            "values": {"sku": "A-1", "title": "Ставка 4"},
            "comment": "insert",
            "effective_at": "2024-06-10T16:45:00.123456Z",
        },
    )
    assert created.status_code == 201, created.text
    page = _page(client_a, name)
    etag = page["record_etags"][_record_keys(page)[0]]

    def put(client: TestClient, title: str, stamp: str) -> int:
        return client.put(
            f"/api/v1/dictionaries/{name}/records",
            headers={**AUTH, "If-Match": etag},
            json={
                "values": {"sku": "A-1", "title": title},
                "comment": title,
                "effective_at": stamp,
            },
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(put, client_a, "left", "2024-06-11T00:00:00Z")
        second = pool.submit(put, client_b, "right", "2024-06-12T00:00:00Z")
        statuses = sorted([first.result(), second.result()])
    assert statuses == [200, 412]
    current = client_a.get(
        f"/api/v1/dictionaries/{name}/records/lookup",
        headers=AUTH,
        params={"sku": "A-1"},
    ).json()
    assert current["title"] in {"left", "right"}
    _drop(writer, name)
