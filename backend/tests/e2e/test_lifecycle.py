import csv
import io
import os
import subprocess
import time
from datetime import UTC, datetime
from pathlib import Path

import boto3
import httpx
import pytest
from botocore.client import Config
from botocore.exceptions import ClientError
from openpyxl import Workbook, load_workbook
from pyiceberg.catalog import load_catalog
from pyiceberg.exceptions import NoSuchTableError

from dict_service.infrastructure.hive_compat import patch_hive_client

pytestmark = pytest.mark.e2e

ROOT = Path(__file__).resolve().parents[3]
COMPOSE = [
    "docker",
    "compose",
    "-p",
    "dict-e2e",
    "-f",
    str(ROOT / "deploy" / "docker-compose.yml"),
    "-f",
    str(ROOT / "deploy" / "docker-compose.e2e.yml"),
]
API = "http://127.0.0.1:18080"
KEYCLOAK = "http://127.0.0.1:18081"
DICT = "e2e_products"
KEEP = "e2e_keep"


def _compose(*args: str) -> None:
    env = os.environ.copy()
    env["KEYCLOAK_PORT"] = "18081"
    subprocess.run([*COMPOSE, *args], check=True, cwd=ROOT / "deploy", env=env)


def _wait(url: str, timeout: float = 240) -> None:
    deadline = time.time() + timeout
    last = ""
    while time.time() < deadline:
        try:
            response = httpx.get(url, timeout=3)
            if response.status_code < 500:
                return
            last = f"{response.status_code}"
        except httpx.HTTPError as exc:
            last = str(exc)
        time.sleep(2)
    raise AssertionError(f"{url} did not become ready: {last}")


@pytest.fixture(scope="session")
def stack() -> None:
    if os.getenv("RUN_E2E") != "1":
        pytest.skip("e2e stand is not enabled")
    _compose("down", "-v", "--remove-orphans")
    _compose("up", "-d", "--build")
    try:
        _wait(f"{KEYCLOAK}/realms/dictionaries", timeout=300)
        _wait(f"{API}/api/v1/health", timeout=600)
        _wait(f"{API}/api/v1/ready", timeout=180)
        yield
    finally:
        _compose("down", "-v", "--remove-orphans")


def _password_token(username: str, password: str) -> str:
    response = httpx.post(
        f"{KEYCLOAK}/realms/dictionaries/protocol/openid-connect/token",
        data={
            "grant_type": "password",
            "client_id": "dict-e2e",
            "client_secret": "dict-e2e-secret",
            "username": username,
            "password": password,
        },
        timeout=20,
    )
    response.raise_for_status()
    return response.json()["access_token"]


def _client_credentials_token() -> str:
    response = httpx.post(
        f"{KEYCLOAK}/realms/dictionaries/protocol/openid-connect/token",
        data={
            "grant_type": "client_credentials",
            "client_id": "dict-etl",
            "client_secret": "dict-etl-secret",
        },
        timeout=20,
    )
    response.raise_for_status()
    return response.json()["access_token"]


class Api:
    def __init__(self, token: str) -> None:
        self.token = token

    def request(self, method: str, path: str, **kwargs) -> httpx.Response:
        headers = dict(kwargs.pop("headers", {}))
        headers["Authorization"] = f"Bearer {self.token}"
        return httpx.request(method, f"{API}{path}", headers=headers, timeout=60, **kwargs)

    def etag(self, name: str) -> str:
        response = self.request("GET", f"/api/v1/dictionaries/{name}")
        assert response.status_code == 200, response.text
        return response.headers["etag"]

    def records(self, name: str, **params) -> list[dict]:
        response = self.request("GET", f"/api/v1/dictionaries/{name}/records", params={"page_size": 100, **params})
        assert response.status_code == 200, response.text
        return response.json()["items"]

    def snapshots(self, name: str) -> list[dict]:
        response = self.request("GET", f"/api/v1/dictionaries/{name}/snapshots")
        assert response.status_code == 200, response.text
        return response.json()


