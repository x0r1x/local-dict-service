from fastapi.testclient import TestClient

from dict_service.application.services import DictionaryService
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.keycloak import FakeTokenValidator
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine
from dict_service.main import create_app


def make_client() -> TestClient:
    store = InMemoryDictionaryStore()
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files, "dicts")
    validator = FakeTokenValidator(
        {
            "admin-token": {
                "preferred_username": "admin",
                "realm_access": {"roles": ["admin"]},
            },
            "user-token": {
                "preferred_username": "editor",
                "realm_access": {"roles": ["user"]},
            },
            "viewer-token": {
                "preferred_username": "viewer",
                "realm_access": {"roles": ["viewer"]},
            },
        }
    )
    app = create_app(dictionary_service=service, identity_provider=validator)
    return TestClient(app)


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def create_countries(client: TestClient) -> str:
    created = client.post(
        "/api/v1/dictionaries",
        headers=auth("admin-token"),
        json={
            "name": "countries",
            "schema": "dicts",
            "title": "Страны",
            "fields": [
                {"name": "code", "type": "string", "primary_key": True},
                {"name": "name", "type": "string", "required": True},
            ],
        },
    )
    assert created.status_code == 201
    return client.get("/api/v1/dictionaries/countries", headers=auth("admin-token")).headers["etag"]


def test_unauthenticated_is_rejected() -> None:
    client = make_client()
    response = client.get("/api/v1/dictionaries")
    assert response.status_code == 401


def test_viewer_can_list_but_cannot_create() -> None:
    client = make_client()
    assert client.get("/api/v1/dictionaries", headers=auth("viewer-token")).status_code == 200
    response = client.post(
        "/api/v1/dictionaries",
        headers=auth("viewer-token"),
        json={
            "name": "countries",
            "schema": "dicts",
            "fields": [{"name": "code", "type": "string", "primary_key": True}],
        },
    )
    assert response.status_code == 403


def test_user_can_write_records_but_not_create_table() -> None:
    client = make_client()
    etag = create_countries(client)
    denied = client.post(
        "/api/v1/dictionaries",
        headers=auth("user-token"),
        json={"name": "x", "schema": "dicts", "fields": [{"name": "code", "type": "string", "primary_key": True}]},
    )
    assert denied.status_code == 403
    inserted = client.post(
        "/api/v1/dictionaries/countries/records",
        headers={**auth("user-token"), "If-Match": etag},
        json={"values": {"code": "RU", "name": "Россия"}},
    )
    assert inserted.status_code == 201
    history = client.get("/api/v1/dictionaries/countries/snapshots", headers=auth("viewer-token"))
    assert history.status_code == 200
    assert history.json()[0]["author"] == "editor"


def test_permission_matrix_for_mutations() -> None:
    client = make_client()
    etag = create_countries(client)
    viewer = {**auth("viewer-token"), "If-Match": etag}
    user = {**auth("user-token"), "If-Match": etag}
    payload = {"values": {"code": "RU", "name": "Россия"}}

    assert client.post("/api/v1/dictionaries/countries/records", headers=viewer, json=payload).status_code == 403
    assert client.put("/api/v1/dictionaries/countries/records", headers=viewer, json=payload).status_code == 403
    assert client.request("DELETE", "/api/v1/dictionaries/countries/records", headers=viewer, json=payload).status_code == 403
    assert client.post(
        "/api/v1/dictionaries/countries/records/bulk",
        headers=viewer,
        json={"items": [payload["values"]]},
    ).status_code == 403
    assert client.get("/api/v1/dictionaries/countries/export?fmt=csv", headers=auth("viewer-token")).status_code == 200
    assert client.put(
        "/api/v1/dictionaries/countries/schema",
        headers=user,
        json={"fields": [{"name": "code", "type": "string", "primary_key": True, "field_id": 1}]},
    ).status_code == 403
    assert client.post(
        "/api/v1/dictionaries/countries/rollback",
        headers=user,
        json={"snapshot_id": 1},
    ).status_code == 403
    assert client.delete("/api/v1/dictionaries/countries", headers=user).status_code == 403
    assert client.post(
        "/api/v1/dictionaries/countries/import/preview",
        headers=auth("viewer-token"),
        files={"file": ("x.csv", b"code,name\nRU,RU\n", "text/csv")},
    ).status_code == 403
    assert client.get("/api/v1/dictionaries/countries/records", headers=auth("viewer-token")).status_code == 200


def test_editor_and_viewer_cannot_list_schemas() -> None:
    client = make_client()
    assert client.get("/api/v1/schemas", headers=auth("user-token")).status_code == 403
    assert client.get("/api/v1/schemas", headers=auth("viewer-token")).status_code == 403
    denied = client.post(
        "/api/v1/dictionaries",
        headers=auth("user-token"),
        json={
            "name": "regions",
            "schema": "dicts",
            "fields": [{"name": "code", "type": "string", "primary_key": True}],
        },
    )
    assert denied.status_code == 403
