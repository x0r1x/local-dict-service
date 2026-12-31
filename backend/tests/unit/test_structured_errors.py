from __future__ import annotations

import json
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook
from test_allowed_schemas import FakeCatalog, FakeTable, _store, _StringType

from dict_service.application.services import DictionaryService
from dict_service.config import Settings
from dict_service.domain.errors import ValidationError
from dict_service.domain.models import Dictionary, FieldSchema, FieldType
from dict_service.domain.scd.scd1.strategy import Scd1Strategy
from dict_service.domain.validation import assert_unique, validate_schema_evolution
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.iceberg import IcebergDictionaryStore, _key_filter
from dict_service.infrastructure.impala import ImpalaQueryEngine
from dict_service.infrastructure.keycloak import FakeTokenValidator
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine
from dict_service.main import create_app

ADMIN = {"Authorization": "Bearer admin-token"}
REPO = Path(__file__).resolve().parents[3]
ITEM_FIELDS = [
    {"name": "code", "type": "string", "primary_key": True, "required": True},
    {"name": "qty", "type": "int", "required": True},
    {"name": "title", "type": "string", "unique": True},
    {"name": "note", "type": "string"},
]
PRODUCT_FIELDS = [
    {"name": "sku", "type": "string", "primary_key": True, "required": True},
    {"name": "title", "type": "string", "required": True},
]


def make_client(
    store: InMemoryDictionaryStore | IcebergDictionaryStore | None = None,
    *,
    timezone: str = "Europe/Moscow",
    files: TabularFileAdapter | None = None,
    engine=None,
) -> tuple[TestClient, InMemoryDictionaryStore | IcebergDictionaryStore]:
    store = store or InMemoryDictionaryStore(schemas=["dicts"])
    files = files or TabularFileAdapter()
    service = DictionaryService(store, store, engine or NoOpQueryEngine(), files, files, business_timezone=timezone)
    validator = FakeTokenValidator({"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}})
    client = TestClient(create_app(dictionary_service=service, identity_provider=validator), raise_server_exceptions=False)
    return client, store


def etag(client: TestClient, name: str) -> str:
    return client.get(f"/api/v1/dictionaries/{name}", headers=ADMIN).headers["etag"]


def create_items(client: TestClient, name: str = "items") -> None:
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": name, "schema": "dicts", "historized": False, "fields": ITEM_FIELDS},
    )
    assert created.status_code == 201


def create_products(client: TestClient, name: str = "products") -> None:
    created = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": name, "schema": "dicts", "historized": True, "fields": PRODUCT_FIELDS},
    )
    assert created.status_code == 201


def insert_item(client: TestClient, values: dict, name: str = "items") -> None:
    response = client.post(
        f"/api/v1/dictionaries/{name}/records",
        headers={**ADMIN, "If-Match": etag(client, name)},
        json={"values": values},
    )
    assert response.status_code == 201


def insert_product(client: TestClient, values: dict, effective_at: str, name: str = "products") -> None:
    response = client.post(
        f"/api/v1/dictionaries/{name}/records",
        headers={**ADMIN, "If-Match": etag(client, name)},
        json={"values": values, "effective_at": effective_at},
    )
    assert response.status_code == 201


def assert_problem(response, *, status: int, detail: str) -> dict:
    assert response.status_code == status
    assert response.headers["content-type"].startswith("application/problem+json")
    payload = response.json()
    assert payload["status"] == status
    assert payload["detail"] == detail
    return payload


def assert_structured_errors(payload: dict, *, code: str, field: str | None, msg: str | None = None) -> dict:
    errors = payload["errors"]
    assert isinstance(errors, list) and errors
    for item in errors:
        assert set(item) >= {"field", "code", "msg"}
        assert "loc" not in item
        assert isinstance(item["code"], str) and item["code"]
        assert isinstance(item["msg"], str) and item["msg"]
        assert item["field"] is None or isinstance(item["field"], str)
    match = next(item for item in errors if item["code"] == code)
    assert match["field"] == field
    if msg is not None:
        assert match["msg"] == msg
    if "details" in payload:
        assert payload["details"] is None or isinstance(payload["details"], dict)
    return match


def schema_fields(client: TestClient, name: str) -> list[dict]:
    return client.get(f"/api/v1/dictionaries/{name}", headers=ADMIN).json()["fields"]


def put_schema(client: TestClient, name: str, fields: list[dict]):
    return client.put(
        f"/api/v1/dictionaries/{name}/schema",
        headers={**ADMIN, "If-Match": etag(client, name)},
        json={"fields": fields},
    )


def iceberg_client(monkeypatch, table: FakeTable | None = None) -> tuple[TestClient, IcebergDictionaryStore, FakeTable]:
    catalog = FakeCatalog(["dicts"])
    table = table or FakeTable("dicts", "countries")
    catalog.tables["dicts.countries"] = table
    store = _store(monkeypatch, catalog)
    client, _ = make_client(store)
    return client, store, table


