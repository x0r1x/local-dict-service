from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from dict_service.application.ports import IdentityProvider
from dict_service.application.services import DictionaryService
from dict_service.config import Settings, get_settings
from dict_service.domain.errors import ForbiddenError, UnauthorizedError
from dict_service.domain.models import Principal
from dict_service.domain.permissions import Permission, has_permission, permissions_for
from dict_service.domain.roles import map_claims_to_role, principal_from_claims

bearer = HTTPBearer(auto_error=False)


def get_service(request: Request) -> DictionaryService:
    return request.app.state.dictionary_service


def get_identity(request: Request) -> IdentityProvider:
    return request.app.state.identity_provider


def get_principal(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    identity: Annotated[IdentityProvider, Depends(get_identity)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Principal:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise UnauthorizedError("Требуется аутентификация")
    claims = identity.validate(credentials.credentials)
    role = map_claims_to_role(
        claims,
        role_source=settings.role_source,
        role_client_id=settings.role_client_id,
        role_name_admin=settings.role_name_admin,
        role_name_user=settings.role_name_user,
        role_name_viewer=settings.role_name_viewer,
        group_name_admin=settings.group_name_admin,
        group_name_user=settings.group_name_user,
        group_name_viewer=settings.group_name_viewer,
    )
    if role is None:
        raise ForbiddenError("Нет назначенной роли приложения")
    principal = principal_from_claims(claims, role)
    if not principal.username:
        raise UnauthorizedError("В токене нет preferred_username")
    return principal


def require(permission: Permission):
    def _inner(principal: Annotated[Principal, Depends(get_principal)]) -> Principal:
        if not has_permission(principal.role, permission):
            raise ForbiddenError("Недостаточно прав")
        return principal

    return _inner


def principal_payload(principal: Principal) -> dict:
    return {
        "username": principal.username,
        "role": principal.role.value,
        "permissions": permissions_for(principal.role),
    }
