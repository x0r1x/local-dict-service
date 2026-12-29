from dict_service.domain.errors import ValidationError
from dict_service.domain.models import Dictionary, FieldSchema, FieldType
from dict_service.domain.permissions import AppRole, Permission, has_permission
from dict_service.domain.roles import map_claims_to_role
from dict_service.domain.validation import validate_record, validate_schema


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
