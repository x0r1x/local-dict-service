# Архитектура

Сервис построен как монорепозиторий с гексагональной архитектурой. Зависимости направлены внутрь: домен не знает про FastAPI, PyIceberg и Keycloak.

## Карта пакетов

```
backend/src/dict_service/
  domain/            сущности, типы полей, правила валидации, политика ролей
  application/       сценарии и порты (репозиторий, история снимков, импорт/экспорт, IdP)
  infrastructure/    адаптеры PyIceberg+Hive+MinIO, Impala, Keycloak, CSV/XLSX
  api/               FastAPI-роутеры, DTO, DI, RFC 9457
frontend/src/
  app/ pages/ features/ shared/
deploy/              docker-compose, Hive, Keycloak
docs/                архитектура, API, решения
```

## Слои

- **Domain** — чистая бизнес-логика.
- **Application** — сценарии справочников, записей, схемы, импорта и истории.
- **Infrastructure** — реализации портов.
- **API** — HTTP-адаптер `/api/v1`.

## Правила зависимостей

`api` → `application` → `domain`.  
`infrastructure` реализует порты `application`.  
`domain` не импортирует внешние фреймворки.

```mermaid
flowchart LR
  UI[React UI] --> API[FastAPI /api/v1]
  ETL[ETL / Spark] --> API
  API --> APP[Application services]
  APP --> DOM[Domain]
  APP --> ICE[PyIceberg Hive + MinIO]
  APP --> KC[Keycloak JWKS]
  APP --> IMP[Impala REFRESH / INVALIDATE]
```

Инварианты записи: первичный ключ и unique-поля проверяются сервисом, запись сериализуется на таблицу, конфликт commit Iceberg отдаётся как `409`. Фильтры Iceberg собираются expression-объектами.
