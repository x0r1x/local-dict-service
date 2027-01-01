from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor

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
SCD1_FIELDS = [
    FieldSchema("code", FieldType.STRING, required=True, primary_key=True),
    FieldSchema("name", FieldType.STRING, required=True),
]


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
    validator = FakeTokenValidator(
        {"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}}
    )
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


def _create(service: DictionaryService, name: str, *, historized: bool = False) -> None:
    _drop(service, name)
    service.create_dictionary(
        ADMIN,
        name=name,
        title="PR3",
        description="",
        fields=SCD1_FIELDS
        if not historized
        else [
            FieldSchema("sku", FieldType.STRING, required=True, primary_key=True),
            FieldSchema("title", FieldType.STRING, required=True),
        ],
        comment="create",
        schema="dicts",
        historized=historized,
    )


def test_retry_limit_mutates_plain_dict_only_in_memory(stand: None) -> None:
    service = _service()
    name = "pr3_retry_type"
    _create(service, name)
    store = service._repository
    table = store._load(name)
    assert type(table.metadata.properties) is dict
    table.metadata.properties["commit.retry.num-retries"] = "0"
    reloaded = store._load(name)
    assert reloaded.metadata.properties.get("commit.retry.num-retries") != "0"
    _drop(service, name)


def test_service_insert_does_not_persist_retry_property(stand: None) -> None:
    service = _service()
    name = "pr3_retry_persist"
    _create(service, name)
    service.insert_record(ADMIN, name, {"code": "R1", "name": "r"}, "insert")
    reloaded = service._repository._load(name)
    assert reloaded.metadata.properties.get("commit.retry.num-retries") != "0"
    _drop(service, name)


def test_two_replicas_update_distinct_records_both_succeed(stand: None) -> None:
    writer = _service()
    name = "pr3_two_updates"
    _create(writer, name)
    client_a = _client(_service())
    client_b = _client(_service())
    assert client_a.post(
        f"/api/v1/dictionaries/{name}/records",
        headers=AUTH,
        json={"values": {"code": "A", "name": "one"}},
    ).status_code == 201
    assert client_a.post(
        f"/api/v1/dictionaries/{name}/records",
        headers=AUTH,
        json={"values": {"code": "B", "name": "two"}},
    ).status_code == 201
    etag_a = client_a.get(f"/api/v1/dictionaries/{name}/records/lookup", headers=AUTH, params={"code": "A"}).headers["ETag"]
    etag_b = client_b.get(f"/api/v1/dictionaries/{name}/records/lookup", headers=AUTH, params={"code": "B"}).headers["ETag"]

    def put(client: TestClient, code: str, title: str, etag: str) -> int:
        return client.put(
            f"/api/v1/dictionaries/{name}/records",
            headers={**AUTH, "If-Match": etag},
            json={"values": {"code": code, "name": title}},
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(put, client_a, "A", "alpha", etag_a)
        second = pool.submit(put, client_b, "B", "beta", etag_b)
        statuses = sorted([first.result(), second.result()])
    assert statuses == [200, 200]
    page = client_b.get(f"/api/v1/dictionaries/{name}/records", headers=AUTH).json()
    names = {item["code"]: item["name"] for item in page["items"]}
    assert names["A"] == "alpha"
    assert names["B"] == "beta"
    _drop(writer, name)


def test_two_replicas_update_same_record_one_conflict(stand: None) -> None:
    writer = _service()
    name = "pr3_same_update"
    _create(writer, name)
    client_a = _client(_service())
    client_b = _client(_service())
    assert client_a.post(
        f"/api/v1/dictionaries/{name}/records",
        headers=AUTH,
        json={"values": {"code": "A", "name": "one"}},
    ).status_code == 201
    etag = client_a.get(f"/api/v1/dictionaries/{name}/records/lookup", headers=AUTH, params={"code": "A"}).headers["ETag"]

    def put(client: TestClient, title: str) -> tuple[int, str]:
        response = client.put(
            f"/api/v1/dictionaries/{name}/records",
            headers={**AUTH, "If-Match": etag},
            json={"values": {"code": "A", "name": title}},
        )
        return response.status_code, response.json().get("name", "") if response.status_code == 200 else ""

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(put, client_a, "left")
        second = pool.submit(put, client_b, "right")
        results = [first.result(), second.result()]
    statuses = sorted(status for status, _name in results)
    assert statuses == [200, 412]
    current = client_a.get(f"/api/v1/dictionaries/{name}/records/lookup", headers=AUTH, params={"code": "A"}).json()
    assert current["name"] in {"left", "right"}
    _drop(writer, name)


def test_two_replicas_insert_distinct_keys_both_201(stand: None) -> None:
    writer = _service()
    name = "pr3_two_inserts"
    _create(writer, name)
    client_a = _client(_service())
    client_b = _client(_service())

    def post(client: TestClient, code: str) -> int:
        return client.post(
            f"/api/v1/dictionaries/{name}/records",
            headers=AUTH,
            json={"values": {"code": code, "name": code}},
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(post, client_a, "A")
        second = pool.submit(post, client_b, "B")
        statuses = sorted([first.result(), second.result()])
    assert statuses == [201, 201]
    page = client_a.get(f"/api/v1/dictionaries/{name}/records", headers=AUTH).json()
    assert {item["code"] for item in page["items"]} == {"A", "B"}
    _drop(writer, name)


def test_two_replicas_insert_same_key_one_duplicate(stand: None) -> None:
    writer = _service()
    name = "pr3_dup_insert"
    _create(writer, name)
    client_a = _client(_service())
    client_b = _client(_service())

    def post(client: TestClient) -> tuple[int, str | None]:
        response = client.post(
            f"/api/v1/dictionaries/{name}/records",
            headers=AUTH,
            json={"values": {"code": "A", "name": "one"}},
        )
        code = response.json().get("code") if response.status_code != 201 else None
        return response.status_code, code

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(post, client_a)
        second = pool.submit(post, client_b)
        results = [first.result(), second.result()]
    statuses = sorted(status for status, _code in results)
    assert statuses == [201, 409]
    loser = next(code for status, code in results if status == 409)
    assert loser == "duplicate_key"
    page = client_a.get(f"/api/v1/dictionaries/{name}/records", headers=AUTH).json()
    assert [item["code"] for item in page["items"]].count("A") == 1
    _drop(writer, name)


def test_write_on_replica_a_is_visible_on_replica_b(stand: None) -> None:
    writer = _service()
    name = "pr3_visible"
    _create(writer, name)
    client_a = _client(_service())
    client_b = _client(_service())
    created = client_a.post(
        f"/api/v1/dictionaries/{name}/records",
        headers=AUTH,
        json={"values": {"code": "A", "name": "from-a"}},
    )
    assert created.status_code == 201
    lookup = client_b.get(f"/api/v1/dictionaries/{name}/records/lookup", headers=AUTH, params={"code": "A"})
    assert lookup.status_code == 200
    assert lookup.json()["name"] == "from-a"
    _drop(writer, name)


def test_scd2_parallel_updates_keep_one_open_version(stand: None) -> None:
    writer = _service()
    name = "pr3_scd2_parallel"
    _create(writer, name, historized=True)
    client_a = _client(_service())
    client_b = _client(_service())
    assert client_a.post(
        f"/api/v1/dictionaries/{name}/records",
        headers=AUTH,
        json={"values": {"sku": "A-1", "title": "one"}, "effective_at": "2024-06-09T09:00:00Z"},
    ).status_code == 201
    assert client_a.post(
        f"/api/v1/dictionaries/{name}/records",
        headers=AUTH,
        json={"values": {"sku": "B-1", "title": "two"}, "effective_at": "2024-06-09T09:00:00Z"},
    ).status_code == 201
    etag_a = client_a.get(f"/api/v1/dictionaries/{name}/records/lookup", headers=AUTH, params={"sku": "A-1"}).headers["ETag"]
    etag_b = client_b.get(f"/api/v1/dictionaries/{name}/records/lookup", headers=AUTH, params={"sku": "B-1"}).headers["ETag"]

    def put(client: TestClient, sku: str, title: str, etag: str) -> int:
        return client.put(
            f"/api/v1/dictionaries/{name}/records",
            headers={**AUTH, "If-Match": etag},
            json={"values": {"sku": sku, "title": title}, "effective_at": "2024-06-10T09:00:00Z"},
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(put, client_a, "A-1", "alpha", etag_a)
        second = pool.submit(put, client_b, "B-1", "beta", etag_b)
        statuses = sorted([first.result(), second.result()])
    assert statuses == [200, 200]
    history_a = client_a.get(f"/api/v1/dictionaries/{name}/records/history", headers=AUTH, params={"sku": "A-1"}).json()
    history_b = client_b.get(f"/api/v1/dictionaries/{name}/records/history", headers=AUTH, params={"sku": "B-1"}).json()
    assert sum(1 for row in history_a if row.get("is_current")) == 1
    assert sum(1 for row in history_b if row.get("is_current")) == 1
    _drop(writer, name)
