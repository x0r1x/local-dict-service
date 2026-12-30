import logging

from dict_service.application.services import DictionaryService
from dict_service.domain.errors import ConflictError, ForbiddenError
from dict_service.domain.models import FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole

logger = logging.getLogger(__name__)

SEED_PRINCIPAL = Principal(username="seed", role=AppRole.ADMIN, claims={"preferred_username": "seed"})
DEMO_SCHEMA = "dicts"

COUNTRIES = [
    {"code": "RU", "name": "Россия", "iso3": "RUS"},
    {"code": "KZ", "name": "Казахстан", "iso3": "KAZ"},
    {"code": "BY", "name": "Беларусь", "iso3": "BLR"},
    {"code": "AM", "name": "Армения", "iso3": "ARM"},
    {"code": "KG", "name": "Кыргызстан", "iso3": "KGZ"},
]

CURRENCIES = [
    {"code": "RUB", "name": "Российский рубль", "minor_units": 2},
    {"code": "USD", "name": "Доллар США", "minor_units": 2},
    {"code": "EUR", "name": "Евро", "minor_units": 2},
    {"code": "KZT", "name": "Казахстанский тенге", "minor_units": 2},
    {"code": "CNY", "name": "Китайский юань", "minor_units": 2},
]


def seed_demo(service: DictionaryService) -> None:
    try:
        allowed = service.list_schemas(SEED_PRINCIPAL)
        if DEMO_SCHEMA not in allowed:
            logger.error("Схема dicts недоступна учётке сервиса, демо-справочники не созданы")
            return
        service._repository.require_schema(DEMO_SCHEMA)
    except ForbiddenError:
        logger.error("Схема dicts недоступна учётке сервиса, демо-справочники не созданы")
        return
    except Exception:
        logger.exception("Не удалось проверить схему dicts, демо-справочники не созданы")
        return
    _ensure_table(
        service,
        name="countries",
        title="Страны",
        description="Справочник стран",
        fields=[
            FieldSchema("code", FieldType.STRING, required=True, primary_key=True, description="Код ISO 3166-1 alpha-2"),
            FieldSchema("name", FieldType.STRING, required=True, description="Название"),
            FieldSchema("iso3", FieldType.STRING, required=True, unique=True, description="Код ISO 3166-1 alpha-3"),
        ],
        rows=COUNTRIES,
    )
    _ensure_table(
        service,
        name="currencies",
        title="Валюты",
        description="Справочник валют",
        fields=[
            FieldSchema("code", FieldType.STRING, required=True, primary_key=True, description="Код ISO 4217"),
            FieldSchema("name", FieldType.STRING, required=True, description="Название"),
            FieldSchema("minor_units", FieldType.INT, required=True, description="Число минорных единиц"),
        ],
        rows=CURRENCIES,
    )
    _seed_products(service)


def _seed_products(service: DictionaryService) -> None:
    fields = [
        FieldSchema("sku", FieldType.STRING, required=True, primary_key=True, description="Артикул"),
        FieldSchema("title", FieldType.STRING, required=True, description="Название"),
        FieldSchema("price", FieldType.DOUBLE, required=True, description="Цена"),
    ]
    try:
        service.create_dictionary(
            SEED_PRINCIPAL,
            name="products",
            title="Товары",
            description="Историзируемый справочник с версиями внутри дня",
            fields=fields,
            comment="seed",
            historized=True,
            schema=DEMO_SCHEMA,
        )
    except ConflictError:
        pass
    history = service.record_history(SEED_PRINCIPAL, "products", {"sku": "A-1"})
    if history:
        return
    service.insert_record(
        SEED_PRINCIPAL,
        "products",
        {"sku": "A-1", "title": "Ставка 1", "price": 10.0},
        "seed",
        effective_at="2024-06-10T08:00:00.000001",
    )
    for stamp, title, price in (
        ("2024-06-10T11:00:00.123456", "Ставка 2", 11.0),
        ("2024-06-10T13:30:00.123456", "Ставка 3", 12.5),
        ("2024-06-10T16:45:00.123456", "Ставка 4", 13.0),
    ):
        service.update_record(
            SEED_PRINCIPAL,
            "products",
            {"sku": "A-1"},
            {"sku": "A-1", "title": title, "price": price},
            "seed intraday",
            effective_at=stamp,
        )
    service.insert_record(
        SEED_PRINCIPAL,
        "products",
        {"sku": "B-2", "title": "Короткий", "price": 4.0},
        "seed",
        effective_at="2024-06-09T09:00:00.000001",
    )
    service.delete_record(
        SEED_PRINCIPAL,
        "products",
        {"sku": "B-2"},
        "seed delete",
        effective_at="2024-06-10T12:00:00.000001",
    )
    service.insert_record(
        SEED_PRINCIPAL,
        "products",
        {"sku": "C-3", "title": "Базовый", "price": 7.5},
        "seed",
        effective_at="2024-06-01T09:00:00.000001",
    )


def _ensure_table(
    service: DictionaryService,
    *,
    name: str,
    title: str,
    description: str,
    fields: list[FieldSchema],
    rows: list[dict],
) -> None:
    try:
        service.create_dictionary(
            SEED_PRINCIPAL,
            name=name,
            title=title,
            description=description,
            fields=fields,
            comment="seed",
            historized=False,
            schema=DEMO_SCHEMA,
        )
    except ConflictError:
        existing = service.get_dictionary(SEED_PRINCIPAL, name)
        expected_unique = {field.name for field in fields if field.unique or field.primary_key}
        actual_unique = {field.name for field in existing.fields if field.unique or field.primary_key}
        if expected_unique != actual_unique:
            by_name = {field.name: field for field in existing.fields}
            repaired = []
            for field in fields:
                current = by_name.get(field.name)
                repaired.append(
                    FieldSchema(
                        name=field.name,
                        type=field.type,
                        required=field.required,
                        primary_key=field.primary_key,
                        unique=field.unique,
                        description=field.description,
                        field_id=current.field_id if current else None,
                    )
                )
            service.update_schema(
                SEED_PRINCIPAL,
                name,
                fields=repaired,
                title=title,
                description=description,
                comment="restore unique metadata",
            )
        if (existing.record_count or 0) > 0:
            return
    page = service.list_records(
        SEED_PRINCIPAL,
        name,
        search=None,
        filters={},
        sort_by=None,
        sort_dir="asc",
        page=1,
        page_size=500,
    )
    existing_keys = {tuple(row.get(field.name) for field in fields if field.primary_key) for row in page.items}
    for row in rows:
        key = tuple(row.get(field.name) for field in fields if field.primary_key)
        if key not in existing_keys:
            service.insert_record(SEED_PRINCIPAL, name, row, "seed")
