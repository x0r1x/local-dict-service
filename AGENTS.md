# AGENTS.md

Краткие правила для любого агента или инструмента, который работает с этим кодом.

## Сборка

Backend собирается через uv. Из каталога `backend`:

```bash
uv sync --group dev --group test
```

## Тесты

Из каталога `backend`:

```bash
uv run pytest tests/unit
RUN_INTEGRATION=1 uv run pytest tests/integration
RUN_E2E=1 uv run pytest tests/e2e
```

Интеграционные тесты требуют поднятых MinIO и Hive Metastore. Сквозной тест сам поднимает compose-стек `dict-e2e`.

Playwright: сначала стенд `docker compose up --build` из корня репозитория, затем из каталога `frontend`:

```bash
npm ci
npx playwright install chromium
npm run test:e2e
```

Конфиг: `frontend/playwright.config.ts`, базовый URL `http://localhost:8080`.

## Стенд

Нужны Docker и Docker Compose. Из корня репозитория:

```bash
docker compose up --build
```

Корневой `docker-compose.yml` подключает `deploy/docker-compose.yml`. UI/API: `http://localhost:8080`.

## Архитектура

Гексагональные пакеты в `backend/src/dict_service/`: `domain` / `application` / `infrastructure` / `api`. Зависимости: `api` → `application` → `domain`; `infrastructure` реализует порты `application`. Frontend: `frontend/src/` (`app/`, `pages/`, `features/`, `shared/`).

## SCD1 и SCD2

- `historized=false` — SCD1: перезапись строки и физическое удаление.
- `historized=true` — SCD2: интервалы действия. Колонки по умолчанию `valid_from_dttm` / `valid_to_dttm`, имена настраиваются. Открытый конец: `9999-12-31 23:59:59`.
- `as_of_date` — состояние на конец бизнес-дня в `BUSINESS_TIMEZONE` (по умолчанию `Europe/Moscow`). `as_of_dttm` — точный момент.

## API

Префикс `/api/v1`. Ошибки — `application/problem+json`. Подробности: [`docs/api.md`](docs/api.md).

Мутации записей, схемы, импорта, отката и удаления таблицы требуют `If-Match` с ETag текущего снимка. Нет заголовка — `428`, несовпадение — `412`. На этой ветке `GET /api/v1/dictionaries/{name}` ставит `ETag` только если снимок есть; без снимка мутация с `If-Match` отвечает `412`.

## UI

Tailwind v4 и shadcn. Интерфейс на русском (`frontend/index.html`, `lang="ru"`). Даты в UI: `DD.MM.YYYY`.

## Схемы справочников

Сервис схемы не создаёт. Разрешённые схемы — то, что каталог показывает технической учётке сервиса (`list_namespaces`). Права на схемы выдаёт администратор системы.

На стенде Hive Metastore без авторизации, поэтому видны все базы: `dicts` и `ops` (их создаёт compose `hive-init` от администратора) и `default` (её создаёт сам Hive). `hive-init` задаёт LOCATION `default` = `s3a://warehouse/default.db`. Это свойство незащищённого стенда. `app` ходит в MinIO ключом `dict-service`, не root.

В проде список задают гранты администратора. Минимум: Ranger select/update/create/drop/alter на разрешённые базы, без CREATE DATABASE; S3 — ListBucket с prefix, GetObject, PutObject, DeleteObject и multipart abort/list на location этих баз. Полный текст — [`docs/deployment/grants.md`](docs/deployment/grants.md).

В форме создания справочника схему выбирают в combobox: можно ввести часть имени. Поиск только по списку каталога, новую схему из UI создать нельзя.
