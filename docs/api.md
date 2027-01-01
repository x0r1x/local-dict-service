# API

Базовый префикс: `/api/v1`. `GET /api/v1/config` возвращает адрес Keycloak, часовой пояс, окружение, версию и сборку для строки состояния интерфейса. Спецификация: `/api/v1/openapi.json`, Swagger UI: `/api/v1/docs`, ReDoc: `/api/v1/redoc`. Файл `docs/openapi.json` зафиксирован в репозитории.

Ошибки возвращаются как `application/problem+json` (RFC 9457): `type`, `title`, `status`, `detail`, `instance`. У ответов 422 поле `errors` — список `{field, code, msg}`: `field` — имя поля или `null`, `code` — машинный код, `msg` — текст ошибки. Прежний объект `details` (например `fields`, строки импорта) лежит в extension `details`; если объекта не было, `details` равен `null`. Текст `detail` не меняется.

## Аутентификация

UI входит через Authorization Code + PKCE. У публичного клиента `dict-ui` отключён Direct Access Grants. Password grant разрешён только тестовому клиенту `dict-e2e` и используется сквозным тестом.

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

ETAG=$(curl -sI -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/dictionaries/countries | awk -F': ' 'tolower($1)=="etag"{print $2}' | tr -d '\r')

curl -X POST http://localhost:8080/api/v1/dictionaries/countries/records/bulk \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -H "If-Match: $ETAG" \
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

`GET /schemas` возвращает схемы, которые каталог показывает учётке сервиса: `{"items":[{"name":"default"},{"name":"dicts"},{"name":"ops"}]}`. Право: `dict.create`. Пустой список — `200 {"items":[]}`. Поиска на сервере нет.

`POST /dictionaries` требует поле `schema` — точное имя из этого списка. В ответе и в `GET /dictionaries` есть `schema` и `qualified_name` вида `<schema>.<name>`. `location` новой таблицы — LOCATION базы из каталога плюс имя. Нет схем, схема недоступна, LOCATION базы пуст или каталог отказал в создании таблицы — `403` `application/problem+json`. Пустое или отсутствующее `schema` — `422`. Повтор имени в любой схеме из списка — `409`.

Пагинация: `page`, `page_size`. Фильтр: `filter_field`, `filter_value`. Сортировка: `sort_by`, `sort_dir` (`asc` или `desc`). Time travel: `snapshot_id` или `as_of`. Одна запись: `GET /dictionaries/{name}/records/lookup?code=RU`.

`GET /dictionaries/{name}` и `GET /dictionaries/{name}/records` возвращают ETag снимка: идентификатор текущего снимка либо `"0"`, если снимка ещё нет. `GET .../records/lookup`, `POST` и `PUT` записи возвращают сильный ETag строки: SHA-256 канонического JSON, значение в кавычках. Список кладёт `record_keys` вровень с `items` и карту `record_etags`. Ключ — JSON-массив значений первичного ключа, для SCD2 в массив добавляется `valid_from` в UTC с `Z` и полной точностью до микросекунд. Клиент использует ключ из `record_keys` как есть и не собирает его из полей строки. Поле `etag` в элемент `items` не добавляется.

`POST` создания записи не требует `If-Match` и не сравнивает присланный заголовок. Повтор ключа — `409` `application/problem+json`, `code` = `duplicate_key`. `PUT` и `DELETE` записи требуют `If-Match`: нет заголовка — `428`. В переходном периоде принимается ETag этой записи или текущий ETag снимка. `*`, слабый тег `W/` и иное значение — `412`. Схема, commit импорта, rollback, purge и удаление справочника по-прежнему требуют ETag снимка. Bulk upsert остаётся на ETag снимка. Пустой справочник без снимка остаётся в списке и удаляется тем же `DELETE`, вместе с таблицей и объектами в хранилище.

Справочник по умолчанию историзируется как SCD2. Текущие версии: `GET .../records`. `as_of_date=YYYY-MM-DD` возвращает состояние на конец бизнес-дня: версия, у которой `valid_from` раньше следующей полуночи и `valid_to` не раньше этой полуночи. Версия, открытая и закрытая в тот же день, и запись, удалённая в течение дня, в этот срез не попадают. `as_of_dttm` возвращает точное состояние на момент. `as_of`, `as_of_dttm` и `effective_at` принимаются только с явным часовым поясом или `Z`; значение без зоны отклоняется с `422`. UI вводит момент в `BUSINESS_TIMEZONE` и отправляет UTC с `Z`. Метки времени хранятся в UTC с точностью до микросекунды. Граница бизнес-дня считается в `BUSINESS_TIMEZONE`, по умолчанию `Europe/Moscow`. Два изменения одного ключа с одной меткой времени отклоняются с `409`. История версий ключа: `GET .../records/history?sku=...`. `granularity=version` или без параметра возвращает массив плоских строк записи. `granularity=day` возвращает конверты `{"day","record"}`: `day` — бизнес-дата среза `ГГГГ-ММ-ДД`, `record` — копия строки без добавленных ключей. Дни без версии на конец суток в ответе отсутствуют. Изменения принимают `effective_at`. Логическое удаление закрывает версию. Физическая очистка ключа доступна администратору: `DELETE .../records/purge`.

Ошибки валидации FastAPI тоже отдаются как `application/problem+json` со списком `errors` вида `{field, code, msg}` (`code` равен pydantic `type`, `field` — последний строковый элемент `loc`, кроме `body`). Успешный `POST .../import/validate` по-прежнему возвращает `ImportValidationOut`. При ошибках commit импорта строки `{row, message, details}` лежат в `details.errors`. Загрузка импорта ограничена размером файла и числом строк. Экспорт экранирует значения, начинающиеся с `=`, `+`, `-`, `@`.
