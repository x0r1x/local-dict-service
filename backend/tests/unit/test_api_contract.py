import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from dict_service.application.services import DictionaryService
from dict_service.domain.errors import PreconditionError
from dict_service.domain.models import Dictionary, FieldSchema, FieldType
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.keycloak import FakeTokenValidator
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine
from dict_service.main import create_app


def make_client(store: InMemoryDictionaryStore | None = None) -> TestClient:
    store = store or InMemoryDictionaryStore()
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    validator = FakeTokenValidator(
        {
            "admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}},
            "etl-token": {
                "preferred_username": "service-account-dict-etl",
                "realm_access": {"roles": ["user"]},
            },
        }
    )
    return TestClient(create_app(dictionary_service=service, identity_provider=validator))


def test_openapi_and_docs_are_published() -> None:
    client = make_client()
    spec = client.get("/api/v1/openapi.json")
    assert spec.status_code == 200
    body = spec.json()
    assert body["info"]["title"]
    assert "/api/v1/dictionaries" in body["paths"]
    assert client.get("/api/v1/docs").status_code == 200
    assert client.get("/api/v1/redoc").status_code == 200


def test_public_config_exposes_shell_status() -> None:
    client = make_client()
    response = client.get("/api/v1/config")
    assert response.status_code == 200
    body = response.json()
    assert body["business_timezone"] == "Europe/Moscow"
    assert body["environment"] == "stand"
    assert body["version"] == "1.0.0"
    assert body["build"] == "local"


def test_problem_json_on_unauthorized() -> None:
    client = make_client()
    response = client.get("/api/v1/dictionaries")
    assert response.status_code == 401
    assert response.headers["content-type"].startswith("application/problem+json")
    payload = response.json()
    assert payload["status"] == 401
    assert payload["title"]
    assert payload["detail"]


def test_service_account_can_write_records() -> None:
    client = make_client()
    headers = {"Authorization": "Bearer admin-token"}
    created = client.post(
        "/api/v1/dictionaries",
        headers=headers,
        json={
            "name": "countries",
            "schema": "dicts",
            "fields": [
                {"name": "code", "type": "string", "primary_key": True},
                {"name": "name", "type": "string", "required": True},
            ],
        },
    )
    assert created.status_code == 201
    etag = client.get("/api/v1/dictionaries/countries", headers=headers).headers["etag"]
    bulk = client.post(
        "/api/v1/dictionaries/countries/records/bulk",
        headers={"Authorization": "Bearer etl-token", "If-Match": etag},
        json={"items": [{"code": "RU", "name": "Россия"}], "comment": "etl"},
    )
    assert bulk.status_code == 200
    assert bulk.json()["upserted"] == 1
    page = client.get(
        "/api/v1/dictionaries/countries/records?page=1&page_size=10&sort_by=code&sort_dir=asc",
        headers={"Authorization": "Bearer etl-token"},
    )
    assert page.json()["total"] == 1


def test_snapshotless_dictionary_is_listed_and_deleted() -> None:
    store = InMemoryDictionaryStore()
    store.tables["blank"] = Dictionary(
        name="blank",
        title="Пустой",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, required=True, primary_key=True, field_id=1)],
        current_snapshot_id=None,
        record_count=0,
    )
    store.rows["blank"] = []
    client = make_client(store)
    headers = {"Authorization": "Bearer admin-token"}
    listed = client.get("/api/v1/dictionaries", headers=headers)
    assert listed.status_code == 200
    assert any(item["name"] == "blank" for item in listed.json())
    fetched = client.get("/api/v1/dictionaries/blank", headers=headers)
    assert fetched.status_code == 200
    assert fetched.json()["current_snapshot_id"] is None
    assert fetched.headers["etag"] == '"0"'
    missing = client.delete("/api/v1/dictionaries/blank", headers=headers)
    assert missing.status_code == 428
    stale = client.delete("/api/v1/dictionaries/blank", headers={**headers, "If-Match": '"9"'})
    assert stale.status_code == 412
    store.tables["blank"].current_snapshot_id = 17
    raced = client.delete("/api/v1/dictionaries/blank", headers={**headers, "If-Match": '"0"'})
    assert raced.status_code == 412
    store.tables["blank"].current_snapshot_id = None
    deleted = client.delete("/api/v1/dictionaries/blank", headers={**headers, "If-Match": '"0"'})
    assert deleted.status_code == 204
    assert client.get("/api/v1/dictionaries/blank", headers=headers).status_code == 404
    listed_after = client.get("/api/v1/dictionaries", headers=headers)
    assert all(item["name"] != "blank" for item in listed_after.json())


