from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from typing import Any

from fastapi.testclient import TestClient

from dict_service.application.services import DictionaryService
from dict_service.domain.errors import ConflictError
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.keycloak import FakeTokenValidator
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine
from dict_service.main import create_app

ADMIN = {"Authorization": "Bearer admin-token"}
STALE_DETAIL = "Данные устарели: справочник уже изменён. Обновите страницу и повторите действие."
SCD1_FIELDS = [
    {"name": "code", "type": "string", "primary_key": True, "required": True},
    {"name": "name", "type": "string", "required": True},
]
SCD2_FIELDS = [
    {"name": "sku", "type": "string", "primary_key": True, "required": True},
    {"name": "title", "type": "string", "required": True},
]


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


def create_dictionary(
    client: TestClient,
    name: str,
    *,
    historized: bool = False,
    fields: list[dict[str, Any]] | None = None,
) -> None:
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={
            "name": name,
            "schema": "dicts",
            "historized": historized,
            "fields": fields or (SCD2_FIELDS if historized else SCD1_FIELDS),
        },
    )
    assert created.status_code == 201, created.text


def insert_record(client: TestClient, name: str, values: dict[str, Any], *, effective_at: str | None = None) -> Any:
    payload: dict[str, Any] = {"values": values, "comment": "insert"}
    if effective_at:
        payload["effective_at"] = effective_at
    return client.post(
        f"/api/v1/dictionaries/{name}/records",
        headers={**ADMIN, "If-Match": snapshot_etag(client, name)},
        json=payload,
    )


def _canon_moment(value: str) -> str:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    utc = parsed.astimezone(UTC)
    timespec = "microseconds" if utc.microsecond else "seconds"
    return utc.replace(tzinfo=None).isoformat(timespec=timespec) + "Z"


def _canon_value(value: Any) -> Any:
    if isinstance(value, str) and "T" in value:
        try:
            return _canon_moment(value)
        except ValueError:
            return value
    return value


def canonical_record_json(row: dict[str, Any]) -> str:
    payload = {key: _canon_value(row[key]) for key in sorted(row)}
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def expected_record_etag(row: dict[str, Any]) -> str:
    digest = hashlib.sha256(canonical_record_json(row).encode("utf-8")).hexdigest()
    return f'"{digest}"'


def record_etags_key(pk_values: list[Any]) -> str:
    return json.dumps(pk_values, ensure_ascii=False, separators=(",", ":"))


def schema_payload() -> dict[str, Any]:
    return {
        "fields": [
            {"name": "code", "type": "string", "primary_key": True, "required": True},
            {"name": "name", "type": "string", "required": True},
            {"name": "note", "type": "string", "required": False},
        ],
        "comment": "schema",
    }


def test_record_put_without_if_match_is_428() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    inserted = insert_record(client, "cities", {"code": "A", "name": "one"})
    assert inserted.status_code == 201, inserted.text
    response = client.put(
        "/api/v1/dictionaries/cities/records",
        headers=ADMIN,
        json={"values": {"code": "A", "name": "B"}},
    )
    assert response.status_code == 428
    assert response.headers["content-type"].startswith("application/problem+json")


def test_lookup_returns_record_etag_header() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    current_snapshot = snapshot_etag(client, "cities")
    response = client.get(
        "/api/v1/dictionaries/cities/records/lookup",
        headers=ADMIN,
        params={"code": "A"},
    )
    assert response.status_code == 200
    etag = response.headers["ETag"]
    assert etag.startswith('"')
    assert not etag.startswith("W/")
    assert etag == expected_record_etag(response.json())
    listed = client.get("/api/v1/dictionaries/cities", headers=ADMIN)
    assert listed.headers["ETag"] == current_snapshot
    assert listed.headers["ETag"] != etag


def test_list_keeps_flat_items_and_adds_record_etags() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    page = client.get("/api/v1/dictionaries/cities/records", headers=ADMIN)
    assert page.status_code == 200
    body = page.json()
    assert "etag" not in body["items"][0]
    key = record_etags_key(["A"])
    assert body["record_etags"][key]
    lookup = client.get("/api/v1/dictionaries/cities/records/lookup", headers=ADMIN, params={"code": "A"})
    assert body["record_etags"][key] == lookup.headers["ETag"]
    assert page.headers["ETag"] == snapshot_etag(client, "cities")


def test_star_if_match_is_412() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    response = client.put(
        "/api/v1/dictionaries/cities/records",
        json={"values": {"code": "A", "name": "B"}},
        headers={**ADMIN, "If-Match": "*"},
    )
    assert response.status_code == 412
    schema = client.put(
        "/api/v1/dictionaries/cities/schema",
        json=schema_payload(),
        headers={**ADMIN, "If-Match": "*"},
    )
    assert schema.status_code == 412


