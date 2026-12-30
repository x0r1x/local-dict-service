# Правила для агентов

Общие принципы репозитория `local-dict-service`. Роли: [`.cursor/agents/`](.cursor/agents/). Цикл фичи: [`docs/features/README.md`](docs/features/README.md).

## Язык и слияние

- UI, отчёты и описания PR — на русском.
- Сливает владелец Aleksey Kashin (x0r1x). Агенты не сливают PR.

## Архитектура и сборка

- Гексагональные пакеты: `domain` / `application` / `infrastructure` / `api`.
- Backend: FastAPI и PyIceberg. Сборка через uv.

## API

- Префикс `/api/v1`. Ошибки — `application/problem+json`.
- Мутации требуют `If-Match` и `ETag`: устаревший снимок — `412`, нет заголовка — `428`.
- Для таблицы без снимка `ETag` равен `"0"`; проверка выполняется внутри блокировки.

## SCD2

- Колонки интервала `valid_from_dttm` / `valid_to_dttm` настраиваются. Открытый конец: `9999-12-31 23:59:59`.
- Служебные поля: `is_current`, `deleted_flg`, `changed_by`, `change_comment`.
- `as_of_date` — последнее состояние этого дня в `Europe/Moscow`. `as_of_dttm` — точный момент.

## Тесты UI

- Проверять каждую кнопку: happy, edge и negative.
- axe в темах «Операционный» и «Тёмный». Узкий экран 390px.
- Держать [`docs/ui-test-matrix.md`](docs/ui-test-matrix.md) в синхроне с тестами.

## Поставка

- Не делать force-push общих веток. Маленькие PR. Зелёный CI.