def test_import_validate_success_body_stays_import_validation_out() -> None:
    client, _ = make_client()
    create_items(client)
    response = client.post(
        "/api/v1/dictionaries/items/import/validate",
        headers=ADMIN,
        files={"file": ("a.csv", b"code,qty\nA,abc\n", "text/csv")},
        data={"mapping": json.dumps({"code": "code", "qty": "qty"}), "mode": "append"},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["valid"] is False
    assert payload["errors"][0]["row"] == 1
    assert payload["errors"][0]["message"] == "Поле qty: введите целое число"
    assert "details" in payload["errors"][0]


def test_frontend_error_parsing_reads_structured_contract() -> None:
    record_errors = (REPO / "frontend/src/features/records/recordErrors.ts").read_text()
    client_ts = (REPO / "frontend/src/shared/api/client.ts").read_text()
    matrix = (REPO / "docs/ui-test-matrix.md").read_text()
    api_error = (REPO / "frontend/src/shared/api/apiError.ts").read_text()
    assert "const REQUIRED = /^Поле (\\S+) обязательно$/;" not in record_errors
    assert "const TYPED = /^Поле (\\S+):/;" not in record_errors
    assert "body.errors.errors" not in client_ts
    assert "details.errors" in client_ts
    assert "ApiFieldError[] | null" in api_error
    assert "Ошибка backend" in matrix


def test_openapi_problem_errors_are_a_list() -> None:
    client, _ = make_client()
    live = client.get("/api/v1/openapi.json").json()
    stored = json.loads((REPO / "docs/openapi.json").read_text())
    for spec in (live, stored):
        problem = spec["paths"]["/api/v1/dictionaries"]["post"]["responses"]["422"]["content"]["application/problem+json"]["schema"]
        errors = problem.get("properties", {}).get("errors", {})
        assert errors.get("type") == "array"
        item = errors.get("items", {})
        assert set(item.get("required", [])) >= {"field", "code", "msg"} or set(item.get("properties", {})) >= {
            "field",
            "code",
            "msg",
        }
        details = problem.get("properties", {}).get("details", {})
        assert details.get("nullable") is True or "null" in details.get("type", []) or details.get("anyOf")


def test_api_md_describes_structured_errors_and_details() -> None:
    text = (REPO / "docs/api.md").read_text()
    assert "errors" in text
    assert "{field, code, msg}" in text or "`field`" in text and "`code`" in text and "`msg`" in text
    assert "details" in text


def test_pydantic_body_error_uses_field_code_msg() -> None:
    client, _ = make_client()
    response = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={"name": "countries", "fields": [{"name": "code", "type": "string", "primary_key": True}]},
    )
    payload = assert_problem(response, status=422, detail="Request validation failed")
    match = assert_structured_errors(payload, code="missing", field="schema", msg="Field required")
    assert "loc" not in match
    assert payload.get("details") is None


def test_required_missing_and_empty_keep_detail() -> None:
    client, _ = make_client()
    create_items(client)
    missing = client.post(
        "/api/v1/dictionaries/items/records",
        headers={**ADMIN, "If-Match": etag(client, "items")},
        json={"values": {"code": "A"}},
    )
    payload = assert_problem(missing, status=422, detail="Поле qty обязательно")
    assert_structured_errors(payload, code="required", field="qty", msg="Поле qty обязательно")
    empty = client.post(
        "/api/v1/dictionaries/items/records",
        headers={**ADMIN, "If-Match": etag(client, "items")},
        json={"values": {"code": "A", "qty": ""}},
    )
    payload = assert_problem(empty, status=422, detail="Поле qty обязательно")
    assert_structured_errors(payload, code="required", field="qty")


def test_max_length_keeps_detail() -> None:
    client, _ = make_client()
    create_items(client)
    response = client.post(
        "/api/v1/dictionaries/items/records",
        headers={**ADMIN, "If-Match": etag(client, "items")},
        json={"values": {"code": "A", "qty": 1, "note": "x" * 1001}},
    )
    payload = assert_problem(response, status=422, detail="Поле note: длина больше 1000 символов")
    assert_structured_errors(payload, code="max_length", field="note")


def test_invalid_type_qty_abc() -> None:
    client, _ = make_client()
    create_items(client)
    response = client.post(
        "/api/v1/dictionaries/items/records",
        headers={**ADMIN, "If-Match": etag(client, "items")},
        json={"values": {"code": "A", "qty": "abc"}},
    )
    payload = assert_problem(response, status=422, detail="Поле qty: введите целое число")
    assert_structured_errors(payload, code="invalid_type", field="qty", msg="Поле qty: введите целое число")


def test_unsupported_type_on_stored_field() -> None:
    client, store = make_client()
    create_items(client)
    current_etag = etag(client, "items")
    mutated = []
    for field in store.tables["items"].fields:
        if field.name == "note":
            weird = FieldSchema(
                field.name,
                FieldType.STRING,
                required=field.required,
                primary_key=field.primary_key,
                unique=field.unique,
                description=field.description,
                field_id=field.field_id,
                system=field.system,
            )
            object.__setattr__(weird, "type", "weird")
            mutated.append(weird)
        else:
            mutated.append(field)
    store.tables["items"].fields = mutated
    response = client.post(
        "/api/v1/dictionaries/items/records",
        headers={**ADMIN, "If-Match": current_etag},
        json={"values": {"code": "A", "qty": 1, "note": "x"}},
    )
    payload = assert_problem(response, status=422, detail="Поле note: введите корректное значение")
    assert_structured_errors(payload, code="unsupported_type", field="note")


def test_unknown_record_field_keeps_details_fields() -> None:
    client, _ = make_client()
    create_items(client)
    response = client.post(
        "/api/v1/dictionaries/items/records",
        headers={**ADMIN, "If-Match": etag(client, "items")},
        json={"values": {"code": "A", "qty": 1, "extra": "x"}},
    )
    payload = assert_problem(response, status=422, detail="Неизвестные поля")
    assert_structured_errors(payload, code="unknown_field", field="extra")
    assert payload["details"] == {"fields": ["extra"]}


