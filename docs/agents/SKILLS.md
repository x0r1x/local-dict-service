# Навыки агентов

Пакеты в репозиторий не копируются. Нужны плагины на уровне аккаунта Cursor:

- Superpowers: [obra/superpowers](https://github.com/obra/superpowers), `v7.1.0` или новее.
- Ponytail: [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail), `v5.4.0` или новее.

## Установка

В чате агента Cursor:

```text
/add-plugin superpowers
```

Либо найти Superpowers в маркетплейсе плагинов и установить для аккаунта (user scope).

Ponytail установить для аккаунта из маркетплейса Cursor, если плагин там есть. Официальный путь Cursor в `INSTALL.md` пакета — хуки:

```bash
git clone --branch v5.4.0 https://github.com/DietrichGebert/ponytail
node ponytail/scripts/cursor-hooks.js install
```

Хуки пишутся в `~/.cursor/hooks.json`. Облачный агент `sessionStart` не запускает; короткое правило репозитория `.cursor/rules/ponytail.mdc` задаёт лестницу и уровень full. Навыки `ponytail-review`, `ponytail-audit` и `ponytail-debt` должны быть доступны из установленного плагина или навыков аккаунта.

После установки открыть новый агент: уже запущенная облачная ВМ держит версии плагинов, с которыми стартовала.

## Если навык недоступен

Остановиться и сообщить владельцу имя навыка. Пакет в репозиторий не копировать и текст навыка не восстанавливать. Правила цикла в `AGENTS.md` остаются в силе.
