RETURN

# Ревью PR #12: правая панель записи (шаг 7)

PR: https://github.com/x0r1x/local-dict-service/pull/12
Коммит `74dbc9d`, сравнение с `cursor/bulk-actions-6d29` (`169aa38`).
Ревьюер: bc-1c7b7675-9a26-5a1a-a3b2-5b5f99bf8780. Цикл 1.

## Замечания

### blocker

1. `frontend/src/features/records/RecordPanel.tsx:58-66` (причина: `frontend/src/features/records/RecordsPanel.tsx:115`). При вводе с клавиатуры фокус после первого символа уходит в первое доступное поле. Эффект автофокуса зависит от `fields`, а `businessFields` создаётся заново при каждом рендере. Воспроизведено посимвольным вводом. Тесты этого не ловят, потому что `fill()` ставит значение целиком.

### major

2. `frontend/src/shared/ui/date-field.tsx:72-78`, `frontend/src/features/records/RecordsPanel.tsx:807-825`. Некорректная дата не мешает сохранению: в запрос уходит прежнее значение, панель закрывается с успехом.

3. `frontend/src/features/records/RecordsPanel.tsx:133-135, 153-159`. Закрытие с неверным текстом в поле даты не спрашивает подтверждение.

4. `frontend/src/features/records/RecordsPanel.tsx:143-159, 845-855`. Панель можно закрыть во время сохранения, ответ старого запроса меняет текущее состояние.

5. `frontend/src/features/records/RecordPanel.tsx:69-79`. После закрытия панели фокус уходит на `body`.

### minor

6. `frontend/src/features/records/recordErrors.ts:49-55`. Сообщения про «дату действия» не привязываются к полю.
7. `frontend/src/features/records/RecordsPanel.tsx:846-851`. Если запись сохранена, но таблица не перечиталась, ошибка попадает в уже закрытую панель.
8. `frontend/src/features/records/RecordsPanel.tsx:470-474`. Ошибка над таблицей больше не сбрасывается.
9. `frontend/src/features/dictionary/DictionaryDetail.tsx:50-53`, `frontend/src/features/records/RecordsPanel.tsx:161-162`. На старом снимке «Добавить запись» активна, нажатие ничего не делает, причины нет.
10. `frontend/src/features/records/RecordPanel.tsx:268`. При сохранении кнопка меняет ширину.
11. `frontend/src/features/records/recordErrors.ts:17-19`. Ошибка называет поле `name`, а подпись — «Название».
12. `frontend/src/features/records/RecordPanel.tsx:166-194`. Нет `aria-required` и пояснения звёздочки.
13. `frontend/src/features/records/RecordsPanel.tsx:879-882, 925-928`. Неверная дата в диалоге удаления проверяется после закрытия диалога.
14. `frontend/src/features/records/RecordsPanel.tsx:133-135`. Ввод и стирание символа при создании всё равно спрашивает подтверждение.
15. `frontend/src/features/records/RecordPanel.tsx:88, 147-154`, `frontend/src/features/records/recordErrors.ts:3-6`. Служебный текст, недостижимый блок, неиспользуемый тип.

## Для снятия RETURN

Исправить пункты 1–5 и добавить тесты: посимвольный ввод в непервое поле и в дату действия; неверная дата при сохранении и закрытии; закрытие во время сохранения; возврат фокуса.
