from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from typing import Any

from fastapi.testclient import TestClient

from dict_service.application.services import DictionaryService
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.keycloak import FakeTokenValidator
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine
from dict_service.main import create_app

ADMIN = {"Authorization": "Bearer admin-token"}


def make_client() -> TestClient:
    store = InMemoryDictionaryStore()
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    validator = FakeTokenValidator(
        {"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}}
    )
    return TestClient(create_app(dictionary_service=service, identity_provider=validator))


def snapshot_etag(client: TestClient, name: str) -> str:
    response = client.get(f"/api/v1/dictionaries/{name}", headers=ADMIN)
    assert response.status_code == 200
    return response.headers["etag"]


def _etag_for(row: dict[str, Any], *, canon_moments: set[str]) -> str:
    payload = {}
    for key in sorted(row):
        value = row[key]
        if key in canon_moments and isinstance(value, str) and "T" in value:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=UTC)
            utc = parsed.astimezone(UTC)
            timespec = "microseconds" if utc.microsecond else "seconds"
            value = utc.replace(tzinfo=None).isoformat(timespec=timespec) + "Z"
        payload[key] = value
    digest = hashlib.sha256(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")
    ).hexdigest()
    return f'"{digest}"'


def test_scd2_record_etags_key_keeps_microseconds() -> None:
    client = make_client()
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={
            "name": "products",
            "schema": "dicts",
            "historized": True,
            "fields": [
                {"name": "sku", "type": "string", "primary_key": True, "required": True},
                {"name": "title", "type": "string", "required": True},
            ],
        },
    )
    assert created.status_code == 201, created.text
    inserted = client.post(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": snapshot_etag(client, "products")},
        json={
            "values": {"sku": "A-1", "title": "Ставка 4"},
            "comment": "insert",
            "effective_at": "2024-06-10T16:45:00.123456Z",
        },
    )
    assert inserted.status_code == 201, inserted.text
    page = client.get("/api/v1/dictionaries/products/records", headers=ADMIN).json()
    key = json.dumps(["A-1", "2024-06-10T16:45:00.123456Z"], ensure_ascii=False, separators=(",", ":"))
    assert key in page["record_etags"]
    lookup = client.get("/api/v1/dictionaries/products/records/lookup", headers=ADMIN, params={"sku": "A-1"})
    assert page["record_etags"][key] == lookup.headers["ETag"]


def test_string_field_with_t_is_not_canonicalized_as_moment() -> None:
    client = make_client()
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={
            "name": "notes",
            "schema": "dicts",
            "historized": False,
            "fields": [
                {"name": "code", "type": "string", "primary_key": True, "required": True},
                {"name": "title", "type": "string", "required": True},
            ],
        },
    )
    assert created.status_code == 201, created.text
    inserted = client.post(
        "/api/v1/dictionaries/notes/records",
        headers=ADMIN,
        json={"values": {"code": "A", "title": "2024-06-10T08:00:00"}, "comment": "insert"},
    )
    assert inserted.status_code == 201, inserted.text
    lookup = client.get("/api/v1/dictionaries/notes/records/lookup", headers=ADMIN, params={"code": "A"})
    row = lookup.json()
    assert row["title"] == "2024-06-10T08:00:00"
    assert lookup.headers["ETag"] == _etag_for(row, canon_moments=set())
    rewritten = dict(row)
    rewritten["title"] = "2024-06-10T08:00:00Z"
    assert lookup.headers["ETag"] != _etag_for(rewritten, canon_moments=set())
