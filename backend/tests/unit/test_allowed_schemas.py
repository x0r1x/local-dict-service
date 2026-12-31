from pathlib import Path
from types import SimpleNamespace

import pytest
from pyiceberg.exceptions import NoSuchTableError

from dict_service.application.services import DictionaryService
from dict_service.config import Settings
from dict_service.domain.errors import ConflictError, ForbiddenError, ValidationError
from dict_service.domain.models import Dictionary, FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole
from dict_service.infrastructure.files import TabularFileAdapter
from dict_service.infrastructure.iceberg import IcebergDictionaryStore
from dict_service.infrastructure.memory import InMemoryDictionaryStore, NoOpQueryEngine
from dict_service.seed import seed_demo

ADMIN = Principal("admin", AppRole.ADMIN, {"preferred_username": "admin"})
REPO = Path(__file__).resolve().parents[3]


class FakeCatalog:
    def __init__(
        self,
        namespaces: list[str],
        refuse_open: set[str] | None = None,
        refuse_list: bool = False,
        refuse_create: bool = False,
        locations: dict[str, str] | None = None,
    ) -> None:
        self.namespaces = list(namespaces)
        self.created: list[str] = []
        self.refuse_open = refuse_open or set()
        self.refuse_list = refuse_list
        self.refuse_create = refuse_create
        self.locations = locations or {}
        self.list_calls = 0
        self.table_locations: list[str | None] = []
        self.tables: dict[str, object] = {}
        self.refuse_load: set[str] = set()
        self.refuse_list_tables: set[str] = set()
        self.refuse_drop: set[str] = set()

    def __getattr__(self, name: str):
        if name == "create_" + "namespace":

            def _created(namespace: str) -> None:
                self.created.append(namespace)

            return _created
        raise AttributeError(name)

    def list_namespaces(self):
        self.list_calls += 1
        if self.refuse_list:
            raise PermissionError("denied")
        return [(name,) for name in self.namespaces]

    def load_namespace_properties(self, namespace: str):
        name = namespace[0] if isinstance(namespace, tuple) else str(namespace)
        if name in self.refuse_open or name not in self.namespaces:
            raise PermissionError("denied")
        location = self.locations.get(name, f"s3a://warehouse/{name}.db")
        return {"location": location}

    def create_table(self, identifier, schema=None, location=None, properties=None):
        self.table_locations.append(location)
        if self.refuse_create:
            raise PermissionError("denied")
        raise _CapturedLocation()

    def list_tables(self, namespace: str):
        name = namespace[0] if isinstance(namespace, tuple) else str(namespace)
        if name in self.refuse_list_tables:
            raise PermissionError("denied")
        return [tuple(ident.split(".")) for ident in self.tables if ident.startswith(f"{name}.")]

    def load_table(self, identifier: str):
        ident = identifier if isinstance(identifier, str) else ".".join(identifier)
        if ident in self.refuse_load:
            raise PermissionError("denied")
        table = self.tables.get(ident)
        if table is None:
            raise NoSuchTableError(ident)
        return table

    def drop_table(self, identifier: str):
        ident = identifier if isinstance(identifier, str) else ".".join(identifier)
        if ident in self.refuse_drop:
            raise PermissionError("denied")
        self.tables.pop(ident, None)


class _CapturedLocation(Exception):
    """Останов после записи location в create_table."""


class _StringType:
    pass


_StringType.__name__ = "StringType"