def test_unique_value_keeps_detail() -> None:
    client, _ = make_client()
    create_items(client)
    insert_item(client, {"code": "A", "qty": 1, "title": "One"})
    response = client.post(
        "/api/v1/dictionaries/items/records",
        headers={**ADMIN, "If-Match": etag(client, "items")},
        json={"values": {"code": "B", "qty": 2, "title": "One"}},
    )
    payload = assert_problem(response, status=422, detail="Значение поля title должно быть уникальным")
    assert_structured_errors(payload, code="unique", field="title")


def test_duplicate_primary_key_keeps_current_detail() -> None:
    client, _ = make_client()
    create_products(client)
    insert_product(client, {"sku": "A-1", "title": "Alpha"}, "2024-06-09T09:00:00Z")
    response = client.post(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag(client, "products")},
        json={"values": {"sku": "A-1", "title": "Beta"}, "effective_at": "2024-06-10T09:00:00Z"},
    )
    payload = assert_problem(response, status=422, detail="Значение поля sku должно быть уникальным")
    errors = payload["errors"]
    assert isinstance(errors, list) and errors
    codes = {item["code"] for item in errors}
    assert "duplicate_key" in codes or "unique" in codes
    client_app, _ = make_client()

    @client_app.app.get("/__step5/duplicate-key")
    def duplicate_key_raise() -> None:
        bare = Dictionary(
            name="products",
            title="",
            description="",
            fields=[FieldSchema("sku", FieldType.STRING, primary_key=False, required=True, unique=False)],
        )
        assert_unique(bare, [{"sku": "A-1"}], {"sku": "B-2"})

    duplicate = client_app.get("/__step5/duplicate-key")
    dup_payload = assert_problem(duplicate, status=422, detail="Запись с таким первичным ключом уже существует")
    assert_structured_errors(dup_payload, code="duplicate_key", field=None)


def test_missing_key_and_no_primary_key_on_lookup() -> None:
    client, store = make_client()
    create_items(client)
    missing = client.get("/api/v1/dictionaries/items/records/lookup", headers=ADMIN)
    payload = assert_problem(missing, status=422, detail="Не задан ключ code")
    assert_structured_errors(payload, code="missing_key", field="code")
    store.tables["nopk"] = Dictionary(
        name="nopk",
        title="x",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, required=True, primary_key=False, field_id=1)],
        current_snapshot_id=1,
        record_count=0,
        schema="dicts",
    )
    store.rows["nopk"] = []
    nopk = client.get("/api/v1/dictionaries/nopk/records/lookup?code=A", headers=ADMIN)
    payload = assert_problem(nopk, status=422, detail="У справочника нет первичного ключа")
    assert_structured_errors(payload, code="no_primary_key", field=None)


def test_iceberg_key_filter_missing_and_no_primary_key() -> None:
    dictionary = Dictionary(
        name="countries",
        title="",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, primary_key=True, required=True)],
    )
    with pytest.raises(ValidationError) as missing:
        _key_filter(dictionary, {})
    assert missing.value.message == "Не задан ключ code"
    bare = Dictionary(
        name="countries",
        title="",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, primary_key=False)],
    )
    with pytest.raises(ValidationError) as nopk:
        _key_filter(bare, {"code": "RU"})
    assert nopk.value.message == "У справочника нет первичного ключа"
    client, _ = make_client()
    app = client.app

    @app.get("/__step5/iceberg-missing-key")
    def iceberg_missing_key() -> None:
        _key_filter(dictionary, {})

    @app.get("/__step5/iceberg-no-pk")
    def iceberg_no_pk() -> None:
        _key_filter(bare, {"code": "RU"})

    missing_response = client.get("/__step5/iceberg-missing-key")
    payload = assert_problem(missing_response, status=422, detail="Не задан ключ code")
    assert_structured_errors(payload, code="missing_key", field="code")
    nopk_response = client.get("/__step5/iceberg-no-pk")
    payload = assert_problem(nopk_response, status=422, detail="У справочника нет первичного ключа")
    assert_structured_errors(payload, code="no_primary_key", field=None)