def test_absent_snapshot_marker_is_rechecked_before_write() -> None:
    store = InMemoryDictionaryStore()
    store.tables["blank"] = Dictionary(
        name="blank",
        title="Пустой",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, required=True, primary_key=True, field_id=1)],
        current_snapshot_id=None,
        record_count=0,
    )
    store.rows["blank"] = []
    store.tables["blank"].current_snapshot_id = 3
    with pytest.raises(PreconditionError):
        with store.exclusive_write("blank", "absent"):
            raise AssertionError("write must not start")


def test_schema_if_match_conflict() -> None:
    client = make_client()
    headers = {"Authorization": "Bearer admin-token"}
    client.post(
        "/api/v1/dictionaries",
        headers=headers,
        json={"name": "countries", "schema": "dicts", "fields": [{"name": "code", "type": "string", "primary_key": True}]},
    )
    response = client.put(
        "/api/v1/dictionaries/countries/schema",
        headers={**headers, "If-Match": '"999"'},
        json={"fields": [{"name": "code", "type": "string", "primary_key": True, "field_id": 1}]},
    )
    assert response.status_code == 412


FIELDS = [{"name": "code", "type": "string", "primary_key": True, "required": True}]
ADMIN = {"Authorization": "Bearer admin-token"}


def make_schema_client(schemas: list[str] | None = None) -> TestClient:
    store = InMemoryDictionaryStore(schemas=["default", "dicts", "ops"] if schemas is None else schemas)
    return make_client(store)


def test_list_schemas_and_create_in_chosen_schema():
    client = make_schema_client()
    listed = client.get("/api/v1/schemas", headers=ADMIN)
    assert listed.status_code == 200
    names = [item["name"] for item in listed.json()["items"]]
    assert names == ["default", "dicts", "ops"]

    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": "regions", "schema": "ops", "title": "Регионы", "fields": FIELDS},
    )
    assert created.status_code == 201
    body = created.json()
    assert body["schema"] == "ops"
    assert body["qualified_name"] == "ops.regions"

    fetched = client.get("/api/v1/dictionaries/regions", headers=ADMIN)
    assert fetched.status_code == 200
    assert fetched.json()["schema"] == "ops"
    assert fetched.json()["qualified_name"] == "ops.regions"
    listed_dicts = client.get("/api/v1/dictionaries", headers=ADMIN)
    match = next(item for item in listed_dicts.json() if item["name"] == "regions")
    assert match["schema"] == "ops"
    assert match["qualified_name"] == "ops.regions"


def test_create_without_schema_is_422():
    client = make_schema_client()
    response = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": "regions", "fields": FIELDS},
    )
    assert response.status_code == 422
    assert response.headers["content-type"].startswith("application/problem+json")


def test_create_with_invalid_schema_name_is_422():
    client = make_schema_client()
    response = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": "regions", "schema": "Bad Name", "fields": FIELDS},
    )
    assert response.status_code == 422
    assert response.headers["content-type"].startswith("application/problem+json")


def test_create_in_unavailable_schema_is_403():
    client = make_schema_client()
    response = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": "regions", "schema": "missing_schema", "fields": FIELDS},
    )
    assert response.status_code == 403
    assert response.headers["content-type"].startswith("application/problem+json")
    assert "недоступна" in response.json()["detail"]
    assert client.get("/api/v1/dictionaries/regions", headers=ADMIN).status_code == 404


def test_create_in_default_is_allowed_when_listed():
    client = make_schema_client()
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": "regions", "schema": "default", "fields": FIELDS},
    )
    assert created.status_code == 201
    assert created.json()["schema"] == "default"
    assert created.json()["qualified_name"] == "default.regions"


