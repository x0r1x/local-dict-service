import logging
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from dict_service.application.services import DictionaryService
from dict_service.config import get_settings
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.keycloak import FakeTokenValidator
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine
from dict_service.main import create_app

SPA_MARK = "SPA-SHELL-014-STEP8"
INDEX_HTML = f"<!doctype html><html><body>{SPA_MARK}</body></html>"
HTML_ACCEPT = {"Accept": "text/html"}
ANY_ACCEPT = {"Accept": "*/*"}


@pytest.fixture
def spa_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    (tmp_path / "index.html").write_text(INDEX_HTML, encoding="utf-8")
    monkeypatch.setenv("STATIC_DIR", str(tmp_path))
    get_settings.cache_clear()
    store = InMemoryDictionaryStore()
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    validator = FakeTokenValidator(
        {"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}}
    )
    client = TestClient(create_app(dictionary_service=service, identity_provider=validator))
    yield client
    get_settings.cache_clear()


def _assert_problem_404(response) -> None:
    assert response.status_code == 404
    assert response.headers["content-type"].startswith("application/problem+json")
    assert SPA_MARK not in response.text
    payload = response.json()
    assert payload["status"] == 404
    assert payload["detail"]


def test_deep_link_html_returns_spa_shell(spa_client: TestClient) -> None:
    response = spa_client.get("/dictionaries/dicts/countries/records", headers=HTML_ACCEPT)
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]
    assert SPA_MARK in response.text


def test_deep_link_head_html_returns_spa_shell(spa_client: TestClient) -> None:
    response = spa_client.head("/dictionaries/dicts/countries/records", headers=HTML_ACCEPT)
    assert response.status_code == 200


def test_root_still_serves_spa_shell(spa_client: TestClient) -> None:
    response = spa_client.get("/", headers=HTML_ACCEPT)
    assert response.status_code == 200
    assert SPA_MARK in response.text


def test_unknown_api_v1_is_problem_json_for_any_accept(spa_client: TestClient) -> None:
    for headers in (HTML_ACCEPT, ANY_ACCEPT, {"Accept": "application/json"}):
        _assert_problem_404(spa_client.get("/api/v1/does-not-exist", headers=headers))
        _assert_problem_404(spa_client.get("/api/v1/нет-такого", headers=headers))


def test_unknown_api_prefix_is_problem_json_for_any_accept(spa_client: TestClient) -> None:
    for headers in (HTML_ACCEPT, ANY_ACCEPT, {"Accept": "application/json"}):
        _assert_problem_404(spa_client.get("/api/missing", headers=headers))


def test_missing_asset_star_accept_is_404_not_shell(spa_client: TestClient) -> None:
    response = spa_client.get("/assets/x.js", headers=ANY_ACCEPT)
    assert response.status_code == 404
    assert SPA_MARK not in response.text


def test_missing_css_without_html_accept_is_404_not_shell(spa_client: TestClient) -> None:
    response = spa_client.get("/missing.css", headers={"Accept": "text/css"})
    assert response.status_code == 404
    assert SPA_MARK not in response.text


def test_missing_asset_html_accept_returns_spa_shell(spa_client: TestClient) -> None:
    response = spa_client.get("/assets/x.js", headers=HTML_ACCEPT)
    assert response.status_code == 200
    assert SPA_MARK in response.text


def test_browser_navigation_to_dotted_path_returns_spa_shell(spa_client: TestClient) -> None:
    response = spa_client.get("/users/jane.doe", headers=HTML_ACCEPT)
    assert response.status_code == 200
    assert SPA_MARK in response.text


def test_post_to_missing_ui_path_is_404(spa_client: TestClient) -> None:
    response = spa_client.post("/dictionaries/dicts/countries/records", headers=HTML_ACCEPT)
    assert response.status_code == 404
    assert SPA_MARK not in response.text


def test_registered_api_route_wins_over_spa_fallback(spa_client: TestClient) -> None:
    response = spa_client.get("/api/v1/config", headers=HTML_ACCEPT)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/json")
    assert SPA_MARK not in response.text
    assert response.json()["version"] == "1.0.0"


def test_openapi_hides_api_fallback_and_has_no_duplicate_operation_id(
    spa_client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.WARNING):
        response = spa_client.get("/api/v1/openapi.json")
    assert response.status_code == 200
    paths = response.json()["paths"]
    assert "/api/{rest}" not in paths
    assert not any(path.startswith("/api/{") for path in paths)
    assert "Duplicate Operation ID" not in caplog.text
    source = Path(__file__).resolve().parents[2] / "src" / "dict_service" / "main.py"
    text = source.read_text(encoding="utf-8")
    assert "include_in_schema=False" in text
    assert "app.frontend(" in text
    assert "StaticFiles" not in text