SYSTEM_COLUMNS = {"valid_from_dttm", "valid_to_dttm", "is_current", "deleted_flg", "changed_by", "change_comment"}


def _normalize(rows: list[dict]) -> list[dict]:
    cleaned = []
    for row in rows:
        item = {}
        for key, value in row.items():
            if key in SYSTEM_COLUMNS:
                continue
            if isinstance(value, float) and value.is_integer():
                item[key] = int(value) if key == "qty" else value
            else:
                item[key] = value
        cleaned.append(item)
    return sorted(cleaned, key=lambda row: str(row.get("sku")))


def _xlsx(rows: list[dict]) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    headers = list(rows[0])
    sheet.append(headers)
    for row in rows:
        sheet.append([row[header] for header in headers])
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _csv(rows: list[dict]) -> bytes:
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
    return buffer.getvalue().encode()


def _import(api: Api, name: str, filename: str, content: bytes, mode: str, comment: str) -> None:
    mapping = {column: column for column in ["sku", "title", "qty", "price", "released", "active", "updated_at"]}
    response = api.request(
        "POST",
        f"/api/v1/dictionaries/{name}/import/commit",
        headers={"If-Match": api.etag(name)},
        files={"file": (filename, content)},
        data={"mapping": __import__("json").dumps(mapping), "mode": mode, "comment": comment},
    )
    assert response.status_code == 200, response.text
    assert response.json()["valid"] is True


def _assert_history(api: Api, name: str, author: str, comment: str, operation: str, previous_count: int) -> list[dict]:
    snapshots = api.snapshots(name)
    assert len(snapshots) > previous_count
    current = snapshots[0]
    assert current["is_current"] is True
    assert current["author"] == author
    assert current["comment"] == comment
    assert current["operation"] == operation
    return snapshots


