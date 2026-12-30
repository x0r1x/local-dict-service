# Навыки агентов

Пакеты лежат в репозитории, чтобы облачной ВМ не ставить плагин. Содержимое навыков совпадает с опубликованным релизом.

## Superpowers

- Источник: https://github.com/obra/superpowers
- Версия: `v7.1.0`
- Коммит: `522986dabe61efd8bee711a6ffe30df679cf6195`
- Лицензия: [`vendor/superpowers/LICENSE`](../../vendor/superpowers/LICENSE)
- Куда скопировано: `.cursor/skills/<имя>/` — каталог навыков проекта в Cursor. Официальная установка в Cursor — `/add-plugin superpowers`; плагин читает `skills/` и хук `sessionStart`. Облачный агент `sessionStart` не запускает, поэтому навыки вендорятся в проект.

Обновление:

```bash
git clone --depth 1 --branch vX.Y.Z https://github.com/obra/superpowers.git /tmp/superpowers
# заменить каталоги Superpowers в .cursor/skills/ содержимым /tmp/superpowers/skills/
cp /tmp/superpowers/LICENSE vendor/superpowers/LICENSE
```

Затем обновить версию и коммит в этом файле. Текст навыков не править.

## Ponytail

- Источник: https://github.com/DietrichGebert/ponytail
- Версия: `v5.4.0`
- Коммит: `4b36f09c2754e7663f93afe1ee8b79b684e59356`
- Лицензия: [`vendor/ponytail/LICENSE`](../../vendor/ponytail/LICENSE)
- Опубликованный компактный `AGENTS.md`: [`vendor/ponytail/AGENTS.md`](../../vendor/ponytail/AGENTS.md)
- Куда скопировано: `.cursor/rules/ponytail.mdc` — официальный вариант Cursor без хуков; навыки `.cursor/skills/ponytail*`. Хуки Cursor для Ponytail в облаке не получают `sessionStart`, поэтому выбран путь правила из `INSTALL.md`.

Обновление:

```bash
git clone --depth 1 --branch vX.Y.Z https://github.com/DietrichGebert/ponytail.git /tmp/ponytail
cp /tmp/ponytail/.cursor/rules/ponytail.mdc .cursor/rules/ponytail.mdc
# заменить каталоги ponytail* в .cursor/skills/
cp /tmp/ponytail/LICENSE vendor/ponytail/LICENSE
cp /tmp/ponytail/AGENTS.md vendor/ponytail/AGENTS.md
```

Затем перенести тот же текст `AGENTS.md` пакета в корневой `AGENTS.md` и обновить версию и коммит здесь. Текст навыков и правила не править.

## Журнал долга

`ponytail-debt` пишет журнал в [`docs/ponytail-debt.md`](../ponytail-debt.md).
