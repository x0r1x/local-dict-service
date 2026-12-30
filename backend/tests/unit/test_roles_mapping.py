from dict_service.domain.permissions import AppRole
from dict_service.domain.roles import map_claims_to_role


def test_client_roles_mapping() -> None:
    role = map_claims_to_role(
        {"resource_access": {"dict-ui": {"roles": ["app-user"]}}},
        role_source="client",
        role_client_id="dict-ui",
        role_name_admin="app-admin",
        role_name_user="app-user",
        role_name_viewer="app-viewer",
    )
    assert role == AppRole.USER


def test_group_mapping() -> None:
    role = map_claims_to_role(
        {"groups": ["dict-admins"], "realm_access": {"roles": []}},
        role_source="realm",
        role_client_id="dict-ui",
        role_name_admin="admin",
        role_name_user="user",
        role_name_viewer="viewer",
        group_name_admin="dict-admins",
    )
    assert role == AppRole.ADMIN