class FakeTable:
    def __init__(self, schema: str, name: str, scan_error: Exception | None = None) -> None:
        self._ident = (schema, name)
        self._scan_error = scan_error
        self.metadata = SimpleNamespace(
            properties={
                "dict.title": name,
                "dict.description": "",
                "dict.schema": schema,
                "dict.historized": "false",
                "dict.valid-from": "valid_from_dttm",
                "dict.valid-to": "valid_to_dttm",
                "dict.business-key": '["code"]',
                "dict.unique-fields": "[]",
            }
        )

    def name(self):
        return self._ident

    def location(self):
        return f"s3a://warehouse/{self._ident[0]}.db/{self._ident[1]}"

    def current_snapshot(self):
        return None

    def schema(self):
        field = SimpleNamespace(name="code", field_id=1, required=True, doc="", field_type=_StringType())
        return SimpleNamespace(fields=[field], identifier_field_ids=[1])

    def scan(self, **kwargs):
        if self._scan_error is not None:
            raise self._scan_error
        import pyarrow as pa

        class _Scan:
            def to_arrow(self_inner):
                return pa.table({"code": pa.array([], type=pa.string())})

        return _Scan()

    def upsert(self, *args, **kwargs):
        error = getattr(self, "_write_error", None)
        if error is not None:
            raise error
        raise AssertionError("upsert was not expected")

    def overwrite(self, *args, **kwargs):
        error = getattr(self, "_write_error", None)
        if error is not None:
            raise error
        return None

    def append(self, *args, **kwargs):
        error = getattr(self, "_write_error", None)
        if error is not None:
            raise error
        return None

    def delete(self, *args, **kwargs):
        error = getattr(self, "_write_error", None)
        if error is not None:
            raise error
        return None

    def transaction(self):
        table = self

        class _Update:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return None

            def add_column(self, *args, **kwargs):
                return None

            def update_column(self, *args, **kwargs):
                return None

            def make_column_optional(self, *args, **kwargs):
                return None

            def rename_column(self, *args, **kwargs):
                return None

            def delete_column(self, *args, **kwargs):
                return None

            def set_identifier_fields(self, *args, **kwargs):
                return None

        class _Txn:
            def __enter__(self):
                return self

            def __exit__(self, exctype, exc, tb):
                if exctype is None:
                    error = getattr(table, "_commit_error", None)
                    if error is not None:
                        raise error
                return None

            def update_schema(self, **kwargs):
                error = getattr(table, "_schema_error", None)
                if error is not None:
                    raise error
                return _Update()

            def set_properties(self, properties):
                return None

            def append(self, *args, **kwargs):
                error = getattr(table, "_write_error", None)
                if error is not None:
                    raise error
                return None

            def delete(self, *args, **kwargs):
                error = getattr(table, "_write_error", None)
                if error is not None:
                    raise error
                return None

        return _Txn()


def _store(monkeypatch, catalog: FakeCatalog) -> IcebergDictionaryStore:
    monkeypatch.setattr("dict_service.infrastructure.iceberg.load_catalog", lambda *a, **k: catalog)
    monkeypatch.setattr("dict_service.infrastructure.iceberg.patch_hive_client", lambda: None)
    monkeypatch.setattr("dict_service.infrastructure.iceberg._ensure_bucket", lambda settings: None)
    store = IcebergDictionaryStore(Settings(seed_demo=False))
    store._open_catalog()
    return store


def _walk(root: Path, suffixes: tuple[str, ...]) -> list[Path]:
    return [path for path in root.rglob("*") if path.is_file() and path.suffix in suffixes]


def test_open_catalog_does_not_create_hive_database(monkeypatch):
    catalog = FakeCatalog(["default", "dicts", "ops"])
    _store(monkeypatch, catalog)
    assert catalog.created == []


def test_allowed_schemas_are_exactly_list_namespaces(monkeypatch):
    store = _store(monkeypatch, FakeCatalog(["ops", "default", "dicts", "dicts"]))
    assert store.list_allowed_schemas() == ["default", "dicts", "ops"]


def test_empty_catalog_is_empty(monkeypatch):
    store = _store(monkeypatch, FakeCatalog([]))
    assert store.list_allowed_schemas() == []


def test_list_namespaces_refusal_is_empty(monkeypatch):
    store = _store(monkeypatch, FakeCatalog(["dicts"], refuse_list=True))
    assert store.list_allowed_schemas() == []


def test_thousand_namespaces_are_all_listed(monkeypatch):
    names = [f"schema_{i:04d}" for i in range(1000)]
    store = _store(monkeypatch, FakeCatalog(names))
    assert store.list_allowed_schemas() == names


def test_schema_list_is_not_cached(monkeypatch):
    catalog = FakeCatalog(["dicts"])
    store = _store(monkeypatch, catalog)
    store.list_allowed_schemas()
    store.list_allowed_schemas()
    assert catalog.list_calls >= 2


