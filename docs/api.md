# API

Базовый префикс: `/api/v1`. Спецификация: `/api/v1/openapi.json`, Swagger UI: `/api/v1/docs`, ReDoc: `/api/v1/redoc`. Файл `docs/openapi.json` зафиксирован в репозитории.

Ошибки возвращаются как `application/problem+json` (RFC 9457): `type`, `title`, `status`, `detail`, `instance`.

## Аутентификация

Пользовательский токен (password grant только для примеров; UI использует Authorization Code + PKCE):

```bash
TOKEN=$(curl -s -X POST "$KEYCLOAK/realms/dictionaries/protocol/openid-connect/token" \
  -d grant_type=password -d client_id=dict-ui -d username=admin -d password=admin \
  | jq -r .access_token)
```

Машинный доступ (client credentials):

```bash
TOKEN=$(curl -s -X POST "$KEYCLOAK/realms/dictionaries/protocol/openid-connect/token" \
  -d grant_type=client_credentials \
  -d client_id=dict-etl \
  -d client_secret=dict-etl-secret \
  | jq -r .access_token)
```

## Примеры curl

```bash
curl -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/dictionaries

curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:8080/api/v1/dictionaries/countries/records?page=1&page_size=25&search=RU&sort_by=code&sort_dir=asc"

curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:8080/api/v1/dictionaries/countries/records?snapshot_id=123"

curl -X POST http://localhost:8080/api/v1/dictionaries/countries/records/bulk \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"items":[{"code":"UZ","name":"Узбекистан","iso3":"UZB"}],"comment":"etl"}'
```

## Пример Python

```python
import httpx

token = httpx.post(
    "http://localhost:8081/realms/dictionaries/protocol/openid-connect/token",
    data={
        "grant_type": "client_credentials",
        "client_id": "dict-etl",
        "client_secret": "dict-etl-secret",
    },
).json()["access_token"]

rows = httpx.get(
    "http://localhost:8080/api/v1/dictionaries/countries/records",
    headers={"Authorization": f"Bearer {token}"},
    params={"page": 1, "page_size": 50, "sort_by": "code"},
).json()
print(rows["total"])
```

Пагинация: `page`, `page_size`. Фильтр: `filter_field`, `filter_value`. Сортировка: `sort_by`, `sort_dir`. Time travel: `snapshot_id` или `as_of`.

Для схемы поддерживается `If-Match` с ETag текущего снимка.
