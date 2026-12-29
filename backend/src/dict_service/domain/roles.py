from typing import Any

from dict_service.domain.models import Principal
from dict_service.domain.permissions import ROLE_RANK, AppRole


def _split_names(value: str) -> set[str]:
    return {item.strip() for item in value.split(",") if item.strip()}


def _as_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value]
    if isinstance(value, (list, tuple, set)):
        return [str(item) for item in value]
    return []


def extract_role_names(
    claims: dict[str, Any],
    *,
    role_source: str,
    role_client_id: str,
) -> set[str]:
    names: set[str] = set()
    if role_source == "client":
        resource_access = claims.get("resource_access") or {}
        client_block = resource_access.get(role_client_id) or {}
        names.update(_as_list(client_block.get("roles")))
    else:
        realm_access = claims.get("realm_access") or {}
        names.update(_as_list(realm_access.get("roles")))
    names.update(_as_list(claims.get("groups")))
    return names


def map_claims_to_role(
    claims: dict[str, Any],
    *,
    role_source: str,
    role_client_id: str,
    role_name_admin: str,
    role_name_user: str,
    role_name_viewer: str,
    group_name_admin: str = "",
    group_name_user: str = "",
    group_name_viewer: str = "",
) -> AppRole | None:
    names = extract_role_names(claims, role_source=role_source, role_client_id=role_client_id)
    mapping = {
        AppRole.ADMIN: {role_name_admin} | _split_names(group_name_admin),
        AppRole.USER: {role_name_user} | _split_names(group_name_user),
        AppRole.VIEWER: {role_name_viewer} | _split_names(group_name_viewer),
    }
    matched: list[AppRole] = []
    for role, aliases in mapping.items():
        aliases.discard("")
        if names & aliases:
            matched.append(role)
    if not matched:
        return None
    return max(matched, key=lambda role: ROLE_RANK[role])


def principal_from_claims(claims: dict[str, Any], role: AppRole) -> Principal:
    username = str(claims.get("preferred_username") or claims.get("sub") or "").strip()
    return Principal(username=username, role=role, claims=claims)
