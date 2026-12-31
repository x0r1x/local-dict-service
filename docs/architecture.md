# Архитектура

Сервис построен как монорепозиторий с гексагональной архитектурой. Зависимости направлены внутрь: домен не знает про FastAPI, PyIceberg и Keycloak.

## Карта пакетов

```
backend/src/dict_service/
  domain/            сущности, типы полей, правила валидации, политика ролей
    scd/             стратегии историзации
      base.py        интерфейс ScdStrategy, ChangeSet, ValidityInterval
      scd1/          SCD Type 1: перезапись и физическое удаление
      scd2/          SCD Type 2: интервалы действия и логическое удаление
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

Сервис схемы не создаёт. Разрешённые схемы — свежий `catalog.list_namespaces()` учётки сервиса, без allowlist и без исключения `default`. Перед созданием таблицы имя должно быть в этом списке, и namespace должен открыться. Новая таблица пишется в LOCATION базы из каталога плюс имя таблицы. Существующая таблица читается и удаляется по `table.location()`. Справочник хранит `schema` и `qualified_name`. UI фильтрует уже полученный список на клиенте. Процесс `app` ходит в MinIO ключом `dict-service`. Гранты: [`docs/deployment/grants.md`](deployment/grants.md).

## Историзация записей

Тип историзации хранится у справочника. Фабрика `application/scd_factory.py` выбирает стратегию:

- `historized=false` → `Scd1Strategy`: изменение перезаписывает строку, удаление физическое.
- `historized=true` → `Scd2Strategy`: изменение закрывает текущий интервал и открывает новую версию, удаление логическое.

Стратегия только планирует `ChangeSet` (`inserts`, `updates`, `deletes`, `replace_all`) и проверяет инварианты. Сервис передаёт план в `DictionaryRepository.apply_changeset`, адаптер применяет его одним overwrite. Адаптер не выбирает правила SCD.

Новый тип, например SCD3 или SCD4, добавляется отдельным пакетом в `domain/scd/`, реализует `ScdStrategy` и регистрируется в фабрике. Доменные стратегии не импортируют FastAPI, PyIceberg и Keycloak.

Для SCD2 `as_of_date` — бизнес-дата. Конец дня — следующая полночь в `BUSINESS_TIMEZONE` (по умолчанию `Europe/Moscow`), переведённая в UTC. Версия попадает в срез, если `valid_from < граница` и `valid_to >= граница`. `as_of_dttm` проверяет полуинтервал `[valid_from, valid_to)` в UTC. Публичный API принимает момент только с зоной или `Z` и отклоняет наивное значение. Каждый поток процесса держит свой клиент Hive Metastore: `HiveCatalog` не потокобезопасен. Несколько worker или реплик держат отдельные клиенты; конфликт commit Iceberg возвращается как `409`. Одинаковые метки времени одного ключа отклоняются: микросекунды упорядочивают разные изменения, отдельная колонка номера версии не нужна.
