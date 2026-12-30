from datetime import UTC, datetime, timedelta

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

from dict_service.config import Settings
from dict_service.domain.errors import UnauthorizedError
from dict_service.infrastructure.keycloak import KeycloakTokenValidator


class _Key:
    def __init__(self, key) -> None:
        self.key = key


def _validator(public_key) -> KeycloakTokenValidator:
    settings = Settings(
        keycloak_issuer="http://localhost:8081/realms/dictionaries",
        keycloak_audience="dict-api",
    )
    validator = KeycloakTokenValidator(settings)
    validator._jwks.get_signing_key_from_jwt = lambda token: _Key(public_key)  # type: ignore[method-assign]
    return validator


def _token(private_key, **overrides) -> str:
    now = datetime.now(UTC)
    claims = {
        "sub": "user-1",
        "preferred_username": "editor",
        "iss": "http://localhost:8081/realms/dictionaries",
        "aud": "dict-api",
        "exp": now + timedelta(minutes=5),
        "iat": now,
    }
    claims.update(overrides)
    return jwt.encode(claims, private_key, algorithm="RS256")


def test_valid_token_is_accepted() -> None:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    validator = _validator(private_key.public_key())
    claims = validator.validate(_token(private_key))
    assert claims["preferred_username"] == "editor"


def test_rejects_bad_signature_audience_issuer_expiry_and_alg_none() -> None:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    other_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    validator = _validator(private_key.public_key())

    for token in (
        _token(other_key),
        _token(private_key, aud="other-api"),
        _token(private_key, iss="http://evil.example/realms/dictionaries"),
        _token(private_key, exp=datetime.now(UTC) - timedelta(minutes=1)),
        jwt.encode(
            {
                "sub": "user-1",
                "iss": "http://localhost:8081/realms/dictionaries",
                "aud": "dict-api",
                "exp": datetime.now(UTC) + timedelta(minutes=5),
            },
            key="",
            algorithm="none",
        ),
    ):
        try:
            validator.validate(token)
            raise AssertionError("token must be rejected")
        except UnauthorizedError:
            pass