def test_weak_if_match_is_412() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    lookup = client.get("/api/v1/dictionaries/cities/records/lookup", headers=ADMIN, params={"code": "A"})
    record_etag = lookup.headers.get("ETag") or snapshot_etag(client, "cities")
    response = client.put(
        "/api/v1/dictionaries/cities/records",
        json={"values": {"code": "A", "name": "B"}},
        headers={**ADMIN, "If-Match": f"W/{record_etag}"},
    )
    assert response.status_code == 412


def test_insert_without_if_match_is_201() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    response = client.post(
        "/api/v1/dictionaries/cities/records",
        headers=ADMIN,
        json={"values": {"code": "N1", "name": "новая"}},
    )
    assert response.status_code == 201
    assert response.headers["ETag"]
    assert response.headers["ETag"].startswith('"')
    assert not response.headers["ETag"].startswith("W/")
    lookup = client.get("/api/v1/dictionaries/cities/records/lookup", headers=ADMIN, params={"code": "N1"})
    assert response.headers["ETag"] == lookup.headers["ETag"]


def test_insert_with_stale_snapshot_if_match_is_not_412() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    stale = snapshot_etag(client, "cities")
    first = insert_record(client, "cities", {"code": "A", "name": "one"})
    assert first.status_code == 201
    response = client.post(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN, "If-Match": stale},
        json={"values": {"code": "N1", "name": "новая"}},
    )
    assert response.status_code == 201
    assert response.status_code != 412


def test_duplicate_insert_is_409_duplicate_key() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    payload = {"values": {"code": "N1", "name": "новая"}}
    first = insert_record(client, "cities", {"code": "N1", "name": "новая"})
    assert first.status_code == 201, first.text
    again = client.post(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN, "If-Match": snapshot_etag(client, "cities")},
        json=payload,
    )
    assert again.status_code == 409
    assert again.headers["content-type"].startswith("application/problem+json")
    assert again.json()["code"] == "duplicate_key"
    assert again.json()["code"] != ConflictError.code


def test_lookup_does_not_replace_dictionary_etag() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    current = snapshot_etag(client, "cities")
    client.get("/api/v1/dictionaries/cities/records/lookup", headers=ADMIN, params={"code": "A"})
    saved = client.put(
        "/api/v1/dictionaries/cities/schema",
        json=schema_payload(),
        headers={**ADMIN, "If-Match": current},
    )
    assert saved.status_code == 200


def test_put_with_record_etag_succeeds() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    lookup = client.get("/api/v1/dictionaries/cities/records/lookup", headers=ADMIN, params={"code": "A"})
    record_etag = lookup.headers["ETag"]
    saved = client.put(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN, "If-Match": record_etag},
        json={"values": {"code": "A", "name": "two"}},
    )
    assert saved.status_code == 200
    assert saved.headers["ETag"]
    assert saved.headers["ETag"] != record_etag
    lookup_after = client.get("/api/v1/dictionaries/cities/records/lookup", headers=ADMIN, params={"code": "A"})
    assert saved.headers["ETag"] == lookup_after.headers["ETag"]
    assert lookup_after.json()["name"] == "two"


def test_put_with_current_snapshot_etag_succeeds_in_transition() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    saved = client.put(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN, "If-Match": snapshot_etag(client, "cities")},
        json={"values": {"code": "A", "name": "two"}},
    )
    assert saved.status_code == 200
    assert saved.json()["name"] == "two"


def test_put_with_stale_record_etag_is_412() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    lookup = client.get("/api/v1/dictionaries/cities/records/lookup", headers=ADMIN, params={"code": "A"})
    stale_record = lookup.headers.get("ETag") or '"stale-record"'
    first = client.put(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN, "If-Match": snapshot_etag(client, "cities")},
        json={"values": {"code": "A", "name": "two"}},
    )
    assert first.status_code == 200
    conflict = client.put(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN, "If-Match": stale_record},
        json={"values": {"code": "A", "name": "three"}},
    )
    assert conflict.status_code == 412
    assert conflict.json()["detail"] == STALE_DETAIL
    current = client.get("/api/v1/dictionaries/cities/records/lookup", headers=ADMIN, params={"code": "A"})
    assert current.json()["name"] == "two"