@pytest.mark.parametrize(
    ("body", "detail", "code", "field"),
    [
        (
            {"name": "1bad", "schema": "dicts", "fields": [{"name": "code", "type": "string", "primary_key": True}]},
            "Имя таблицы должно начинаться с буквы и содержать только латиницу, цифры и _",
            "invalid_table_name",
            None,
        ),
        (
            {"name": "countries", "schema": "dicts", "fields": [{"name": "bad-name", "type": "string", "primary_key": True}]},
            "Некорректное имя поля: bad-name",
            "invalid_field_name",
            "bad-name",
        ),
        (
            {"name": "countries", "schema": "dicts", "fields": []},
            "Схема должна содержать хотя бы одно поле",
            "empty_schema",
            None,
        ),
        (
            {
                "name": "countries",
                "schema": "dicts",
                "fields": [
                    {"name": "code", "type": "string", "primary_key": True},
                    {"name": "code", "type": "string"},
                ],
            },
            "Поле code указано дважды",
            "duplicate_field",
            "code",
        ),
        (
            {"name": "countries", "schema": "dicts", "fields": [{"name": "code", "type": "string"}]},
            "Нужно указать хотя бы одно поле первичного ключа",
            "missing_primary_key_field",
            None,
        ),
        (
            {
                "name": "countries",
                "schema": "dicts",
                "historized": True,
                "validity_preset": "custom",
                "fields": [{"name": "code", "type": "string", "primary_key": True}],
            },
            "Для custom нужно задать имена колонок начала и окончания",
            "missing_interval_columns",
            None,
        ),
        (
            {
                "name": "countries",
                "schema": "dicts",
                "historized": True,
                "validity_preset": "weird",
                "fields": [{"name": "code", "type": "string", "primary_key": True}],
            },
            "Пресет интервала должен быть valid, start_end или custom",
            "invalid_validity_preset",
            None,
        ),
        (
            {
                "name": "countries",
                "schema": "dicts",
                "historized": True,
                "validity_preset": "custom",
                "valid_from_column": "same_col",
                "valid_to_column": "same_col",
                "fields": [{"name": "code", "type": "string", "primary_key": True}],
            },
            "Колонки начала и окончания интервала должны различаться",
            "interval_columns_equal",
            None,
        ),
    ],
)
def test_create_dictionary_validation_codes(body: dict, detail: str, code: str, field: str | None) -> None:
    client, _ = make_client()
    response = client.post("/api/v1/dictionaries", headers=ADMIN, json=body)
    payload = assert_problem(response, status=422, detail=detail)
    assert_structured_errors(payload, code=code, field=field, msg=detail)


def test_scd2_column_conflict_keeps_details_fields() -> None:
    client, _ = make_client()
    response = client.post(
        "/api/v1/dictionaries",
        headers=ADMIN,
        json={
            "name": "countries",
            "schema": "dicts",
            "historized": True,
            "fields": [
                {"name": "code", "type": "string", "primary_key": True},
                {"name": "valid_from_dttm", "type": "string"},
            ],
        },
    )
    payload = assert_problem(response, status=422, detail="Имена системных колонок SCD2 заняты")
    assert_structured_errors(payload, code="scd2_column_conflict", field="valid_from_dttm")
    assert payload["details"] == {"fields": ["valid_from_dttm"]}


def test_schema_evolution_codes_keep_detail() -> None:
    client, _ = make_client()
    create_products(client)
    fields = schema_fields(client, "products")
    added = [
        {
            "name": field["name"],
            "type": field["type"],
            "required": field["required"],
            "primary_key": field["primary_key"],
            "unique": field["unique"],
            "description": field["description"],
            "field_id": field["field_id"],
            "system": field["system"],
        }
        for field in fields
    ]
    added.append({"name": "extra", "type": "string", "required": True, "primary_key": False})
    payload = assert_problem(
        put_schema(client, "products", added),
        status=422,
        detail="Новое поле extra должно быть необязательным и не может сразу стать первичным ключом",
    )
    assert_structured_errors(payload, code="schema_new_field", field="extra")

    changed = [
        {
            "name": field["name"],
            "type": "int" if field["name"] == "title" else field["type"],
            "required": field["required"],
            "primary_key": field["primary_key"],
            "unique": field["unique"],
            "description": field["description"],
            "field_id": field["field_id"],
            "system": field["system"],
        }
        for field in fields
    ]
    payload = assert_problem(
        put_schema(client, "products", changed),
        status=422,
        detail="Нельзя изменить тип поля title с string на int",
    )
    assert_structured_errors(payload, code="schema_type_change", field="title")

    dropped = [
        {
            "name": field["name"],
            "type": field["type"],
            "required": field["required"],
            "primary_key": False,
            "unique": field["unique"],
            "description": field["description"],
            "field_id": field["field_id"],
            "system": field["system"],
        }
        for field in fields
    ]
    payload = assert_problem(
        put_schema(client, "products", dropped),
        status=422,
        detail="Нужно указать хотя бы одно поле первичного ключа",
    )
    assert_structured_errors(payload, code="missing_primary_key_field", field=None)

    payload = assert_problem(put_schema(client, "products", []), status=422, detail="Схема должна содержать хотя бы одно поле")
    assert_structured_errors(payload, code="empty_schema", field=None)


def test_schema_pk_required_raise_site() -> None:
    current = [FieldSchema("code", FieldType.STRING, primary_key=True, required=True, field_id=1)]
    updated = [FieldSchema("code", FieldType.STRING, primary_key=True, required=False, field_id=1)]
    with pytest.raises(ValidationError) as caught:
        validate_schema_evolution(current, updated)
    assert caught.value.message == "Поле первичного ключа code должно быть обязательным"
    client, _ = make_client()

    @client.app.get("/__step5/schema-pk-required")
    def schema_pk_required() -> None:
        validate_schema_evolution(current, updated)

    response = client.get("/__step5/schema-pk-required")
    payload = assert_problem(response, status=422, detail="Поле первичного ключа code должно быть обязательным")
    assert_structured_errors(payload, code="schema_pk_required", field="code")


def test_schema_required_empty_values() -> None:
    client, _ = make_client()
    create_items(client)
    insert_item(client, {"code": "A", "qty": 1})
    fields = [
        {
            "name": field["name"],
            "type": field["type"],
            "required": True if field["name"] == "note" else field["required"],
            "primary_key": field["primary_key"],
            "unique": field["unique"],
            "description": field["description"],
            "field_id": field["field_id"],
        }
        for field in schema_fields(client, "items")
    ]
    payload = assert_problem(put_schema(client, "items", fields), status=422, detail="Поле note содержит пустые значения")
    assert_structured_errors(payload, code="schema_required", field="note")


