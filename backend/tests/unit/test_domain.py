import pytest

from dict_service.domain.errors import ValidationError
from dict_service.domain.models import Dictionary, FieldSchema, FieldType
from dict_service.domain.permissions import AppRole, Permission, has_permission
from dict_service.domain.roles import map_claims_to_role
from dict_service.domain.validation import (
    parse_value,
    validate_record,
    validate_schema,
    validate_schema_evolution,
)


def test_schema_requires_primary_key() -> None:
    try:
        validate_schema([FieldSchema("name", FieldType.STRING, required=True)])
        raise AssertionError("expected validation error")
    except ValidationError:
        pass


def test_record_validation_types() -> None:
    dictionary = Dictionary(
        name="countries",
        title="Страны",
        description="",
        fields=validate_schema(
            [
                FieldSchema("code", FieldType.STRING, primary_key=True),
                FieldSchema("population", FieldType.INT, required=True),
            ]
        ),
    )
    record = validate_record(dictionary, {"code": "RU", "population": "10"})
    assert record["population"] == 10


def _assert_human_type_error(field: FieldSchema, value: object, expected: str) -> None:
    with pytest.raises(ValidationError) as caught:
        parse_value(field, value)
    message = caught.value.message
    assert expected in message
    assert "FieldType" not in message
    assert "FieldType." not in message


def test_parse_value_int_error_is_human_readable() -> None:
    _assert_human_type_error(
        FieldSchema("population", FieldType.INT),
        "abc",
        "Поле population: введите целое число",
    )


def test_parse_value_long_error_is_human_readable() -> None:
    _assert_human_type_error(
        FieldSchema("amount", FieldType.LONG),
        "abc",
        "Поле amount: введите целое число",
    )


def test_parse_value_float_error_is_human_readable() -> None:
    _assert_human_type_error(
        FieldSchema("ratio", FieldType.FLOAT),
        "abc",
        "Поле ratio: введите число",
    )


def test_parse_value_double_error_is_human_readable() -> None:
    _assert_human_type_error(
        FieldSchema("price", FieldType.DOUBLE),
        "abc",
        "Поле price: введите число",
    )


def test_parse_value_boolean_error_is_human_readable() -> None:
    _assert_human_type_error(
        FieldSchema("active", FieldType.BOOLEAN),
        "maybe",
        "Поле active: допустимо да или нет",
    )


def test_parse_value_date_error_is_human_readable() -> None:
    _assert_human_type_error(
        FieldSchema("founded", FieldType.DATE),
        "abc",
        "Поле founded: введите дату в формате ДД.ММ.ГГГГ",
    )


def test_parse_value_timestamp_error_is_human_readable() -> None:
    _assert_human_type_error(
        FieldSchema("changed_at", FieldType.TIMESTAMP),
        "abc",
        "Поле changed_at: введите дату и время",
    )


def test_parse_value_type_errors_never_mention_field_type() -> None:
    samples = [
        (FieldSchema("population", FieldType.INT), "abc"),
        (FieldSchema("amount", FieldType.LONG), "1.5"),
        (FieldSchema("ratio", FieldType.FLOAT), "нет"),
        (FieldSchema("price", FieldType.DOUBLE), "нет"),
        (FieldSchema("active", FieldType.BOOLEAN), "maybe"),
        (FieldSchema("founded", FieldType.DATE), "вчера"),
        (FieldSchema("changed_at", FieldType.TIMESTAMP), "not-a-time"),
    ]
    for field, value in samples:
        with pytest.raises(ValidationError) as caught:
            parse_value(field, value)
        assert "FieldType." not in caught.value.message
        assert "FieldType" not in caught.value.message


def test_schema_narrowing_error_has_no_field_type() -> None:
    current = validate_schema(
        [
            FieldSchema("code", FieldType.STRING, primary_key=True, field_id=1),
            FieldSchema("qty", FieldType.LONG, field_id=2),
        ]
    )
    updated = validate_schema(
        [
            FieldSchema("code", FieldType.STRING, primary_key=True, field_id=1),
            FieldSchema("qty", FieldType.INT, field_id=2),
        ]
    )
    with pytest.raises(ValidationError) as caught:
        validate_schema_evolution(current, updated)
    message = caught.value.message
    assert "Нельзя изменить тип" in message
    assert "FieldType." not in message
    assert "FieldType" not in message
    assert "FieldType.LONG" not in message
    assert "FieldType.INT" not in message


def test_highest_role_wins() -> None:
    role = map_claims_to_role(
        {"realm_access": {"roles": ["viewer", "admin"]}},
        role_source="realm",
        role_client_id="dict-ui",
        role_name_admin="admin",
        role_name_user="user",
        role_name_viewer="viewer",
    )
    assert role == AppRole.ADMIN


def test_permission_matrix() -> None:
    assert has_permission(AppRole.VIEWER, Permission.DICT_EXPORT)
    assert not has_permission(AppRole.VIEWER, Permission.DICT_IMPORT)
    assert has_permission(AppRole.USER, Permission.DICT_WRITE_RECORDS)
    assert not has_permission(AppRole.USER, Permission.DICT_ROLLBACK)
    assert has_permission(AppRole.ADMIN, Permission.DICT_SCHEMA)