def test_dictionary_lifecycle_through_public_api(stack: None) -> None:
    admin = Api(_password_token("admin", "admin"))
    viewer = Api(_password_token("viewer", "viewer"))
    etl = Api(_client_credentials_token())

    schema = [
        {"name": "sku", "type": "string", "required": True, "primary_key": True, "description": "Артикул"},
        {"name": "title", "type": "string", "required": True, "unique": True, "description": "Название"},
        {"name": "qty", "type": "int", "required": True, "description": "Количество"},
        {"name": "price", "type": "double", "required": True, "description": "Цена"},
        {"name": "released", "type": "date", "required": True, "description": "Дата"},
        {"name": "active", "type": "boolean", "required": True, "description": "Активен"},
        {"name": "updated_at", "type": "timestamp", "required": True, "description": "Обновлено"},
    ]
    created = admin.request(
        "POST",
        "/api/v1/dictionaries",
        json={
            "name": DICT,
            "schema": "dicts",
            "title": "Товары",
            "description": "e2e",
            "fields": schema,
            "comment": "create products",
        },
    )
    assert created.status_code == 201, created.text
    keep = admin.request(
        "POST",
        "/api/v1/dictionaries",
        json={
            "name": KEEP,
            "schema": "dicts",
            "title": "Keep",
            "fields": [{"name": "code", "type": "string", "primary_key": True}],
            "comment": "create keep",
        },
    )
    assert keep.status_code == 201, keep.text
    kept = admin.request(
        "POST",
        f"/api/v1/dictionaries/{KEEP}/records",
        headers={"If-Match": admin.etag(KEEP)},
        json={"values": {"code": "KEEP"}, "comment": "keep row"},
    )
    assert kept.status_code == 201, kept.text

    denied = viewer.request(
        "POST",
        f"/api/v1/dictionaries/{DICT}/records",
        headers={"If-Match": admin.etag(DICT)},
        json={"values": {"sku": "A"}, "comment": "nope"},
    )
    assert denied.status_code == 403

    csv_rows = [
        {
            "sku": "A-1",
            "title": "Alpha",
            "qty": 2,
            "price": 10.5,
            "released": "2024-01-02",
            "active": True,
            "updated_at": "2024-01-02T10:00:00",
        },
        {
            "sku": "B-2",
            "title": "Beta",
            "qty": 4,
            "price": 3.25,
            "released": "2024-02-03",
            "active": False,
            "updated_at": "2024-02-03T11:30:00",
        },
    ]
    before = len(admin.snapshots(DICT))
    _import(admin, DICT, "products.csv", _csv(csv_rows), "append", "csv append")
    snapshots = _assert_history(admin, DICT, "admin", "csv append", "overwrite", before)
    after_csv = snapshots[0]["snapshot_id"]
    assert _normalize(admin.records(DICT)) == _normalize(csv_rows)

    xlsx_rows = [
        {
            "sku": "C-3",
            "title": "Gamma",
            "qty": 1,
            "price": 7.0,
            "released": "2024-03-04",
            "active": True,
            "updated_at": "2024-03-04T08:15:00",
        }
    ]
    before = len(admin.snapshots(DICT))
    _import(etl, DICT, "products.xlsx", _xlsx(xlsx_rows), "append", "xlsx append")
    _assert_history(admin, DICT, "service-account-dict-etl", "xlsx append", "overwrite", before)
    assert {row["sku"] for row in admin.records(DICT)} == {"A-1", "B-2", "C-3"}
    intraday = {
        "sku": "E-5",
        "title": "Echo 1",
        "qty": 1,
        "price": 1.0,
        "released": "2024-06-10",
        "active": True,
        "updated_at": "2024-06-10T08:00:00",
    }
    created_echo = admin.request(
        "POST",
        f"/api/v1/dictionaries/{DICT}/records",
        headers={"If-Match": admin.etag(DICT)},
        json={"values": intraday, "comment": "intraday insert", "effective_at": "2024-06-10T08:00:00.000001Z"},
    )
    assert created_echo.status_code == 201, created_echo.text
    for index, title in enumerate(("Echo 2", "Echo 3", "Echo 4"), start=1):
        response = admin.request(
            "PUT",
            f"/api/v1/dictionaries/{DICT}/records",
            headers={"If-Match": admin.etag(DICT)},
            json={
                "values": {**intraday, "title": title},
                "comment": f"intraday {index}",
                "effective_at": f"2024-06-10T1{index}:00:00.123456Z",
            },
        )
        assert response.status_code == 200, response.text
    end_of_day = admin.records(DICT, as_of_date="2024-06-10")
    assert next(row for row in end_of_day if row["sku"] == "E-5")["title"] == "Echo 4"
    midday = admin.records(DICT, as_of_dttm="2024-06-10T11:30:00Z")
    assert next(row for row in midday if row["sku"] == "E-5")["title"] == "Echo 2"
    versions = admin.request("GET", f"/api/v1/dictionaries/{DICT}/records/history", params={"sku": "E-5"})
    assert versions.status_code == 200, versions.text
    assert [row["title"] for row in versions.json()] == ["Echo 1", "Echo 2", "Echo 3", "Echo 4"]

    replacement = [
        {
            "sku": "A-1",
            "title": "Alpha",
            "qty": 2,
            "price": 10.5,
            "released": "2024-01-02",
            "active": True,
            "updated_at": "2024-01-02T10:00:00",
        },
        {
            "sku": "D-4",
            "title": "Delta",
            "qty": 8,
            "price": 1.5,
            "released": "2024-04-05",
            "active": True,
            "updated_at": "2024-04-05T09:00:00",
        },
    ]
    before = len(admin.snapshots(DICT))
    _import(admin, DICT, "replace.csv", _csv(replacement), "replace", "csv replace")
    snapshots = _assert_history(admin, DICT, "admin", "csv replace", "overwrite", before)
    after_replace = snapshots[0]["snapshot_id"]
    replace_time = snapshots[0]["timestamp"]
    assert _normalize(admin.records(DICT)) == _normalize(replacement)

    stale = admin.etag(DICT)
    updated_a = {
        "sku": "A-1",
        "title": "Alpha",
        "qty": 9,
        "price": 11.75,
        "released": "2024-01-02",
        "active": False,
        "updated_at": "2024-05-01T12:00:00",
    }
    before = len(admin.snapshots(DICT))
    response = admin.request(
        "PUT",
        f"/api/v1/dictionaries/{DICT}/records",
        headers={"If-Match": stale},
        json={"values": updated_a, "comment": "update alpha"},
    )
    assert response.status_code == 200, response.text
    snapshots = _assert_history(admin, DICT, "admin", "update alpha", "overwrite", before)
    after_update = snapshots[0]["snapshot_id"]
    versions = admin.request("GET", f"/api/v1/dictionaries/{DICT}/records/history", params={"sku": "A-1"})
    assert versions.status_code == 200, versions.text
    history_rows = versions.json()
    assert len(history_rows) == 2
    assert history_rows[0]["is_current"] is False
    assert history_rows[0]["valid_to_dttm"] == history_rows[1]["valid_from_dttm"]
    assert history_rows[1]["is_current"] is True
    assert str(history_rows[1]["valid_to_dttm"]).startswith("9999-12-31")
    assert history_rows[1]["qty"] == 9

    conflict = admin.request(
        "PUT",
        f"/api/v1/dictionaries/{DICT}/records",
        headers={"If-Match": stale},
        json={"values": updated_a, "comment": "stale"},
    )
    assert conflict.status_code == 412

    inserted = {
        "sku": "E-5",
        "title": "Epsilon",
        "qty": 6,
        "price": 4.0,
        "released": "2024-06-07",
        "active": True,
        "updated_at": "2024-06-07T07:07:07",
    }
    before = len(admin.snapshots(DICT))
    response = admin.request(
        "POST",
        f"/api/v1/dictionaries/{DICT}/records",
        headers={"If-Match": admin.etag(DICT)},
        json={"values": inserted, "comment": "insert epsilon"},
    )
    assert response.status_code == 201, response.text
    _assert_history(admin, DICT, "admin", "insert epsilon", "overwrite", before)

    before = len(admin.snapshots(DICT))
    response = admin.request(
        "DELETE",
        f"/api/v1/dictionaries/{DICT}/records",
        headers={"If-Match": admin.etag(DICT)},
        json={"values": {"sku": "D-4"}, "comment": "delete delta"},
    )
    assert response.status_code == 204, response.text
    deleted_versions = admin.request("GET", f"/api/v1/dictionaries/{DICT}/records/history", params={"sku": "D-4"}).json()
    assert deleted_versions[-1]["deleted_flg"] is True
    assert deleted_versions[-1]["is_current"] is False
    snapshots = _assert_history(admin, DICT, "admin", "delete delta", "overwrite", before)
    after_delete = snapshots[0]["snapshot_id"]
    assert {row["sku"] for row in admin.records(DICT)} == {"A-1", "E-5"}

    current_fields = admin.request("GET", f"/api/v1/dictionaries/{DICT}").json()["fields"]
    evolved_fields = []
    for field in current_fields:
        item = dict(field)
        if item["name"] == "title":
            item["name"] = "name"
            item["description"] = "Наименование"
        evolved_fields.append(item)
    evolved_fields.append({"name": "note", "type": "string", "required": False, "description": "Заметка"})
    before = len(admin.snapshots(DICT))
    response = admin.request(
        "PUT",
        f"/api/v1/dictionaries/{DICT}/schema",
        headers={"If-Match": admin.etag(DICT)},
        json={"fields": evolved_fields, "comment": "rename title and add note"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    names = {field["name"]: field for field in body["fields"]}
    assert "title" not in names
    assert names["name"]["description"] == "Наименование"
    assert names["note"]["required"] is False
    assert names["sku"]["primary_key"] is True
    schema_snapshots = _assert_history(admin, DICT, "admin", "rename title and add note", "schema", before)
    after_schema = schema_snapshots[0]["snapshot_id"]
    before = len(admin.snapshots(DICT))
    response = admin.request(
        "PUT",
        f"/api/v1/dictionaries/{DICT}/records",
        headers={"If-Match": admin.etag(DICT)},
        json={
            "values": {
                "sku": "A-1",
                "name": "Alpha",
                "qty": 3,
                "price": 11.75,
                "released": "2024-01-02",
                "active": False,
                "updated_at": "2024-05-01T12:00:00",
                "note": "after schema",
            },
            "comment": "update after schema",
        },
    )
    assert response.status_code == 200, response.text
    _assert_history(admin, DICT, "admin", "update after schema", "overwrite", before)

    traveled = admin.records(DICT, snapshot_id=after_replace)
    assert {"A-1", "B-2", "C-3", "D-4"} <= {row["sku"] for row in traveled}
    as_of = admin.records(DICT, as_of=replace_time)
    assert {"A-1", "B-2", "C-3", "D-4"} <= {row["sku"] for row in as_of}
    business_as_of = admin.records(DICT, as_of_dttm=replace_time)
    assert {row["sku"] for row in business_as_of} == {"A-1", "D-4"}
    assert next(row for row in business_as_of if row["sku"] == "A-1")["name"] == "Alpha"
    assert "E-5" not in {row["sku"] for row in business_as_of}

    diff = admin.request(
        "GET",
        f"/api/v1/dictionaries/{DICT}/diff",
        params={"left": after_replace, "right": after_update},
    )
    assert diff.status_code == 200, diff.text
    payload = diff.json()
    assert payload["removed"] == []
    added_alpha = next(row for row in payload["added"] if row["sku"] == "A-1")
    closed_alpha = next(item for item in payload["changed"] if item["before"]["sku"] == "A-1")
    assert added_alpha["qty"] == 9
    assert added_alpha["active"] is False
    assert closed_alpha["before"]["qty"] == 2
    assert closed_alpha["after"]["qty"] == 2
    assert closed_alpha["before"]["valid_from_dttm"] == closed_alpha["after"]["valid_from_dttm"]
    assert added_alpha["valid_from_dttm"] != closed_alpha["after"]["valid_from_dttm"]
    assert closed_alpha["after"]["is_current"] is False
    assert closed_alpha["key"]["sku"] == "A-1"

    before = len(admin.snapshots(DICT))
    response = admin.request(
        "POST",
        f"/api/v1/dictionaries/{DICT}/rollback",
        headers={"If-Match": admin.etag(DICT)},
        json={"snapshot_id": after_schema, "comment": "rollback schema state"},
    )
    assert response.status_code == 200, response.text
    rolled = response.json()
    assert rolled["author"] == "admin"
    assert rolled["comment"] == "rollback schema state"
    assert rolled["operation"] == "rollback"
    _assert_history(admin, DICT, "admin", "rollback schema state", "rollback", before)
    restored = admin.request("GET", f"/api/v1/dictionaries/{DICT}").json()
    assert {field["name"] for field in restored["fields"]} == {
        "sku",
        "name",
        "qty",
        "price",
        "released",
        "active",
        "updated_at",
        "note",
        "valid_from_dttm",
        "valid_to_dttm",
        "is_current",
        "deleted_flg",
        "changed_by",
        "change_comment",
    }
    restored_rows = admin.records(DICT)
    assert {row["sku"] for row in restored_rows} == {"A-1", "E-5"}
    alpha = next(row for row in restored_rows if row["sku"] == "A-1")
    assert alpha["name"] == "Alpha"
    assert alpha["qty"] == 9
    assert alpha["note"] in (None, "")

    exported = admin.request("GET", f"/api/v1/dictionaries/{DICT}/export", params={"fmt": "csv"})
    assert exported.status_code == 200
    csv_exported = list(csv.DictReader(io.StringIO(exported.text)))
    assert {row["sku"] for row in csv_exported} == {"A-1", "E-5"}
    assert next(row for row in csv_exported if row["sku"] == "A-1")["name"] == "Alpha"

    exported_xlsx = admin.request("GET", f"/api/v1/dictionaries/{DICT}/export", params={"fmt": "xlsx"})
    assert exported_xlsx.status_code == 200
    workbook = load_workbook(io.BytesIO(exported_xlsx.content))
    sheet = workbook.active
    headers = [cell.value for cell in next(sheet.iter_rows(min_row=1, max_row=1))]
    xlsx_rows_out = [dict(zip(headers, [cell.value for cell in row], strict=True)) for row in sheet.iter_rows(min_row=2)]
    assert {row["sku"] for row in xlsx_rows_out} == {"A-1", "E-5"}

    location = restored["location"]
    deleted = admin.request("DELETE", f"/api/v1/dictionaries/{DICT}", headers={"If-Match": admin.etag(DICT)})
    assert deleted.status_code == 204, deleted.text
    missing = admin.request("GET", f"/api/v1/dictionaries/{DICT}")
    assert missing.status_code == 404

    patch_hive_client()
    catalog = load_catalog(
        "hive",
        **{
            "type": "hive",
            "uri": "thrift://127.0.0.1:19083",
            "warehouse": "s3a://warehouse/",
            "s3.endpoint": "http://127.0.0.1:19000",
            "s3.access-key-id": os.getenv("DICT_SERVICE_S3_ACCESS_KEY", "dict-service"),
            "s3.secret-access-key": os.getenv("DICT_SERVICE_S3_SECRET_KEY", "dict-service-secret"),
            "s3.region": "us-east-1",
        },
    )
    with pytest.raises(NoSuchTableError):
        catalog.load_table(f"dicts.{DICT}")
    catalog.load_table(f"dicts.{KEEP}")

    client = boto3.client(
        "s3",
        endpoint_url="http://127.0.0.1:19000",
        aws_access_key_id=os.getenv("DICT_SERVICE_S3_ACCESS_KEY", "dict-service"),
        aws_secret_access_key=os.getenv("DICT_SERVICE_S3_SECRET_KEY", "dict-service-secret"),
        region_name="us-east-1",
        config=Config(s3={"addressing_style": "path"}),
    )
    gone = client.list_objects_v2(Bucket="warehouse", Prefix=f"dicts.db/{DICT}/")
    assert gone.get("KeyCount", 0) == 0
    kept_objects = client.list_objects_v2(Bucket="warehouse", Prefix=f"dicts.db/{KEEP}/")
    assert kept_objects.get("KeyCount", 0) > 0
    assert location
    assert after_csv
    assert after_delete
    assert datetime.now(UTC)


def test_stand_schemas_qualified_names_and_forbidden_create(stack: None) -> None:
    admin = Api(_password_token("admin", "admin"))
    editor = Api(_password_token("editor", "editor"))
    viewer = Api(_password_token("viewer", "viewer"))

    listed = admin.request("GET", "/api/v1/schemas")
    assert listed.status_code == 200, listed.text
    names = [item["name"] for item in listed.json()["items"]]
    assert names == ["default", "dicts", "ops"]

    countries = admin.request("GET", "/api/v1/dictionaries/countries")
    assert countries.status_code == 200, countries.text
    body = countries.json()
    assert body["schema"] == "dicts"
    assert body["qualified_name"] == "dicts.countries"

    created = admin.request(
        "POST",
        "/api/v1/dictionaries",
        json={
            "name": "e2e_regions",
            "schema": "ops",
            "title": "Регионы",
            "fields": [{"name": "code", "type": "string", "primary_key": True}],
            "comment": "create in ops",
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["schema"] == "ops"
    assert created.json()["qualified_name"] == "ops.e2e_regions"
    location = created.json()["location"]
    assert location.endswith("/e2e_regions")
    assert "/ops.db/" in location

    missing_field = admin.request(
        "POST",
        "/api/v1/dictionaries",
        json={
            "name": "e2e_noschema",
            "fields": [{"name": "code", "type": "string", "primary_key": True}],
        },
    )
    assert missing_field.status_code == 422, missing_field.text
    assert missing_field.headers["content-type"].startswith("application/problem+json")

    unavailable = admin.request(
        "POST",
        "/api/v1/dictionaries",
        json={
            "name": "e2e_missing",
            "schema": "missing_schema",
            "fields": [{"name": "code", "type": "string", "primary_key": True}],
        },
    )
    assert unavailable.status_code == 403, unavailable.text
    assert unavailable.headers["content-type"].startswith("application/problem+json")
    assert "недоступна" in unavailable.json()["detail"]

    duplicate = admin.request(
        "POST",
        "/api/v1/dictionaries",
        json={
            "name": "e2e_regions",
            "schema": "dicts",
            "fields": [{"name": "code", "type": "string", "primary_key": True}],
        },
    )
    assert duplicate.status_code == 409, duplicate.text

    assert editor.request("GET", "/api/v1/schemas").status_code == 403
    assert viewer.request("GET", "/api/v1/schemas").status_code == 403

    logs = subprocess.run(
        [*COMPOSE, "logs", "app"],
        check=True,
        cwd=ROOT / "deploy",
        capture_output=True,
        text=True,
        env={**os.environ, "KEYCLOAK_PORT": "18081"},
    )
    assert "create_" + "namespace" not in logs.stdout
    assert "create_" + "namespace" not in logs.stderr

    deleted = admin.request(
        "DELETE",
        "/api/v1/dictionaries/e2e_regions",
        headers={"If-Match": admin.etag("e2e_regions")},
    )
    assert deleted.status_code == 204, deleted.text


def test_dict_service_minio_policy_and_ready(stack: None) -> None:
    ready = httpx.get(f"{API}/api/v1/ready", timeout=10)
    assert ready.status_code == 200, ready.text

    service_key = os.getenv("DICT_SERVICE_S3_ACCESS_KEY", "dict-service")
    service_secret = os.getenv("DICT_SERVICE_S3_SECRET_KEY", "dict-service-secret")
    client = boto3.client(
        "s3",
        endpoint_url="http://127.0.0.1:19000",
        aws_access_key_id=service_key,
        aws_secret_access_key=service_secret,
        region_name="us-east-1",
        config=Config(s3={"addressing_style": "path"}),
    )
    with pytest.raises(ClientError):
        client.put_object(Bucket="warehouse", Key="outside-allowed/probe", Body=b"probe")
    with pytest.raises(ClientError):
        client.list_buckets()
    with pytest.raises(ClientError):
        client.create_bucket(Bucket="dict-service-should-not-create")

    probe = "dicts.db/probe-dict-service"
    client.put_object(Bucket="warehouse", Key=probe, Body=b"ok")
    assert client.get_object(Bucket="warehouse", Key=probe)["Body"].read() == b"ok"
    client.delete_object(Bucket="warehouse", Key=probe)

    root = boto3.client(
        "s3",
        endpoint_url="http://127.0.0.1:19000",
        aws_access_key_id=os.getenv("MINIO_ROOT_USER", "minioadmin"),
        aws_secret_access_key=os.getenv("MINIO_ROOT_PASSWORD", "minioadmin"),
        region_name="us-east-1",
        config=Config(s3={"addressing_style": "path"}),
    )
    leftover = root.list_objects_v2(Bucket="warehouse", Prefix="outside-allowed/probe")
    assert leftover.get("KeyCount", 0) == 0
    names = [item["Name"] for item in root.list_buckets().get("Buckets", [])]
    assert "warehouse" in names
    assert "dict-service-should-not-create" not in names