def test_query_validation_codes() -> None:
    client, _ = make_client()
    create_items(client)
    insert_item(client, {"code": "A", "qty": 1, "title": "One"})
    cases = [
        ("/api/v1/dictionaries/items/records?filter_field=nope&filter_value=x", "Неизвестное поле фильтра", "unknown_filter_field", "nope"),
        ("/api/v1/dictionaries/items/records?sort_by=nope", "Неизвестное поле сортировки nope", "unknown_sort_field", "nope"),
        ("/api/v1/dictionaries/items/records?sort_dir=up", "sort_dir должен быть asc или desc", "invalid_sort_dir", None),
        (
            "/api/v1/dictionaries/items/records?as_of_date=2024-06-10&as_of_dttm=2024-06-10T10:00:00Z",
            "Укажите либо as_of_date, либо as_of_dttm",
            "conflicting_as_of",
            None,
        ),
        (
            "/api/v1/dictionaries/items/records/history?code=A&granularity=week",
            "granularity должен быть version или day",
            "invalid_granularity",
            None,
        ),
        (
            "/api/v1/dictionaries/items/records?as_of_dttm=2024-06-10T10:00:00",
            "Момент времени должен содержать часовой пояс, например 2024-06-10T10:00:00Z",
            "timezone_required",
            None,
        ),
        (
            "/api/v1/dictionaries/items/records?as_of=2024-06-10T10:00:00",
            "Момент времени должен содержать часовой пояс, например 2024-06-10T10:00:00Z",
            "timezone_required",
            None,
        ),
    ]
    for path, detail, code, field in cases:
        payload = assert_problem(client.get(path, headers=ADMIN), status=422, detail=detail)
        assert_structured_errors(payload, code=code, field=field, msg=detail)
        if code == "unknown_filter_field":
            assert payload["details"] == {"fields": ["nope"]}


def test_unknown_timezone_keeps_details() -> None:
    client, _ = make_client(timezone="Not/AZone")
    create_products(client)
    response = client.get("/api/v1/dictionaries/products/records?as_of_date=2024-06-10", headers=ADMIN)
    payload = assert_problem(response, status=422, detail="Неизвестный часовой пояс бизнес-даты")
    assert_structured_errors(payload, code="unknown_timezone", field=None)
    assert payload["details"] == {"timezone": "Not/AZone"}


def test_import_commit_keeps_row_details_and_structured_errors() -> None:
    client, _ = make_client()
    create_items(client)
    response = client.post(
        "/api/v1/dictionaries/items/import/commit",
        headers={**ADMIN, "If-Match": etag(client, "items")},
        files={"file": ("a.csv", b"code,qty\nA,abc\n", "text/csv")},
        data={"mapping": json.dumps({"code": "code", "qty": "qty"}), "mode": "append", "comment": "x"},
    )
    payload = assert_problem(response, status=422, detail="Импорт содержит ошибки")
    assert isinstance(payload["errors"], list) and payload["errors"]
    assert payload["details"]["errors"] == [
        {"row": 1, "message": "Поле qty: введите целое число", "details": {}},
    ]
    row_error = next(item for item in payload["errors"] if item["code"] == "import_row")
    assert row_error["field"] is None
    assert row_error["msg"] == "Поле qty: введите целое число"
    assert any(item["code"] == "import_invalid" for item in payload["errors"]) or all(
        item["code"] == "import_row" for item in payload["errors"]
    )


def test_import_row_keeps_object_details_and_adds_structured_errors() -> None:
    client, _ = make_client()
    create_products(client)
    response = client.post(
        "/api/v1/dictionaries/products/import/validate",
        headers=ADMIN,
        files={"file": ("a.csv", b"sku,title\nA-1,One\nA-1,Two\n", "text/csv")},
        data={"mapping": json.dumps({"sku": "sku", "title": "title"}), "mode": "append"},
    )
    assert response.status_code == 200
    row = response.json()["errors"][0]
    assert row["message"] == "Файл содержит повторяющийся первичный ключ"
    assert row["details"]["row"] == 2
    commit = client.post(
        "/api/v1/dictionaries/products/import/commit",
        headers={**ADMIN, "If-Match": etag(client, "products")},
        files={"file": ("a.csv", b"sku,title\nA-1,One\nA-1,Two\n", "text/csv")},
        data={
            "mapping": json.dumps({"sku": "sku", "title": "title"}),
            "mode": "append",
            "comment": "x",
            "effective_at": "2024-06-11T09:00:00Z",
        },
    )
    payload = assert_problem(commit, status=422, detail="Импорт содержит ошибки")
    assert isinstance(payload.get("details"), dict)
    stored = payload["details"]["errors"][0]
    assert stored["details"]["row"] == 2
    assert stored["message"] == "Файл содержит повторяющийся первичный ключ"
    assert isinstance(payload["errors"], list)


