from dict_service.application.services import DictionaryService
from dict_service.domain.errors import ConflictError
from dict_service.domain.models import FieldSchema, FieldType, Principal
from dict_service.domain.permissions import AppRole

SEED_PRINCIPAL = Principal(username="seed", role=AppRole.ADMIN, claims={"preferred_username": "seed"})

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
        )
    except ConflictError:
        existing = service.get_dictionary(SEED_PRINCIPAL, name)
        if (existing.record_count or 0) > 0:
            return
    current = {tuple(row.get(field.name) for field in fields if field.primary_key) for row in service._repository.get_all_records(name)}
    for row in rows:
        key = tuple(row.get(field.name) for field in fields if field.primary_key)
        if key not in current:
            service.insert_record(SEED_PRINCIPAL, name, row, "seed")