def test_empty_schema_list_blocks_create():
    client = make_schema_client([])
    listed = client.get("/api/v1/schemas", headers=ADMIN)
    assert listed.status_code == 200
    assert listed.json() == {"items": []}
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": "regions", "schema": "dicts", "fields": FIELDS},
    )
    assert created.status_code == 403
    assert created.headers["content-type"].startswith("application/problem+json")
    assert created.json()["detail"] == "Нет разрешённых схем. Обратитесь к администратору системы."
    assert created.json()["code"] == "forbidden"


def test_duplicate_name_in_another_schema_is_409():
    client = make_schema_client()
    first = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": "regions", "schema": "dicts", "fields": FIELDS},
    )
    assert first.status_code == 201
    second = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": "regions", "schema": "ops", "fields": FIELDS},
    )
    assert second.status_code == 409
    assert second.headers["content-type"].startswith("application/problem+json")


def test_schemas_query_parameter_is_not_used():
    client = make_schema_client()
    listed = client.get("/api/v1/schemas?q=di", headers=ADMIN)
    assert listed.status_code == 200
    names = [item["name"] for item in listed.json()["items"]]
    assert names == ["default", "dicts", "ops"]


def _etag(client: TestClient, name: str) -> str:
    return client.get(f"/api/v1/dictionaries/{name}", headers=ADMIN).headers["etag"]


def _create_historized(client: TestClient, name: str, fields: list[dict]) -> None:
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": name, "schema": "dicts", "historized": True, "fields": fields},
    )
    assert created.status_code == 201


def _insert(client: TestClient, name: str, values: dict, effective_at: str) -> None:
    response = client.post(
        f"/api/v1/dictionaries/{name}/records",
        headers={**ADMIN, "If-Match": _etag(client, name)},
        json={"values": values, "comment": "insert", "effective_at": effective_at},
    )
    assert response.status_code == 201


def _history_schema_has_envelope(spec: dict) -> bool:
    blob = json.dumps(spec["paths"]["/api/v1/dictionaries/{name}/records/history"])
    return '"day"' in blob and '"record"' in blob


def _history_description_mentions_envelope(spec: dict) -> bool:
    history = spec["paths"]["/api/v1/dictionaries/{name}/records/history"]["get"]
    description = history["responses"]["200"]["description"]
    return "granularity=day" in description and "day" in description and "record" in description


def test_history_day_returns_envelopes_and_version_stays_flat() -> None:
    client = make_client()
    _create_historized(
        client,
        "products",
        [
            {"name": "sku", "type": "string", "primary_key": True, "required": True},
            {"name": "title", "type": "string", "required": True},
        ],
    )
    _insert(client, "products", {"sku": "A-1", "title": "v1"}, "2024-06-09T09:00:00Z")
    day = client.get(
        "/api/v1/dictionaries/products/records/history?sku=A-1&granularity=day",
        headers=ADMIN,
    )
    assert day.status_code == 200
    payload = day.json()
    assert payload
    assert all(set(item) == {"day", "record"} for item in payload)
    assert payload[0]["day"] == "2024-06-09"
    assert payload[0]["record"]["sku"] == "A-1"
    assert payload[0]["record"]["title"] == "v1"
    version = client.get(
        "/api/v1/dictionaries/products/records/history?sku=A-1&granularity=version",
        headers=ADMIN,
    )
    assert version.status_code == 200
    rows = version.json()
    assert rows
    assert all("record" not in item and item["sku"] == "A-1" for item in rows)
    default = client.get("/api/v1/dictionaries/products/records/history?sku=A-1", headers=ADMIN)
    assert default.status_code == 200
    assert all("record" not in item and "sku" in item for item in default.json())


