# Правила для агентов

Общие принципы репозитория `local-dict-service`. Роли: [`.cursor/agents/`](.cursor/agents/). Цикл фичи: [`docs/features/README.md`](docs/features/README.md). Навыки: [`docs/agents/SKILLS.md`](docs/agents/SKILLS.md).

Правило владельца сильнее умолчания пакета навыков. Конфликты перечислены ниже.

Каждая роль и рабочий поток выполняются на grok-4.7 с reasoning effort high.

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

## Цикл

Порядок: Architect → Tester фаза 1 → Developer → Reviewer → Tester фаза 2.

RETURN или FAIL возвращает работу Developer, либо Architect, если ошибка в спецификации. Не больше 3 циклов, затем остановка и эскалация владельцу.

PR готов к слиянию владельцем только при зелёном CI, Reviewer APPROVE и Tester PASS.

Замечание ревьюера, которое повторилось дважды, становится детерминированной проверкой: правило lint, тест или шаг CI.

## Координатор

Координатор пишет код не сам, а ведёт цикл. Навыки:

- `superpowers:using-superpowers`
- `superpowers:dispatching-parallel-agents`
- `superpowers:subagent-driven-development`
- `superpowers:finishing-a-development-branch` — только до открытия или обновления PR. Слияние делает владелец.

Навыки Superpowers берутся из плагина маркетплейса, навыки Ponytail — из личных навыков владельца, синхронизированных в облако. Копий пакетов в репозитории нет. Если навык недоступен, координатор останавливается и сообщает владельцу. Копии пакетов в репозиторий не класть.

## Роли и навыки

| Роль | Навыки |
| --- | --- |
| Architect | `superpowers:brainstorming`, `superpowers:writing-plans`; лестница ponytail в дизайне |
| Tester | фаза 1: `superpowers:test-driven-development`; фаза 2: `superpowers:verification-before-completion` |
| Developer | `superpowers:executing-plans`, `superpowers:test-driven-development`, `superpowers:systematic-debugging`, `superpowers:using-git-worktrees` где уместно; ponytail всегда на уровне full |
| Reviewer | `superpowers:requesting-code-review`, `superpowers:receiving-code-review`, `ponytail-review` на каждом diff |

Периодически: `ponytail-audit` один раз на веху плана; `ponytail-debt` для отложенных `shortcut:`.

Architect пишет `spec.md` и `plan.md` навыками `superpowers:brainstorming` и `superpowers:writing-plans`. Новый дизайн или архитектура требуют одобрения владельца. Вопросы brainstorming идут владельцу только на этих воротах. Шаги из уже одобренного `docs/ux/ux-plan.md` нового одобрения не требуют.

## Конфликты с пакетами

- `superpowers:finishing-a-development-branch` предлагает merge, PR или оставить ветку. Побеждает правило владельца: агент только открывает или обновляет PR и не сливает.
- `superpowers:brainstorming` задаёт вопросы партнёру до сборки. Побеждает правило владельца: вопросы владельцу только для нового дизайна или архитектуры. Одобренный `docs/ux/ux-plan.md` нового одобрения не требует.
- `ponytail-task-to-pr` допускает до 10 кругов ревью. Побеждает правило владельца: не больше 3 циклов, затем эскалация.
- Ponytail: «trivial changes need none» для тестов. Побеждает правило владельца: каждая кнопка, happy, edge и negative, axe в обеих темах, 390px, синхрон `docs/ui-test-matrix.md`.
- Облачный агент не запускает `sessionStart`. Superpowers ставит владелец плагином маркетплейса Cursor. Если навык не загрузился, работа останавливается: пакет в репозиторий не копировать.
- Хуки Ponytail для Cursor в облаке не получают `sessionStart`. В репозитории лежит `.cursor/rules/ponytail.mdc` из релиза `v5.4.0` без правок. Навыки `ponytail-review`, `ponytail-audit` и `ponytail-debt` берутся из личных навыков владельца, синхронизированных в облако. Облачный агент не копирует `~/.agents/skills`.
