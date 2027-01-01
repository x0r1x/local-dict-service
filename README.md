# Сервис локальных справочников

UI и публичный API для ведения справочников на платформе MinIO + Hive Metastore + Apache Iceberg. Spark и Impala остаются потребителями тех же таблиц.

## Возможности

- просмотр, поиск, фильтрация, сортировка и постраничный вывод записей;
- добавление, изменение и удаление записей с проверкой схемы;
- импорт CSV/XLSX с предпросмотром и проверка ошибок, экспорт CSV/XLSX;
- создание таблиц и безопасная эволюция схемы;
- история снимков Iceberg, time travel, сравнение версий и откат;
- бизнес-история записей SCD2 с интервалами действия, срезом на конец дня и точным моментом;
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
- Hive Metastore: localhost:9083 (на стенде каталог во встроенном Derby)

На стенде Hive Metastore хранит каталог во встроенном Derby контейнера. В проде сервис подключается к внешнему HMS заказчика через `HIVE_URI`; отдельной СУБД HMS в поставке нет.

Демо-пользователи Keycloak:

| Логин | Пароль | Роль |
| --- | --- | --- |
| admin | admin | admin |
| editor | editor | user |
| viewer | viewer | viewer |

Сервисный клиент: `dict-etl` / `dict-etl-secret`, роль `user`.

Администратор Keycloak: `admin` / `admin`.

## Схемы справочников

Сервис схемы не создаёт. Разрешённые схемы — то, что каталог показывает технической учётке сервиса (`list_namespaces`). Права на схемы выдаёт администратор системы.

На стенде Hive Metastore без авторизации, поэтому видны все базы: `dicts` и `ops` (их создаёт compose `hive-init` от администратора) и `default` (её создаёт сам Hive). `hive-init` задаёт LOCATION `default` = `s3a://warehouse/default.db`. Это свойство незащищённого стенда. `app` ходит в MinIO ключом `dict-service`, не root.

В проде список задают гранты администратора. Минимум: Ranger select/update/create/drop/alter на разрешённые базы, без CREATE DATABASE; S3 — ListBucket с prefix, GetObject, PutObject, DeleteObject и multipart abort/list на location этих баз. Полный текст — [`docs/deployment/grants.md`](docs/deployment/grants.md).

В форме создания справочника схему выбирают в combobox: можно ввести часть имени. Поиск только по списку каталога, новую схему из UI создать нельзя.

## Экраны

Снимки интерфейса лежат в [docs/screenshots](docs/screenshots):

- `01_keycloak_login.png` — вход через Keycloak
- `02_dictionaries_list.png` — список справочников и текущие записи
- `03_records_search_filter.png` — поиск и фильтр записей
- `04_record_edit_effective_date.png` — форма записи с датой действия
- `05_create_dictionary_schema.png` — создание справочника, тип историзации и имена колонок интервала
- `06_import_preview.png` — предпросмотр импорта
- `07_import_validation_errors.png` — ошибки проверки импорта
- `08_record_version_history.png` — версии SCD2 одной записи
- `09_state_as_of_date.png` — состояние на конец бизнес-дня
- `10_snapshot_history_diff_rollback.png` — снимки Iceberg, сравнение и откат
- `11_swagger_ui.png` — Swagger UI
- `12_viewer_disabled_actions.png` — роль viewer с недоступными действиями
- `tailwind_02_ops_records.png` — тема «Операционный»
- `tailwind_03_dark_records.png` — тема «Тёмный»
- `tailwind_04_dark_create.png` — создание справочника в тёмной теме
- `tailwind_06_ops_create.png` — создание справочника в теме «Операционный»
- `tailwind_05_viewer.png` — роль viewer

Матрица UI-проверок: [docs/ui-test-matrix.md](docs/ui-test-matrix.md).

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
- `SEED_DEMO` — демо-справочники `countries`, `currencies` и историзируемый `products`
- `BUSINESS_TIMEZONE` — часовой пояс бизнес-даты SCD2, по умолчанию `Europe/Moscow`

Пример: `deploy/.env.example`.

После изменения данных сервис вызывает `REFRESH`, после создания, удаления или смены схемы — `INVALIDATE METADATA`, если задан `IMPALA_HOST`. Ошибка Impala возвращается клиенту. Spark/Impala в compose не входят и подключаются к тем же Hive/MinIO.

Мутации API требуют `If-Match` с ETag справочника: снимок или `"0"`, если снимка ещё нет. Импорт ограничен размером файла и числом строк.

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

Сквозной тест сам поднимает отдельный compose-стек `dict-e2e` (MinIO, Hive Metastore на Derby, Keycloak и приложение из Dockerfile), ждёт `/api/v1/ready` и удаляет стек после прогона. Порты: API `18080`, Keycloak `18081`, MinIO `19000`, Hive `19083`. Нужны Docker и Docker Compose. Токены берутся у Keycloak: password grant только у тестового клиента `dict-e2e`, плюс client credentials клиента `dict-etl`.

## Ограничения MVP

Нет workflow согласования. Управление ролями выполняется в Keycloak. Число записей берётся из summary снимка. Строковый фильтр сравнивается без учёта регистра после чтения снимка. Поиск, сортировка и постраничный вывод выполняются после чтения строк.