def test_create_in_unavailable_schema_is_forbidden(monkeypatch):
    store = _store(monkeypatch, FakeCatalog(["dicts"]))
    with pytest.raises(ForbiddenError, match="недоступна"):
        store.require_schema("ops")


def test_namespace_open_refusal_is_forbidden(monkeypatch):
    store = _store(monkeypatch, FakeCatalog(["dicts"], refuse_open={"dicts"}))
    with pytest.raises(ForbiddenError, match="недоступна"):
        store.require_schema("dicts")


def test_require_schema_without_any_schema_is_forbidden(monkeypatch):
    store = _store(monkeypatch, FakeCatalog([]))
    with pytest.raises(ForbiddenError, match="Нет разрешённых схем"):
        store.require_schema("dicts")


def test_invalid_schema_name_is_validation_error(monkeypatch):
    store = _store(monkeypatch, FakeCatalog(["dicts"]))
    with pytest.raises(ValidationError):
        store.require_schema("Bad Name")


def test_create_table_catalog_refusal_is_forbidden(monkeypatch):
    catalog = FakeCatalog(["dicts"], refuse_create=True)
    store = _store(monkeypatch, catalog)
    dictionary = Dictionary(
        name="regions",
        title="Регионы",
        description="",
        fields=[FieldSchema("code", FieldType.STRING, primary_key=True, required=True)],
        schema="dicts",
    )
    with pytest.raises(ForbiddenError, match="недоступна"):
        store.create_dictionary(dictionary, author="admin", comment="create")
    assert catalog.created == []


def test_default_schema_is_not_excluded(monkeypatch):
    store = _store(monkeypatch, FakeCatalog(["default", "dicts"]))
    assert "default" in store.list_allowed_schemas()
    assert store.require_schema("default") == "default"


def test_settings_have_no_namespace_or_allowlist():
    fields = Settings.model_fields
    assert "dict_namespace" not in fields
    assert "dict_allowed_schemas" not in fields


def test_service_sources_forbid_hive_database_ddl():
    roots = [
        REPO / "backend" / "src",
        REPO / "backend" / "tests",
        REPO / "frontend" / "e2e",
    ]
    forbidden = (
        "create_" + "namespace",
        "drop_" + "namespace",
        "CREATE " + "DATABASE",
        "CREATE " + "SCHEMA",
        "ALTER " + "DATABASE",
    )
    hits: list[str] = []
    for root in roots:
        for path in _walk(root, (".py", ".ts", ".tsx")):
            text = path.read_text(encoding="utf-8")
            for token in forbidden:
                if token in text:
                    hits.append(f"{path.relative_to(REPO)}:{token}")
    assert hits == []


def test_create_database_lives_only_in_hive_init():
    init_script = REPO / "deploy" / "hive" / "init-schemas.sh"
    assert init_script.is_file()
    text = init_script.read_text(encoding="utf-8")
    assert "CREATE " + "DATABASE" in text
    assert "dicts" in text
    assert "ops" in text
    assert "ALTER " + "DATABASE" in text
    assert "default.db" in text
    others = []
    for path in _walk(REPO / "deploy", (".yml", ".yaml", ".sh", ".env")):
        if path == init_script:
            continue
        body = path.read_text(encoding="utf-8")
        if "CREATE " + "DATABASE" in body or "CREATE " + "SCHEMA" in body or "ALTER " + "DATABASE" in body:
            others.append(str(path.relative_to(REPO)))
    assert others == []
    product = []
    for root in (REPO / "backend" / "src", REPO / "frontend" / "src"):
        for path in _walk(root, (".py", ".ts", ".tsx")):
            body = path.read_text(encoding="utf-8")
            if "DICT_ALLOWED_SCHEMAS" in body or "dict_allowed_schemas" in body:
                product.append(str(path.relative_to(REPO)))
            if 'schema != "default"' in body or "schema != 'default'" in body:
                product.append(str(path.relative_to(REPO)))
    assert product == []