def test_if_match_list_accepts_strong_record_etag() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    lookup = client.get("/api/v1/dictionaries/cities/records/lookup", headers=ADMIN, params={"code": "A"})
    record_etag = lookup.headers["ETag"]
    saved = client.put(
        "/api/v1/dictionaries/cities/records",
        headers={**ADMIN, "If-Match": f'"other", {record_etag}'},
        json={"values": {"code": "A", "name": "two"}},
    )
    assert saved.status_code == 200


def test_delete_without_if_match_is_428() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    response = client.request(
        "DELETE",
        "/api/v1/dictionaries/cities/records",
        headers=ADMIN,
        json={"values": {"code": "A"}, "comment": "delete"},
    )
    assert response.status_code == 428


def test_user_field_named_etag_stays_in_items() -> None:
    client = make_client()
    create_dictionary(
        client,
        "tagged",
        fields=[
            {"name": "code", "type": "string", "primary_key": True, "required": True},
            {"name": "etag", "type": "string", "required": True},
        ],
    )
    inserted = insert_record(client, "tagged", {"code": "A", "etag": "user-value"})
    assert inserted.status_code == 201, inserted.text
    page = client.get("/api/v1/dictionaries/tagged/records", headers=ADMIN).json()
    assert page["items"][0]["etag"] == "user-value"
    key = record_etags_key(["A"])
    assert page["record_etags"][key]
    assert page["record_etags"][key] != '"user-value"'
    assert page["record_etags"][key] != "user-value"


def test_composite_pk_record_etags_key_is_json_array() -> None:
    client = make_client()
    create_dictionary(
        client,
        "pairs",
        fields=[
            {"name": "code", "type": "string", "primary_key": True, "required": True},
            {"name": "region", "type": "string", "primary_key": True, "required": True},
            {"name": "name", "type": "string", "required": True},
        ],
    )
    first = {"code": "A,B", "region": "X]", "name": "one"}
    second = {"code": "A", "region": "B,X]", "name": "two"}
    assert insert_record(client, "pairs", first).status_code == 201
    assert insert_record(client, "pairs", second).status_code == 201
    page = client.get("/api/v1/dictionaries/pairs/records", headers=ADMIN).json()
    first_key = record_etags_key(["A,B", "X]"])
    second_key = record_etags_key(["A", "B,X]"])
    assert first_key != second_key
    assert page["record_etags"][first_key]
    assert page["record_etags"][second_key]
    assert page["record_etags"][first_key] != page["record_etags"][second_key]


def test_scd2_record_etag_includes_validity_and_deleted_flg() -> None:
    client = make_client()
    create_dictionary(client, "products", historized=True)
    inserted = insert_record(
        client,
        "products",
        {"sku": "A-1", "title": "Alpha"},
        effective_at="2024-06-09T09:00:00Z",
    )
    assert inserted.status_code == 201, inserted.text
    lookup = client.get("/api/v1/dictionaries/products/records/lookup", headers=ADMIN, params={"sku": "A-1"})
    assert lookup.status_code == 200
    row = lookup.json()
    assert "valid_from_dttm" in row
    assert "valid_to_dttm" in row
    assert "deleted_flg" in row
    assert "is_deleted" not in row
    assert lookup.headers["ETag"] == expected_record_etag(row)
    page = client.get("/api/v1/dictionaries/products/records", headers=ADMIN).json()
    key = record_etags_key(["A-1", _canon_moment(str(row["valid_from_dttm"]))])
    assert page["record_etags"][key] == lookup.headers["ETag"]
    changed = dict(row)
    changed["deleted_flg"] = True
    assert expected_record_etag(changed) != lookup.headers["ETag"]


def test_insert_missing_required_field_is_422() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    response = client.post(
        "/api/v1/dictionaries/cities/records",
        headers=ADMIN,
        json={"values": {"code": "A"}},
    )
    assert response.status_code in {409, 422}
    assert response.status_code != 412
    assert response.headers["content-type"].startswith("application/problem+json")


def test_schema_commit_rollback_and_delete_still_need_snapshot_etag() -> None:
    client = make_client()
    create_dictionary(client, "cities")
    assert insert_record(client, "cities", {"code": "A", "name": "one"}).status_code == 201
    lookup = client.get("/api/v1/dictionaries/cities/records/lookup", headers=ADMIN, params={"code": "A"})
    record_etag = lookup.headers.get("ETag") or '"record"'
    schema = client.put(
        "/api/v1/dictionaries/cities/schema",
        json=schema_payload(),
        headers={**ADMIN, "If-Match": record_etag},
    )
    assert schema.status_code == 412
    missing = client.put("/api/v1/dictionaries/cities/schema", json=schema_payload(), headers=ADMIN)
    assert missing.status_code == 428
