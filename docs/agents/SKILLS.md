# Навыки агентов

Копии навыков, пакетов и лицензий в репозитории нет. Файлы ролей ссылаются на навыки по имени из облачного каталога, например `test-driven-development` и `ponytail-review`.

## Superpowers

- Что: плагин Cursor Marketplace `obra/superpowers`.
- Имена: `using-superpowers`, `brainstorming`, `writing-plans`, `executing-plans`, `test-driven-development`, `verification-before-completion`, `requesting-code-review`, `receiving-code-review`, `systematic-debugging`, `using-git-worktrees`, `dispatching-parallel-agents`, `subagent-driven-development`, `finishing-a-development-branch`, `writing-skills`.
- Кто ставит: владелец.
- Как: в чате агента Cursor `/add-plugin superpowers`, либо найти Superpowers в маркетплейсе и установить для аккаунта.

## Ponytail

- Что: общая библиотека навыков владельца.
- Имена: `ponytail`, `ponytail-review`, `ponytail-audit`, `ponytail-debt`, `ponytail-gain`, `ponytail-help`, `ponytail-task-to-pr`.
- Как: навыки синхронизированы в облако для агентов. `ponytail-task-to-pr` загружается только по явному вызову владельца.

Облачные агенты не копируют пакеты в репозиторий. Уже запущенный агент держит версии плагинов, с которыми стартовал. После установки или синхронизации нужен новый агент.

## Если навык недоступен

Остановиться и сообщить владельцу имя навыка. Пакет в репозиторий не копировать и текст навыка не восстанавливать. Правила цикла в `AGENTS.md` остаются в силе.