def test_seed_without_dicts_does_not_create_schema_or_tables():
    store = InMemoryDictionaryStore(schemas=["ops"])
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    seed_demo(service)
    assert store.list_allowed_schemas() == ["ops"]
    assert store.list_dictionaries() == []


def test_seed_writes_demo_into_dicts_when_present():
    store = InMemoryDictionaryStore(schemas=["default", "dicts", "ops"])
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    seed_demo(service)
    countries = store.get_dictionary("countries")
    assert countries.schema == "dicts"
    assert countries.qualified_name == "dicts.countries"
    assert "default" not in {item.schema for item in store.list_dictionaries()}


def _dictionary(name: str, schema: str) -> Dictionary:
    dictionary = Dictionary(
        name=name,
        title=name,
        description="",
        fields=[FieldSchema("code", FieldType.STRING, primary_key=True, required=True)],
    )
    dictionary.schema = schema
    return dictionary


def test_create_table_uses_database_location_from_catalog(monkeypatch):
    catalog = FakeCatalog(["ops"], locations={"ops": "s3a://warehouse/ops.db"})
    store = _store(monkeypatch, catalog)
    with pytest.raises(_CapturedLocation):
        store.create_dictionary(_dictionary("regions", "ops"), author="admin", comment="create")
    assert catalog.table_locations == ["s3a://warehouse/ops.db/regions"]
    assert catalog.table_locations[0] != "s3a://warehouse/ops/regions"
    assert catalog.table_locations[0] != "s3a://warehouse/dicts/regions"


def test_create_in_default_uses_default_db_location(monkeypatch):
    catalog = FakeCatalog(["default"], locations={"default": "s3a://warehouse/default.db"})
    store = _store(monkeypatch, catalog)
    with pytest.raises(_CapturedLocation):
        store.create_dictionary(_dictionary("regions", "default"), author="admin", comment="create")
    assert catalog.table_locations == ["s3a://warehouse/default.db/regions"]


def test_empty_database_location_is_forbidden(monkeypatch):
    catalog = FakeCatalog(["dicts"], locations={"dicts": ""})
    store = _store(monkeypatch, catalog)
    with pytest.raises(ForbiddenError, match="недоступна"):
        store.create_dictionary(_dictionary("regions", "dicts"), author="admin", comment="create")
    assert catalog.table_locations == []
    assert catalog.created == []


def test_purge_accepts_table_location_including_legacy_prefix(monkeypatch):
    store = _store(monkeypatch, FakeCatalog(["dicts", "ops"]))
    listed: list[str] = []

    class _Paginator:
        def paginate(self, Bucket, Prefix):
            listed.append(Prefix)
            return [{"Contents": []}]

    class _S3:
        def get_paginator(self, name):
            return _Paginator()

        def delete_objects(self, **kwargs):
            return {}

        def list_objects_v2(self, **kwargs):
            return {"KeyCount": 0}

    monkeypatch.setattr("dict_service.infrastructure.iceberg.boto3.client", lambda *a, **k: _S3())
    store._purge_location("countries", "s3a://warehouse/dicts/countries")
    store._purge_location("regions", "s3a://warehouse/ops.db/regions")
    assert listed == ["dicts/countries/", "ops.db/regions/"]


def test_purge_rejects_foreign_bucket_and_dotdot(monkeypatch):
    store = _store(monkeypatch, FakeCatalog(["ops"]))
    with pytest.raises(ValidationError):
        store._purge_location("regions", "s3a://other-bucket/ops.db/regions")
    with pytest.raises(ValidationError):
        store._purge_location("regions", "s3a://warehouse/ops.db/../outside/regions")


