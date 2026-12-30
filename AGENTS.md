# Правила для агентов

Общие принципы репозитория `local-dict-service`. Роли: [`.cursor/agents/`](.cursor/agents/). Цикл фичи: [`docs/features/README.md`](docs/features/README.md). Навыки: [`docs/agents/SKILLS.md`](docs/agents/SKILLS.md).

Правило владельца сильнее умолчания пакета навыков. Конфликты перечислены ниже.

Каждая роль и рабочий поток выполняются на grok-4.7 с reasoning effort high.

## Required skills

Координатор до работы загружает эти навыки инструментом skill. Имена — как в облачном каталоге.

- `using-superpowers` — в начале работы, чтобы найти и загрузить нужные навыки.
- `dispatching-parallel-agents` — когда две и больше независимые задачи можно вести параллельно.
- `subagent-driven-development` — когда план исполняется через субагентов.
- `finishing-a-development-branch` — только до открытия или обновления PR. Слияние делает владелец.

`ponytail-task-to-pr` — только по явному вызову владельца.

## Язык и слияние

- UI, отчёты и описания PR — на русском.
- Сливает владелец Aleksey Kashin (x0r1x). Агенты не сливают PR.

## Архитектура и сборка

- Гексагональные пакеты: `domain` / `application` / `infrastructure` / `api`.
- Backend: FastAPI и PyIceberg. Сборка через uv.

## API

- Префикс `/api/v1`. Ошибки — `application/problem+json`.
- Мутации требуют `If-Match` и `ETag`: устаревший снимок — `412`, нет заголовка — `428`.
- Контракт `ETag` и `If-Match` бери из [`docs/api.md`](docs/api.md) и кода на ветке, которую меняешь. `ETag` `"0"` для таблицы без снимка применяй только если эта ветка уже так реализует.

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

## Цикл

Порядок: Architect → Tester фаза 1 → Developer → Reviewer → Tester фаза 2.

RETURN или FAIL возвращает работу Developer, либо Architect, если ошибка в спецификации. Не больше 3 циклов, затем остановка и эскалация владельцу.

PR готов к слиянию владельцем только при зелёном CI, Reviewer APPROVE и Tester PASS.

Замечание ревьюера, которое повторилось дважды, становится детерминированной проверкой: правило lint, тест или шаг CI.

## Координатор

Координатор пишет код не сам, а ведёт цикл. Каждая роль и рабочий поток выполняются на grok-4.7 с reasoning effort high.

Навыки Superpowers берутся из плагина маркетплейса, навыки Ponytail — из общей библиотеки навыков владельца. Копий пакетов в репозитории нет. Если навык недоступен, координатор останавливается и сообщает владельцу. Копии пакетов в репозиторий не класть.

## Роли и навыки

| Роль | Навыки |
| --- | --- |
| Координатор | `using-superpowers`, `dispatching-parallel-agents`, `subagent-driven-development`; `finishing-a-development-branch` только до открытия или обновления PR |
| Architect | `brainstorming` только на воротах дизайна владельца, `writing-plans`, `ponytail` |
| Tester | `test-driven-development`, `verification-before-completion` |
| Developer | `ponytail` всегда для всего кода, `executing-plans`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `receiving-code-review` |
| Reviewer | `ponytail-review`, `requesting-code-review`. Readonly |

Architect пишет `spec.md` и `plan.md`. Новый дизайн или архитектура требуют одобрения владельца. Вопросы brainstorming идут владельцу только на этих воротах. Шаги из уже одобренного `docs/ux/ux-plan.md` нового одобрения не требуют.

## Конфликты с пакетами

- `finishing-a-development-branch` предлагает merge, PR или оставить ветку. Побеждает правило владельца: агент только открывает или обновляет PR и не сливает.
- `brainstorming` задаёт вопросы партнёру до сборки. Побеждает правило владельца: вопросы владельцу только для нового дизайна или архитектуры. Одобренный `docs/ux/ux-plan.md` нового одобрения не требует.
- `ponytail-task-to-pr` допускает до 10 кругов ревью. Побеждает правило владельца: не больше 3 циклов, затем эскалация. Навык загружается только по явному вызову владельца.
- Ponytail: «trivial changes need none» для тестов. Побеждает правило владельца: каждая кнопка, happy, edge и negative, axe в обеих темах, 390px, синхрон `docs/ui-test-matrix.md`.
- Облачный агент не запускает `sessionStart`. Superpowers ставит владелец плагином маркетплейса Cursor. Ponytail берётся из общей библиотеки навыков владельца. Если навык не загрузился, работа останавливается: пакет в репозиторий не копировать.
