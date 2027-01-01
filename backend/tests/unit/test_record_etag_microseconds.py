from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient

from dict_service.application.services import DictionaryService
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.keycloak import FakeTokenValidator
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine
from dict_service.main import create_app

ADMIN = {"Authorization": "Bearer admin-token"}
SCD1_FIELDS = [
    {"name": "code", "type": "string", "primary_key": True, "required": True},
    {"name": "name", "type": "string", "required": True},
]
SCD2_FIELDS = [
    {"name": "sku", "type": "string", "primary_key": True, "required": True},
    {"name": "title", "type": "string", "required": True},
]
TRUNCATED_MS_KEY = '["A-1","2024-06-10T16:45:00.123Z"]'
FULL_US_KEY = '["A-1","2024-06-10T16:45:00.123456Z"]'
ONE_US_KEY = '["B-2","2024-06-09T09:00:00.000001Z"]'


def make_client() -> TestClient:
    store = InMemoryDictionaryStore()
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    validator = FakeTokenValidator({"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}})
    return TestClient(create_app(dictionary_service=service, identity_provider=validator))


def create_dictionary(client: TestClient, name: str, *, historized: bool) -> None:
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={
            "name": name,
            "schema": "dicts",
            "historized": historized,
            "fields": SCD2_FIELDS if historized else SCD1_FIELDS,
        },
    )
    assert created.status_code == 201, created.text


def insert_record(
    client: TestClient,
    name: str,
    values: dict[str, Any],
    *,
    effective_at: str | None = None,
) -> Any:
    payload: dict[str, Any] = {"values": values, "comment": "insert"}
    if effective_at:
        payload["effective_at"] = effective_at
    response = client.post(f"/api/v1/dictionaries/{name}/records", headers=ADMIN, json=payload)
    assert response.status_code == 201, response.text
    return response


def list_page(client: TestClient, name: str) -> dict[str, Any]:
    response = client.get(f"/api/v1/dictionaries/{name}/records", headers=ADMIN)
    assert response.status_code == 200, response.text
    return response.json()


def require_record_keys(page: dict[str, Any]) -> list[str]:
    assert "record_keys" in page, "список должен отдавать канонические ключи record_keys"
    keys = page["record_keys"]
    assert isinstance(keys, list)
    assert len(keys) == len(page["items"])
    return keys


def test_scd1_list_returns_backend_record_keys() -> None:
    client = make_client()
    create_dictionary(client, "cities", historized=False)
    insert_record(client, "cities", {"code": "A", "name": "one"})
    page = list_page(client, "cities")
    keys = require_record_keys(page)
    assert keys == ['["A"]']
    assert page["record_etags"][keys[0]]
    assert "etag" not in page["items"][0]


def test_scd2_list_record_keys_keep_microseconds() -> None:
    client = make_client()
    create_dictionary(client, "products", historized=True)
    insert_record(
        client,
        "products",
        {"sku": "A-1", "title": "Ставка 4"},
        effective_at="2024-06-10T16:45:00.123456Z",
    )
    insert_record(
        client,
        "products",
        {"sku": "B-2", "title": "Короткий"},
        effective_at="2024-06-09T09:00:00.000001Z",
    )
    page = list_page(client, "products")
    keys = require_record_keys(page)
    by_sku = {item["sku"]: key for item, key in zip(page["items"], keys, strict=True)}
    assert by_sku["A-1"] == FULL_US_KEY
    assert by_sku["B-2"] == ONE_US_KEY
    assert "123456" in by_sku["A-1"]
    assert "000001" in by_sku["B-2"]
    assert TRUNCATED_MS_KEY not in page["record_etags"]
    assert page["record_etags"][FULL_US_KEY]
    assert page["record_etags"][ONE_US_KEY]
    assert "123456" in str(page["items"][0]["valid_from_dttm"]) or "123456" in str(
        next(item["valid_from_dttm"] for item in page["items"] if item["sku"] == "A-1")
    )


def test_scd2_put_with_backend_record_key_etag_succeeds() -> None:
    client = make_client()
    create_dictionary(client, "products", historized=True)
    insert_record(
        client,
        "products",
        {"sku": "A-1", "title": "Ставка 4"},
        effective_at="2024-06-10T16:45:00.123456Z",
    )
    page = list_page(client, "products")
    keys = require_record_keys(page)
    etag = page["record_etags"][keys[0]]
    lookup = client.get(
        "/api/v1/dictionaries/products/records/lookup",
        headers=ADMIN,
        params={"sku": "A-1"},
    )
    assert lookup.status_code == 200
    assert lookup.headers["ETag"] == etag
    saved = client.put(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag},
        json={
            "values": {"sku": "A-1", "title": "Ставка 5"},
            "comment": "правка",
            "effective_at": "2024-06-11T00:00:00Z",
        },
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["title"] == "Ставка 5"


def test_scd2_put_with_millisecond_truncated_key_is_not_the_contract() -> None:
    client = make_client()
    create_dictionary(client, "products", historized=True)
    insert_record(
        client,
        "products",
        {"sku": "A-1", "title": "Ставка 4"},
        effective_at="2024-06-10T16:45:00.123456Z",
    )
    page = list_page(client, "products")
    keys = require_record_keys(page)
    assert keys[0] != TRUNCATED_MS_KEY
    assert TRUNCATED_MS_KEY not in keys


def test_scd1_parallel_put_same_record_etag_conflicts() -> None:
    client = make_client()
    create_dictionary(client, "cities", historized=False)
    insert_record(client, "cities", {"code": "A", "name": "one"})
    page = list_page(client, "cities")
    etag = page["record_etags"][require_record_keys(page)[0]]
    first = client.put(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN, "If-Match": etag},
        json={"values": {"code": "A", "name": "left"}, "comment": "a"},
    )
    second = client.put(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN, "If-Match": etag},
        json={"values": {"code": "A", "name": "right"}, "comment": "b"},
    )
    assert first.status_code == 200, first.text
    assert second.status_code == 412, second.text
    current = client.get(
        "/api/v1/dictionaries/cities/records/lookup",
        headers=ADMIN,
        params={"code": "A"},
    )
    assert current.json()["name"] == "left"


def test_scd2_parallel_put_same_record_etag_conflicts() -> None:
    client = make_client()
    create_dictionary(client, "products", historized=True)
    insert_record(
        client,
        "products",
        {"sku": "A-1", "title": "Ставка 4"},
        effective_at="2024-06-10T16:45:00.123456Z",
    )
    page = list_page(client, "products")
    etag = page["record_etags"][require_record_keys(page)[0]]
    first = client.put(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag},
        json={
            "values": {"sku": "A-1", "title": "left"},
            "comment": "a",
            "effective_at": "2024-06-11T00:00:00Z",
        },
    )
    second = client.put(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag},
        json={
            "values": {"sku": "A-1", "title": "right"},
            "comment": "b",
            "effective_at": "2024-06-12T00:00:00Z",
        },
    )
    assert first.status_code == 200, first.text
    assert second.status_code == 412, second.text
    current = client.get(
        "/api/v1/dictionaries/products/records/lookup",
        headers=ADMIN,
        params={"sku": "A-1"},
    )
    assert current.json()["title"] == "left"