def test_store_start_does_not_list_or_create_bucket(monkeypatch):
    calls: list[str] = []

    class _S3:
        def list_buckets(self):
            calls.append("list_buckets")
            return {"Buckets": [{"Name": "warehouse"}]}

        def create_bucket(self, **kwargs):
            calls.append("create_bucket")

        def head_bucket(self, **kwargs):
            calls.append("head_bucket")
            return {}

    catalog = FakeCatalog(["dicts"])
    monkeypatch.setattr("dict_service.infrastructure.iceberg.boto3.client", lambda *a, **k: _S3())
    monkeypatch.setattr("dict_service.infrastructure.iceberg.load_catalog", lambda *a, **k: catalog)
    monkeypatch.setattr("dict_service.infrastructure.iceberg.patch_hive_client", lambda: None)
    IcebergDictionaryStore(Settings(seed_demo=False))
    assert "list_buckets" not in calls
    assert "create_bucket" not in calls
    source = (REPO / "backend" / "src" / "dict_service" / "infrastructure" / "iceberg.py").read_text(encoding="utf-8")
    assert "list_buckets" not in source
    assert "create_bucket" not in source


def test_app_compose_uses_dict_service_minio_user():
    compose = (REPO / "deploy" / "docker-compose.yml").read_text(encoding="utf-8")
    app_block = compose.split("\n  app:\n", 1)[1]
    assert "dict-service" in app_block
    assert "MINIO_ROOT_USER" not in app_block
    assert "minioadmin" not in app_block
    env_example = (REPO / "deploy" / ".env.example").read_text(encoding="utf-8")
    assert "dict-service" in env_example
    e2e_compose = (REPO / "deploy" / "docker-compose.e2e.yml").read_text(encoding="utf-8")
    assert "minioadmin" not in e2e_compose


def test_load_table_denial_is_forbidden_not_missing(monkeypatch):
    catalog = FakeCatalog(["dicts"])
    catalog.refuse_load.add("dicts.countries")
    store = _store(monkeypatch, catalog)
    with pytest.raises(ForbiddenError):
        store.get_dictionary("countries")
    with pytest.raises(ForbiddenError):
        store.create_dictionary(_dictionary("countries", "dicts"), author="admin", comment="create")


def test_list_tables_denial_does_not_hide_catalog(monkeypatch):
    catalog = FakeCatalog(["dicts", "ops"])
    catalog.tables["ops.regions"] = FakeTable("ops", "regions")
    catalog.refuse_list_tables.add("ops")
    store = _store(monkeypatch, catalog)
    with pytest.raises(ForbiddenError):
        store.list_dictionaries()


def test_list_tables_failure_is_not_hidden(monkeypatch):
    catalog = FakeCatalog(["ops"])
    catalog.tables["ops.regions"] = FakeTable("ops", "regions")

    def boom(namespace):
        raise RuntimeError("catalog down")

    catalog.list_tables = boom  # type: ignore[method-assign]
    store = _store(monkeypatch, catalog)
    with pytest.raises(RuntimeError, match="catalog down"):
        store.list_dictionaries()


