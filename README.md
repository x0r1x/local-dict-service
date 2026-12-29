# Сервис локальных справочников

UI и публичный API для ведения справочников на платформе MinIO + Hive Metastore + Apache Iceberg. Spark и Impala остаются потребителями тех же таблиц.

## Возможности

- просмотр, поиск, фильтрация, сортировка и постраничный вывод записей;
- добавление, изменение и удаление записей с проверкой схемы;
- импорт CSV/XLSX с предпросмотром и проверка ошибок, экспорт CSV/XLSX;
- создание таблиц и безопасная эволюция схемы;
- история снимков Iceberg, time travel, сравнение версий и откат;
- бизнес-история записей SCD2 с интервалами действия и датой состояния;
- роли `admin`, `user`, `viewer` через Keycloak.

## Архитектура

Подробности: [docs/architecture.md](docs/architecture.md). API: [docs/api.md](docs/api.md). Решения: [docs/decisions.md](docs/decisions.md).

## Запуск стенда

Нужны Docker и Docker Compose.

```bash
docker compose up --build
```

Сервисы:

- UI/API: http://localhost:8080
- Swagger: http://localhost:8080/api/v1/docs
- Keycloak: http://localhost:8081
- MinIO API: http://localhost:9000
- Hive Metastore: localhost:9083

Демо-пользователи Keycloak:

| Логин | Пароль | Роль |
| --- | --- | --- |
| admin | admin | admin |
| editor | editor | user |
| viewer | viewer | viewer |

Сервисный клиент: `dict-etl` / `dict-etl-secret`, роль `user`.

Администратор Keycloak: `admin` / `admin`.

## Роли

| Действие | admin | user | viewer |
| --- | --- | --- | --- |
| Просмотр, поиск, экспорт, история, time travel | да | да | да |
| Изменение записей и импорт | да | да | нет |
| Создание/удаление таблиц, схема, откат | да | нет | нет |

Роли назначаются в Keycloak. Источник ролей задаётся `ROLE_SOURCE=realm|client`. Имена ролей: `ROLE_NAME_ADMIN`, `ROLE_NAME_USER`, `ROLE_NAME_VIEWER`. Группы: `GROUP_NAME_*`. Если ролей несколько, побеждает старшая.

## Конфигурация

Основные переменные:

- `HIVE_URI`, `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`
- `KEYCLOAK_URL`, `KEYCLOAK_PUBLIC_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_AUDIENCE`, `KEYCLOAK_ISSUER`
- `IMPALA_HOST`, `IMPALA_PORT` — необязательный refresh метаданных Impala
- `SEED_DEMO` — демо-справочники `countries` и `currencies`

Пример: `deploy/.env.example`.

После изменения данных сервис вызывает `REFRESH`, после создания, удаления или смены схемы — `INVALIDATE METADATA`, если задан `IMPALA_HOST`. Ошибка Impala возвращается клиенту. Spark/Impala в compose не входят и подключаются к тем же Hive/MinIO.

Мутации API требуют `If-Match` с ETag текущего снимка. Импорт ограничен размером файла и числом строк.

## Python через uv

```bash
cd backend
uv sync --group dev --group test
uv run uvicorn dict_service.main:create_app --factory --reload --port 8080
uv run pytest tests/unit
RUN_INTEGRATION=1 uv run pytest tests/integration
RUN_E2E=1 uv run pytest tests/e2e
uv run ruff check src tests
uv run mypy
```

Интеграционные тесты требуют поднятых MinIO и Hive Metastore.

Сквозной тест сам поднимает отдельный compose-стек `dict-e2e` (Postgres, MinIO, Hive Metastore, Keycloak и приложение из Dockerfile), ждёт `/api/v1/ready` и удаляет стек после прогона. Порты: API `18080`, Keycloak `18081`, MinIO `19000`, Hive `19083`. Нужны Docker и Docker Compose. Токены берутся у Keycloak: password grant только у тестового клиента `dict-e2e`, плюс client credentials клиента `dict-etl`.

## Ограничения MVP

Нет workflow согласования. Управление ролями выполняется в Keycloak. Число записей берётся из summary снимка. Строковый фильтр сравнивается без учёта регистра после чтения снимка. Поиск, сортировка и постраничный вывод выполняются после чтения строк.
