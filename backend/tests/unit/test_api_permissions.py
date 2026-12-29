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
            "fields": [{"name": "code", "type": "string", "primary_key": True}],
        },
    )
    assert response.status_code == 403


def test_user_can_write_records_but_not_create_table() -> None:
    client = make_client()
    created = client.post(
        "/api/v1/dictionaries",
        headers=auth("admin-token"),
        json={
            "name": "countries",
            "title": "Страны",
            "fields": [
                {"name": "code", "type": "string", "primary_key": True},
                {"name": "name", "type": "string", "required": True},
            ],
        },
    )
    assert created.status_code == 201
    denied = client.post(
        "/api/v1/dictionaries",
        headers=auth("user-token"),
        json={"name": "x", "fields": [{"name": "code", "type": "string", "primary_key": True}]},
    )
    assert denied.status_code == 403
    inserted = client.post(
        "/api/v1/dictionaries/countries/records",
        headers=auth("user-token"),
        json={"values": {"code": "RU", "name": "Россия"}},
    )
    assert inserted.status_code == 200
    history = client.get("/api/v1/dictionaries/countries/snapshots", headers=auth("viewer-token"))
    assert history.status_code == 200
    assert history.json()[0]["author"] == "editor"
