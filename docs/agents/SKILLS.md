# Навыки агентов

Копии навыков и лицензий пакетов в репозитории нет. Файлы ролей ссылаются на навыки по имени, например `superpowers:test-driven-development` и `ponytail-review`.

`.cursor/rules/ponytail.mdc` скопирован без правок из DietrichGebert/ponytail `v5.4.0`, коммит `4b36f09c2754e7663f93afe1ee8b79b684e59356`, лицензия MIT.

## Superpowers

- Что: плагин Cursor Marketplace `obra/superpowers`, навыки Superpowers.
- Версия: `v7.1.0` или новее.
- Кто ставит: владелец.
- Как: в чате агента Cursor `/add-plugin superpowers`, либо найти Superpowers в маркетплейсе и установить для аккаунта.

## Ponytail

- Что: личные навыки владельца `ponytail-review`, `ponytail-audit` и `ponytail-debt`, синхронизированные в облако.
- Версия: [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) `v5.4.0` или новее.
- Как: положить эти навыки в `~/.cursor/skills/` и включить Settings → Agents → Sync Skills for Cloud Agents.

Облачные агенты не копируют `~/.agents/skills`. Уже запущенный агент держит версии плагинов, с которыми стартовал. После установки или синхронизации нужен новый агент.

## Если навык недоступен

Остановиться и сообщить владельцу имя навыка. Пакет в репозиторий не копировать и текст навыка не восстанавливать. Правила цикла в `AGENTS.md` остаются в силе.
