from typing import Any

import jwt
from jwt import PyJWKClient, PyJWTError

from dict_service.config import Settings
from dict_service.domain.errors import UnauthorizedError


class KeycloakTokenValidator:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._jwks = PyJWKClient(settings.jwks_url, cache_keys=True, lifespan=300)

    def validate(self, token: str) -> dict[str, Any]:
        try:
            signing_key = self._jwks.get_signing_key_from_jwt(token)
            return jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256"],
                audience=self._settings.keycloak_audience,
                issuer=self._settings.keycloak_issuer,
                options={"require": ["exp", "iss", "aud"]},
            )
        except PyJWTError as exc:
            raise UnauthorizedError("Недействительный токен") from exc


class FakeTokenValidator:
    def __init__(self, tokens: dict[str, dict[str, Any]] | None = None) -> None:
        self.tokens = tokens or {}

    def register(self, token: str, claims: dict[str, Any]) -> None:
        self.tokens[token] = claims

    def validate(self, token: str) -> dict[str, Any]:
        if token not in self.tokens:
            raise UnauthorizedError("Недействительный токен")
        return self.tokens[token]
