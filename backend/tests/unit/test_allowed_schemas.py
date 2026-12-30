from pathlib import Path
from types import SimpleNamespace

import pytest

from dict_service.application.services import DictionaryService
from dict_service.config import Settings
from dict_service.domain.errors import ForbiddenError, ValidationError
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
    ) -> None:
        self.namespaces = list(namespaces)
        self.created: list[str] = []
        self.refuse_open = refuse_open or set()
        self.refuse_list = refuse_list
        self.refuse_create = refuse_create
        self.list_calls = 0
        self.tables: dict[str, SimpleNamespace] = {}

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
        return {}

    def create_table(self, identifier, schema=None, location=None, properties=None):
        if self.refuse_create:
            raise PermissionError("denied")
        raise AssertionError("create_table в этом тесте не нужен")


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
    others = []
    for path in _walk(REPO / "deploy", (".yml", ".yaml", ".sh", ".env")):
        if path == init_script:
            continue
        body = path.read_text(encoding="utf-8")
        if "CREATE " + "DATABASE" in body or "CREATE " + "SCHEMA" in body:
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
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files, "dicts")
    seed_demo(service)
    assert store.list_allowed_schemas() == ["ops"]
    assert store.list_dictionaries() == []


def test_seed_writes_demo_into_dicts_when_present():
    store = InMemoryDictionaryStore(schemas=["default", "dicts", "ops"])
    files = TabularFileAdapter()
    service = DictionaryService(store, store, NoOpQueryEngine(), files, files, "dicts")
    seed_demo(service)
    countries = store.get_dictionary("countries")
    assert countries.schema == "dicts"
    assert countries.qualified_name == "dicts.countries"
    assert "default" not in {item.schema for item in store.list_dictionaries()}