def test_history_day_keeps_primary_key_named_day() -> None:
    client = make_client()
    _create_historized(
        client,
        "calendar",
        [
            {"name": "day", "type": "string", "primary_key": True, "required": True},
            {"name": "title", "type": "string", "required": True},
        ],
    )
    _insert(client, "calendar", {"day": "2024-01-01", "title": "v1"}, "2024-06-09T09:00:00Z")
    day = client.get(
        "/api/v1/dictionaries/calendar/records/history?day=2024-01-01&granularity=day",
        headers=ADMIN,
    )
    assert day.status_code == 200
    payload = day.json()
    assert payload
    assert payload[0]["record"]["day"] == "2024-01-01"
    assert payload[0]["day"] == "2024-06-09"
    versions = client.get(
        "/api/v1/dictionaries/calendar/records/history?day=2024-01-01&granularity=version",
        headers=ADMIN,
    )
    assert versions.status_code == 200
    assert versions.json()[0]["day"] == "2024-01-01"


def test_openapi_history_describes_day_envelope() -> None:
    client = make_client()
    live = client.get("/api/v1/openapi.json")
    assert live.status_code == 200
    live_spec = live.json()
    openapi_path = Path(__file__).resolve().parents[3] / "docs" / "openapi.json"
    file_spec = json.loads(openapi_path.read_text())
    for spec in (live_spec, file_spec):
        assert _history_schema_has_envelope(spec)
        assert _history_description_mentions_envelope(spec)
        history = spec["paths"]["/api/v1/dictionaries/{name}/records/history"]["get"]
        assert "granularity=version" in history["responses"]["200"]["description"]


def test_pydantic_validation_errors_are_field_code_msg() -> None:
    client = make_client()
    response = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": "countries", "fields": [{"name": "code", "type": "string", "primary_key": True}]},
    )
    assert response.status_code == 422
    assert response.headers["content-type"].startswith("application/problem+json")
    payload = response.json()
    assert payload["detail"] == "Request validation failed"
    assert isinstance(payload["errors"], list)
    assert payload["errors"]
    item = payload["errors"][0]
    assert item["field"] == "schema"
    assert item["code"] == "missing"
    assert item["msg"] == "Field required"
    assert "loc" not in item
    assert payload.get("details") is None


def test_domain_validation_errors_are_a_list() -> None:
    client = make_client()
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={
            "name": "items",
            "schema": "dicts",
            "historized": False,
            "fields": [
                {"name": "code", "type": "string", "primary_key": True, "required": True},
                {"name": "qty", "type": "int", "required": True},
            ],
        },
    )
    assert created.status_code == 201
    etag = client.get("/api/v1/dictionaries/items", headers=ADMIN).headers["etag"]
    response = client.post(
        "/api/v1/dictionaries/items/records",
        headers={**ADMIN, "If-Match": etag},
        json={"values": {"code": "A", "qty": "abc"}},
    )
    assert response.status_code == 422
    payload = response.json()
    assert payload["detail"] == "Поле qty: введите целое число"
    assert isinstance(payload["errors"], list)
    assert payload["errors"][0]["field"] == "qty"
    assert payload["errors"][0]["code"] == "invalid_type"
    assert payload["errors"][0]["msg"] == "Поле qty: введите целое число"
    assert payload.get("details") is None


def test_import_commit_row_errors_live_in_details() -> None:
    client = make_client()
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={
            "name": "items",
            "schema": "dicts",
            "historized": False,
            "fields": [
                {"name": "code", "type": "string", "primary_key": True, "required": True},
                {"name": "qty", "type": "int", "required": True},
            ],
        },
    )
    assert created.status_code == 201
    etag = client.get("/api/v1/dictionaries/items", headers=ADMIN).headers["etag"]
    response = client.post(
        "/api/v1/dictionaries/items/import/commit",
        headers={**ADMIN, "If-Match": etag},
        files={"file": ("a.csv", b"code,qty\nA,abc\n", "text/csv")},
        data={"mapping": json.dumps({"code": "code", "qty": "qty"}), "mode": "append", "comment": "x"},
    )
    assert response.status_code == 422
    payload = response.json()
    assert payload["detail"] == "Импорт содержит ошибки"
    assert payload["details"]["errors"][0]["row"] == 1
    assert payload["details"]["errors"][0]["message"] == "Поле qty: введите целое число"
    assert isinstance(payload["errors"], list)
    assert payload["errors"][0]["code"] in {"import_invalid", "import_row"}
    assert "loc" not in payload["errors"][0]