@pytest.mark.parametrize(
    ("mode_client", "path_suffix", "historized"),
    [("items", "commit", False), ("products", "commit", True)],
)
def test_invalid_import_mode(mode_client: str, path_suffix: str, historized: bool) -> None:
    client, _ = make_client()
    if historized:
        create_products(client)
        mapping = {"sku": "sku", "title": "title"}
        content = b"sku,title\nZ-1,Zed\n"
        extra = {"effective_at": "2024-06-11T09:00:00Z"}
    else:
        create_items(client)
        mapping = {"code": "code", "qty": "qty"}
        content = b"code,qty\nC,1\n"
        extra = {}
    response = client.post(
        f"/api/v1/dictionaries/{mode_client}/import/{path_suffix}",
        headers={**ADMIN, "If-Match": etag(client, mode_client)},
        files={"file": ("a.csv", content, "text/csv")},
        data={"mapping": json.dumps(mapping), "mode": "merge", "comment": "x", **extra},
    )
    payload = assert_problem(response, status=422, detail="Режим импорта должен быть append или replace")
    assert_structured_errors(payload, code="invalid_import_mode", field=None)


def test_mapping_and_file_validation_codes() -> None:
    client, _ = make_client()
    create_items(client)
    mapping_json = client.post(
        "/api/v1/dictionaries/items/import/validate",
        headers=ADMIN,
        files={"file": ("a.csv", b"code,qty\nA,1\n", "text/csv")},
        data={"mapping": "not-json", "mode": "append"},
    )
    payload = assert_problem(mapping_json, status=422, detail="mapping должен быть JSON-объектом")
    assert_structured_errors(payload, code="invalid_mapping", field=None)
    mapping_types = client.post(
        "/api/v1/dictionaries/items/import/validate",
        headers=ADMIN,
        files={"file": ("a.csv", b"code,qty\nA,1\n", "text/csv")},
        data={"mapping": json.dumps({"code": 1}), "mode": "append"},
    )
    payload = assert_problem(mapping_types, status=422, detail="mapping должен быть объектом строк")
    assert_structured_errors(payload, code="invalid_mapping", field=None)

    too_large = client.post(
        "/api/v1/dictionaries/items/import/preview",
        headers=ADMIN,
        files={"file": ("a.csv", b"x" * 5_000_001, "text/csv")},
    )
    payload = assert_problem(too_large, status=422, detail="Файл превышает допустимый размер")
    assert_structured_errors(payload, code="file_too_large", field=None)

    unsupported = client.post(
        "/api/v1/dictionaries/items/import/preview",
        headers=ADMIN,
        files={"file": ("a.txt", b"hello", "text/plain")},
    )
    payload = assert_problem(unsupported, status=422, detail="Поддерживаются только файлы CSV и XLSX")
    assert_structured_errors(payload, code="unsupported_file_type", field=None)

    corrupt = client.post(
        "/api/v1/dictionaries/items/import/preview",
        headers=ADMIN,
        files={"file": ("a.xlsx", b"not-a-zip", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    payload = assert_problem(corrupt, status=422, detail="Файл XLSX повреждён")
    assert_structured_errors(payload, code="xlsx_corrupt", field=None)

    many = BytesIO()
    with ZipFile(many, "w") as archive:
        for index in range(257):
            archive.writestr(f"f{index}.txt", "x")
    too_many = client.post(
        "/api/v1/dictionaries/items/import/preview",
        headers=ADMIN,
        files={"file": ("a.xlsx", many.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    payload = assert_problem(too_many, status=422, detail="XLSX содержит слишком много внутренних файлов")
    assert_structured_errors(payload, code="xlsx_too_many_files", field=None)

    bomb = BytesIO()
    with ZipFile(bomb, "w", compression=ZIP_DEFLATED) as archive:
        archive.writestr("xl/workbook.xml", "A" * 100000)
    bomb_response = client.post(
        "/api/v1/dictionaries/items/import/preview",
        headers=ADMIN,
        files={"file": ("a.xlsx", bomb.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    payload = assert_problem(bomb_response, status=422, detail="XLSX отклонён: подозрительная степень сжатия")
    assert_structured_errors(payload, code="xlsx_zip_bomb", field=None)

    unreadable = client.post(
        "/api/v1/dictionaries/items/import/preview",
        headers=ADMIN,
        files={"file": ("a.csv", b"", "text/csv")},
    )
    payload = assert_problem(unreadable, status=422, detail="Не удалось прочитать файл: No columns to parse from file")
    assert_structured_errors(payload, code="file_unreadable", field=None)

    export = client.get("/api/v1/dictionaries/items/export?fmt=pdf", headers=ADMIN)
    payload = assert_problem(export, status=422, detail="Формат экспорта должен быть csv или xlsx")
    assert_structured_errors(payload, code="invalid_export_format", field=None)


def test_adapter_file_limits() -> None:
    small = TabularFileAdapter(max_upload_bytes=10)
    client, _ = make_client(files=small)
    create_items(client)
    response = client.post(
        "/api/v1/dictionaries/items/import/preview",
        headers=ADMIN,
        files={"file": ("a.csv", b"code,name\nRU,Russia\n", "text/csv")},
    )
    payload = assert_problem(response, status=422, detail="Файл превышает допустимый размер")
    assert_structured_errors(payload, code="file_too_large", field=None)

    unpacked = TabularFileAdapter(max_xlsx_uncompressed_bytes=100)
    client, _ = make_client(files=unpacked)
    create_items(client)
    workbook = Workbook()
    sheet = workbook.active
    sheet["A1"] = "code"
    sheet["A2"] = "RU"
    buffer = BytesIO()
    workbook.save(buffer)
    response = client.post(
        "/api/v1/dictionaries/items/import/preview",
        headers=ADMIN,
        files={"file": ("a.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    payload = assert_problem(response, status=422, detail="Распакованный XLSX превышает допустимый размер")
    assert_structured_errors(payload, code="xlsx_unpacked_too_large", field=None)

    rows = TabularFileAdapter(max_import_rows=1)
    client, _ = make_client(files=rows)
    create_items(client)
    response = client.post(
        "/api/v1/dictionaries/items/import/preview",
        headers=ADMIN,
        files={"file": ("a.csv", b"code\nA\nB\n", "text/csv")},
    )
    payload = assert_problem(response, status=422, detail="Файл содержит больше 1 строк")
    assert_structured_errors(payload, code="too_many_import_rows", field=None)


def test_invalid_xlsx_negative_sizes(monkeypatch) -> None:
    client, _ = make_client()
    create_items(client)

    class _Info:
        file_size = -1
        compress_size = 1
        filename = "xl/workbook.xml"

    class _Archive:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def infolist(self):
            return [_Info()]

    monkeypatch.setattr("dict_service.infrastructure.files.ZipFile", lambda *a, **k: _Archive())
    response = client.post(
        "/api/v1/dictionaries/items/import/preview",
        headers=ADMIN,
        files={"file": ("a.xlsx", b"PK\x03\x04fake", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    payload = assert_problem(response, status=422, detail="Некорректный XLSX")
    assert_structured_errors(payload, code="invalid_xlsx", field=None)


def test_scd2_interval_invariant_codes() -> None:
    client, store = make_client()
    create_products(client)
    insert_product(client, {"sku": "A-1", "title": "Alpha"}, "2024-06-09T09:00:00Z")
    store.rows["products"][0]["valid_to_dttm"] = "2024-06-01T00:00:00.000000"
    store.rows["products"][0]["is_current"] = False
    empty = client.post(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag(client, "products")},
        json={"values": {"sku": "A-1", "title": "Beta"}, "effective_at": "2024-06-10T09:00:00Z"},
    )
    payload = assert_problem(empty, status=422, detail="Пустой интервал версии ключа ('A-1',)")
    assert_structured_errors(payload, code="empty_interval", field=None)

    client, store = make_client()
    create_products(client)
    insert_product(client, {"sku": "A-1", "title": "v1"}, "2024-06-01T00:00:00Z")
    updated = client.put(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag(client, "products")},
        json={"values": {"sku": "A-1", "title": "v2"}, "effective_at": "2024-06-10T00:00:00Z"},
    )
    assert updated.status_code == 200
    for row in store.rows["products"]:
        if row["title"] == "v1":
            row["valid_to_dttm"] = "2024-06-05T00:00:00"
    gap = client.put(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag(client, "products")},
        json={"values": {"sku": "A-1", "title": "v3"}, "effective_at": "2024-06-12T00:00:00Z"},
    )
    payload = assert_problem(gap, status=422, detail="Разрыв между версиями ключа ('A-1',)")
    assert_structured_errors(payload, code="version_gap", field=None)

    client, store = make_client()
    create_products(client)
    insert_product(client, {"sku": "A-1", "title": "v1"}, "2024-06-01T00:00:00Z")
    store.rows["products"][0]["valid_to_dttm"] = "2024-12-31T00:00:00.000000"
    store.rows["products"][0]["is_current"] = True
    opened = client.post(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag(client, "products")},
        json={"values": {"sku": "A-1", "title": "v2"}, "effective_at": "2025-01-02T00:00:00Z"},
    )
    payload = assert_problem(opened, status=422, detail="Открытая версия должна заканчиваться максимальной датой")
    assert_structured_errors(payload, code="open_version_end", field=None)


def test_effective_at_missing_and_invalid_from_stored_rows() -> None:
    client, store = make_client()
    create_products(client)
    insert_product(client, {"sku": "A-1", "title": "Alpha"}, "2024-06-09T09:00:00Z")
    store.rows["products"][0]["valid_from_dttm"] = None
    missing = client.put(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag(client, "products")},
        json={"values": {"sku": "A-1", "title": "Beta"}, "effective_at": "2024-06-10T09:00:00Z"},
    )
    payload = assert_problem(missing, status=422, detail="Не задана дата действия")
    assert_structured_errors(payload, code="missing_effective_at", field=None)

    client, store = make_client()
    create_products(client)
    insert_product(client, {"sku": "A-1", "title": "v1"}, "2024-06-01T00:00:00Z")
    store.rows["products"][0]["valid_from_dttm"] = "not-a-date"
    invalid = client.put(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag(client, "products")},
        json={"values": {"sku": "A-1", "title": "v2"}, "effective_at": "2024-06-10T09:00:00Z"},
    )
    payload = assert_problem(invalid, status=422, detail="Некорректная дата действия")
    assert_structured_errors(payload, code="invalid_effective_at", field=None)

    naive = client.post(
        "/api/v1/dictionaries/products/records",
        headers={**ADMIN, "If-Match": etag(client, "products")},
        json={"values": {"sku": "B-1", "title": "B"}, "effective_at": "2024-06-09T09:00:00"},
    )
    payload = assert_problem(
        naive,
        status=422,
        detail="Момент времени должен содержать часовой пояс, например 2024-06-10T10:00:00Z",
    )
    assert_structured_errors(payload, code="timezone_required", field=None)


def test_impala_invalid_table_name() -> None:
    engine = ImpalaQueryEngine(Settings(impala_host="localhost", seed_demo=False))
    with pytest.raises(ValidationError) as caught:
        engine.refresh_table("dicts", "bad-name")
    assert caught.value.message == "Некорректное имя таблицы для Impala"
    client, _ = make_client()

    @client.app.get("/__step5/impala-name")
    def impala_name() -> None:
        engine.refresh_table("dicts", "bad-name")

    response = client.get("/__step5/impala-name")
    payload = assert_problem(response, status=422, detail="Некорректное имя таблицы для Impala")
    assert_structured_errors(payload, code="invalid_table_name", field=None)


def test_iceberg_purge_prefix(monkeypatch) -> None:
    client, store, table = iceberg_client(monkeypatch)
    table.location = lambda: "s3a://other-bucket/ops.db/countries"  # type: ignore[method-assign]
    deleted = client.delete(
        "/api/v1/dictionaries/countries",
        headers={**ADMIN, "If-Match": '"0"'},
    )
    payload = assert_problem(deleted, status=422, detail="Отказ очищать объекты вне префикса таблицы")
    assert_structured_errors(payload, code="purge_prefix", field=None)
    assert payload["details"]["location"] == "s3a://other-bucket/ops.db/countries"
    assert payload["details"]["name"] == "countries"


def test_iceberg_storage_delete_failed(monkeypatch) -> None:
    client, store, table = iceberg_client(monkeypatch)

    class _Paginator:
        def paginate(self, Bucket, Prefix):
            return [{"Contents": [{"Key": Prefix + "data"}]}]

    class _S3:
        def get_paginator(self, name):
            return _Paginator()

        def delete_objects(self, **kwargs):
            return {"Errors": [{"Key": "dicts.db/countries/data", "Code": "AccessDenied"}]}

        def list_objects_v2(self, **kwargs):
            return {"KeyCount": 0}

    monkeypatch.setattr("dict_service.infrastructure.iceberg.boto3.client", lambda *a, **k: _S3())
    conflict = client.delete(
        "/api/v1/dictionaries/countries",
        headers={**ADMIN, "If-Match": '"0"'},
    )
    payload = assert_problem(conflict, status=409, detail="Не удалось удалить объекты таблицы в MinIO")
    assert isinstance(payload["errors"], list) and payload["errors"]
    assert payload["errors"][0]["code"] == "storage_delete_failed"
    assert payload["errors"][0]["field"] is None
    assert payload["details"] == {"errors": [{"Key": "dicts.db/countries/data", "Code": "AccessDenied"}]}


def test_iceberg_schema_commit_mismatch(monkeypatch) -> None:
    client, store, table = iceberg_client(monkeypatch)
    mismatch = client.put(
        "/api/v1/dictionaries/countries/schema",
        headers={**ADMIN, "If-Match": '"0"'},
        json={
            "fields": [
                {"name": "code", "type": "string", "primary_key": True, "required": True, "field_id": 1},
                {"name": "extra", "type": "string", "required": False, "primary_key": False},
            ]
        },
    )
    payload = assert_problem(mismatch, status=422, detail="Схема после commit не совпала с запрошенной")
    assert_structured_errors(payload, code="schema_commit_mismatch", field=None)
    assert payload["details"]["requested"] == ["code", "extra"]
    assert payload["details"]["actual"] == ["code"]


def test_iceberg_invalid_new_primary_key(monkeypatch) -> None:
    class _Scan:
        def to_arrow(self):
            import pyarrow as pa

            return pa.table({"code": pa.array(["RU"]), "extra": pa.array([None])})

    client, store, table = iceberg_client(monkeypatch)

    def schema_with_extra():
        code = SimpleNamespace(name="code", field_id=1, required=True, doc="", field_type=_StringType())
        extra = SimpleNamespace(name="extra", field_id=2, required=False, doc="", field_type=_StringType())
        return SimpleNamespace(fields=[code, extra], identifier_field_ids=[1])

    table.schema = schema_with_extra  # type: ignore[method-assign]
    table.scan = lambda **kwargs: _Scan()  # type: ignore[method-assign]
    changed = client.put(
        "/api/v1/dictionaries/countries/schema",
        headers={**ADMIN, "If-Match": '"0"'},
        json={
            "fields": [
                {"name": "code", "type": "string", "primary_key": False, "required": True, "field_id": 1},
                {"name": "extra", "type": "string", "primary_key": True, "required": True, "field_id": 2},
            ]
        },
    )
    payload = assert_problem(
        changed,
        status=422,
        detail="Новый первичный ключ должен быть заполнен и уникален в текущих данных",
    )
    assert_structured_errors(payload, code="invalid_new_primary_key", field=None)


def test_iceberg_invalid_change_plan(monkeypatch) -> None:
    client, store, table = iceberg_client(monkeypatch)

    def broken_plan(self, *args, **kwargs):
        return object()

    monkeypatch.setattr(Scd1Strategy, "plan_insert", broken_plan)
    response = client.post(
        "/api/v1/dictionaries/countries/records",
        headers={**ADMIN, "If-Match": '"0"'},
        json={"values": {"code": "RU"}},
    )
    payload = assert_problem(response, status=422, detail="Некорректный план изменения")
    assert_structured_errors(payload, code="invalid_change_plan", field=None)


def test_domain_422_never_returns_null_or_object_errors() -> None:
    client, _ = make_client()
    create_items(client)
    response = client.post(
        "/api/v1/dictionaries/items/records",
        headers={**ADMIN, "If-Match": etag(client, "items")},
        json={"values": {"code": "A", "qty": "abc"}},
    )
    payload = response.json()
    assert isinstance(payload["errors"], list)
    assert payload["errors"]
    assert payload.get("details") is None
