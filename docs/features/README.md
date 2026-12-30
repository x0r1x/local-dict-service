# Артефакты фичи

Каталог: `docs/features/<NNN-slug>/`. Навыки ролей: [`AGENTS.md`](../../AGENTS.md) и [`docs/agents/SKILLS.md`](../agents/SKILLS.md).

| Файл | Кто пишет |
| --- | --- |
| `spec.md` | Architect |
| `plan.md` | Architect |
| `test-report.md` | Tester |
| `review.md` | Reviewer возвращает текст; координатор сохраняет |

## Цикл

Порядок: Architect → Tester фаза 1 → Developer → Reviewer → Tester фаза 2.

RETURN или FAIL возвращает работу Developer, либо Architect, если ошибка в спецификации. Не больше 3 циклов, затем остановка и эскалация владельцу с кратким итогом.

PR готов к слиянию владельцем только при зелёном CI, Reviewer APPROVE и Tester PASS.

Замечание ревьюера, которое повторилось дважды, становится детерминированной проверкой: правило lint, тест или шаг CI.

Передачи между ролями — не больше 10 строк, со ссылками на файлы артефактов.