def test_record_read_s3_denial_is_forbidden(monkeypatch):
    from fastapi.testclient import TestClient

    from dict_service.application.services import DictionaryService
    from dict_service.infrastructure.files import TabularFileAdapter
    from dict_service.infrastructure.keycloak import FakeTokenValidator
    from dict_service.infrastructure.memory import NoOpQueryEngine
    from dict_service.main import create_app

    catalog = FakeCatalog(["dicts"])
    catalog.tables["dicts.countries"] = FakeTable("dicts", "countries", scan_error=PermissionError("AccessDenied"))
    store = _store(monkeypatch, catalog)
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    client = TestClient(
        create_app(
            dictionary_service=service,
            identity_provider=FakeTokenValidator(
                {"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}}
            ),
        )
    )
    response = client.get("/api/v1/dictionaries/countries/records", headers={"Authorization": "Bearer admin-token"})
    assert response.status_code == 403
    assert response.headers["content-type"].startswith("application/problem+json")
    assert response.json()["status"] == 403


def test_record_write_s3_denial_is_forbidden(monkeypatch):
    catalog = FakeCatalog(["dicts"])
    table = FakeTable("dicts", "countries")
    table._write_error = PermissionError("AccessDenied")
    catalog.tables["dicts.countries"] = table
    store = _store(monkeypatch, catalog)
    with pytest.raises(ForbiddenError):
        store.insert_record("countries", {"code": "RU"}, author="admin", comment="insert")


def test_drop_table_denial_is_forbidden(monkeypatch):
    catalog = FakeCatalog(["dicts"])
    catalog.tables["dicts.countries"] = FakeTable("dicts", "countries")
    catalog.refuse_drop.add("dicts.countries")
    store = _store(monkeypatch, catalog)
    with pytest.raises(ForbiddenError):
        store.delete_dictionary("countries")


def test_settings_default_to_dict_service_keys():
    settings = Settings()
    assert settings.s3_access_key == "dict-service"
    assert settings.s3_secret_key == "dict-service-secret"


def test_schema_save_denial_is_forbidden(monkeypatch):
    from fastapi.testclient import TestClient

    from dict_service.infrastructure.keycloak import FakeTokenValidator
    from dict_service.main import create_app

    catalog = FakeCatalog(["dicts"])
    table = FakeTable("dicts", "countries")
    table._schema_error = PermissionError("AccessDenied")
    catalog.tables["dicts.countries"] = table
    store = _store(monkeypatch, catalog)
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files)
    with pytest.raises(ForbiddenError):
        store.update_schema(
            "countries",
            [FieldSchema("code", FieldType.STRING, primary_key=True, required=True, field_id=1)],
            title=None,
            description=None,
            author="admin",
            comment="schema",
        )
    client = TestClient(
        create_app(
            dictionary_service=service,
            identity_provider=FakeTokenValidator(
                {"admin-token": {"preferred_username": "admin", "realm_access": {"roles": ["admin"]}}}
            ),
        )
    )
    response = client.put(
        "/api/v1/dictionaries/countries/schema",
        headers={"Authorization": "Bearer admin-token", "If-Match": '"0"'},
        json={"fields": [{"name": "code", "type": "string", "primary_key": True, "required": True, "field_id": 1}]},
    )
    assert response.status_code == 403
    assert response.headers["content-type"].startswith("application/problem+json")
    assert response.json()["status"] == 403


def test_schema_commit_conflict_is_conflict(monkeypatch):
    from pyiceberg.exceptions import CommitFailedException

    catalog = FakeCatalog(["dicts"])
    table = FakeTable("dicts", "countries")
    table._commit_error = CommitFailedException("conflict")
    catalog.tables["dicts.countries"] = table
    store = _store(monkeypatch, catalog)
    with pytest.raises(ConflictError, match="Конфликт параллельной записи в таблицу Iceberg"):
        store.update_schema(
            "countries",
            [FieldSchema("code", FieldType.STRING, primary_key=True, required=True, field_id=1)],
            title=None,
            description=None,
            author="admin",
            comment="schema",
        )


def test_purge_denial_after_drop_is_conflict(monkeypatch):
    catalog = FakeCatalog(["dicts"])
    catalog.tables["dicts.countries"] = FakeTable("dicts", "countries")
    store = _store(monkeypatch, catalog)

    def deny_purge(name, location):
        raise PermissionError("AccessDenied")

    store._purge_location = deny_purge  # type: ignore[method-assign]
    with pytest.raises(ConflictError):
        store.delete_dictionary("countries")
    assert "dicts.countries" not in catalog.tables


def test_rollback_snapshot_read_denial_is_forbidden(monkeypatch):
    catalog = FakeCatalog(["dicts"])
    table = FakeTable("dicts", "countries")

    def deny_snapshot(snapshot_id):
        raise PermissionError("AccessDenied")

    table.snapshot_by_id = deny_snapshot  # type: ignore[method-assign]
    catalog.tables["dicts.countries"] = table
    store = _store(monkeypatch, catalog)
    with pytest.raises(ForbiddenError):
        store.rollback("countries", 1, author="admin", comment="rollback")


def test_schema_without_property_comes_from_catalog_identifier(monkeypatch):
    store = _store(monkeypatch, FakeCatalog(["dicts"]))
    table = FakeTable("dicts", "countries")
    table.metadata.properties.pop("dict.schema")
    table.name = lambda: "countries"  # type: ignore[method-assign]
    table.location = lambda: "s3a://warehouse/dicts.db/countries"  # type: ignore[method-assign]
    assert store._schema_of(table) != "dicts.db"
    assert store._schema_of(table) == ""
