import { useEffect, useRef, useState } from "react";
import { api } from "../../shared/api/client";
import type { Dictionary, Me } from "../../shared/api/types";
import {
  businessMomentToUtc,
  formatBusinessDate,
  formatBusinessMoment,
} from "../../shared/lib/datetime";
import { can } from "../../shared/lib/permissions";
import { getBusinessTimezone } from "../../shared/auth/session";
import { Button } from "../../shared/ui/button";
import { Checkbox } from "../../shared/ui/checkbox";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog";
import { DateField } from "../../shared/ui/date-field";
import { DateTimeField } from "../../shared/ui/date-time-field";
import { FieldSelect } from "../../shared/ui/field-select";
import { Input } from "../../shared/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../shared/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "../../shared/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../shared/ui/table";

export function RecordsPanel({
  dictionary,
  me,
  snapshotId,
}: {
  dictionary: Dictionary;
  me: Me;
  snapshotId?: string | null;
}) {
  const [search, setSearch] = useState("");
  const [filterField, setFilterField] = useState(
    dictionary.fields[0]?.name || "",
  );
  const [filterValue, setFilterValue] = useState("");
  const [sortBy, setSortBy] = useState(dictionary.fields[0]?.name || "");
  const [sortDir, setSortDir] = useState("asc");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [effectiveAt, setEffectiveAt] = useState("");
  const [asOfMode, setAsOfMode] = useState<"date" | "datetime">("date");
  const [asOfDate, setAsOfDate] = useState("");
  const [asOfDttm, setAsOfDttm] = useState("");
  const [history, setHistory] = useState<Record<string, unknown>[] | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [deleteKey, setDeleteKey] = useState("");
  const [openActions, setOpenActions] = useState<number | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [pendingBulkDelete, setPendingBulkDelete] = useState(false);
  const [editingKey, setEditingKey] = useState<Record<string, string> | null>(
    null,
  );
  const [density, setDensity] = useState<"comfortable" | "compact">(() =>
    localStorage.getItem("dict-density") === "compact"
      ? "compact"
      : "comfortable",
  );
  const [hiddenColumns, setHiddenColumns] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(`dict-columns:${dictionary.name}`);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string")
        : [];
    } catch {
      return [];
    }
  });
  const savingRef = useRef(false);
  const loadSeq = useRef(0);
  const loadRef = useRef<() => Promise<void>>(async () => undefined);
  const pageSize = 10;
  const canWrite = can(me.permissions, "dict.write_records");
  const writable = canWrite && !snapshotId;
  const businessFields = dictionary.fields.filter((field) => !field.system);

  const timeZone = getBusinessTimezone();

  function effectiveUtc() {
    if (!effectiveAt) return "";
    const utc = businessMomentToUtc(effectiveAt, timeZone);
    if (!utc) {
      setError("Некорректная дата действия");
      return null;
    }
    return utc;
  }

  function displayValue(field: { name: string; type: string }, value: unknown) {
    if (field.type === "date") return formatBusinessDate(value);
    if (
      field.type === "timestamp" ||
      field.name === dictionary.valid_from_column ||
      field.name === dictionary.valid_to_column
    ) {
      return formatBusinessMoment(value, timeZone);
    }
    return String(value ?? "");
  }
  const tableFields = dictionary.historized
    ? dictionary.fields.filter(
        (field) =>
          !field.system ||
          field.name === dictionary.valid_from_column ||
          field.name === dictionary.valid_to_column ||
          field.name === "is_current",
      )
    : businessFields;
  const visibleFields = tableFields.filter(
    (field) => field.primary_key || !hiddenColumns.includes(field.name),
  );
  const cellPad = density === "compact" ? "py-1" : "py-2";
  const filteredEmpty = total === 0 && Boolean(search || filterValue);
  function rowKey(row: Record<string, unknown>) {
    return businessFields
      .filter((field) => field.primary_key)
      .map((field) => String(row[field.name] ?? ""))
      .join(" / ");
  }
  const selectedRows = rows.filter((row) => selectedKeys.includes(rowKey(row)));
  const selectionActive = selectedKeys.length > 0;
  const allSelected = rows.length > 0 && selectedRows.length === rows.length;
  const someSelected = selectedRows.length > 0 && !allSelected;
  const pendingDeleteKey = pendingDelete
    ? businessFields
        .filter((field) => field.primary_key)
        .map((field) => String(pendingDelete[field.name] ?? ""))
        .join(" / ")
    : "";
  const fieldOptions = dictionary.fields.map((field) => ({
    value: field.name,
    label: field.name,
  }));

  async function load(overrides?: {
    search?: string;
    filterValue?: string;
    page?: number;
  }) {
    const nextSearch = overrides?.search ?? search;
    const nextFilter = overrides?.filterValue ?? filterValue;
    const nextPage = overrides?.page ?? page;
    const params = new URLSearchParams({
      page: String(nextPage),
      page_size: String(pageSize),
      sort_dir: sortDir,
    });
    if (nextSearch) params.set("search", nextSearch);
    if (sortBy) params.set("sort_by", sortBy);
    if (filterField && nextFilter) {
      params.set("filter_field", filterField);
      params.set("filter_value", nextFilter);
    }
    if (snapshotId) params.set("snapshot_id", String(snapshotId));
    if (asOfMode === "date" && asOfDate) params.set("as_of_date", asOfDate);
    if (asOfMode === "datetime" && asOfDttm) {
      const utc = businessMomentToUtc(asOfDttm, getBusinessTimezone());
      if (!utc) return;
      params.set("as_of_dttm", utc);
    }
    const seq = ++loadSeq.current;
    const data = await api.listRecords(dictionary.name, params);
    if (seq !== loadSeq.current) return;
    setError("");
    setRows(data.items);
    setTotal(data.total);
    setSelectedKeys([]);
    setOpenActions(null);
  }
  loadRef.current = load;

  useEffect(() => {
    api
      .getDictionary(dictionary.name)
      .catch((err: Error) => setError(err.message));
  }, [dictionary.name, dictionary.current_snapshot_id]);

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, [
    dictionary.name,
    page,
    sortBy,
    sortDir,
    snapshotId,
    asOfMode,
    asOfDate,
    asOfDttm,
  ]);

  useEffect(() => {
    localStorage.setItem("dict-density", density);
  }, [density]);

  useEffect(() => {
    localStorage.setItem(
      `dict-columns:${dictionary.name}`,
      JSON.stringify(hiddenColumns),
    );
  }, [dictionary.name, hiddenColumns]);

  function sortByColumn(name: string) {
    if (sortBy === name)
      setSortDir((current) => (current === "asc" ? "desc" : "asc"));
    else {
      setSortBy(name);
      setSortDir("asc");
    }
    setPage(1);
  }

  function resetSearch() {
    setSearch("");
    setFilterValue("");
    setPage(1);
    load({ search: "", filterValue: "", page: 1 }).catch((err: Error) =>
      setError(err.message),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        data-testid="records-toolbar"
        className="flex flex-wrap items-end justify-between gap-3"
      >
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-sm text-muted-foreground">
            Поиск
            <Input
              data-testid="record-search"
              aria-label="Поиск"
              placeholder="Поиск"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-40"
            />
          </label>
          <FieldSelect
            testId="filter-field"
            value={filterField}
            onValueChange={setFilterField}
            options={fieldOptions}
          />
          <label className="flex flex-col gap-1 text-sm text-muted-foreground">
            Значение фильтра
            <Input
              data-testid="filter-value"
              aria-label="Значение фильтра"
              placeholder="Фильтр"
              value={filterValue}
              onChange={(e) => setFilterValue(e.target.value)}
              className="w-36"
            />
          </label>
          {dictionary.historized && (
            <>
              <FieldSelect
                testId="as-of-mode"
                value={asOfMode}
                onValueChange={(value) =>
                  setAsOfMode(value as "date" | "datetime")
                }
                options={[
                  { value: "date", label: "Дата, конец дня" },
                  { value: "datetime", label: `Дата и время (${timeZone})` },
                ]}
              />
              {asOfMode === "date" ? (
                <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                  Состояние на дату
                  <DateField
                    testId="as-of-date"
                    value={asOfDate}
                    onChange={setAsOfDate}
                  />
                </label>
              ) : (
                <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                  Состояние на момент ({timeZone})
                  <DateTimeField
                    testId="as-of-dttm"
                    timeZone={timeZone}
                    value={asOfDttm}
                    onChange={setAsOfDttm}
                  />
                </label>
              )}
            </>
          )}
          <Button
            variant="secondary"
            data-testid="apply-filters"
            onClick={() => {
              setPage(1);
              load().catch((err: Error) => setError(err.message));
            }}
          >
            Применить
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            data-testid="density-comfortable"
            variant={density === "comfortable" ? "secondary" : "ghost"}
            aria-pressed={density === "comfortable"}
            onClick={() => setDensity("comfortable")}
          >
            Обычно
          </Button>
          <Button
            data-testid="density-compact"
            variant={density === "compact" ? "secondary" : "ghost"}
            aria-pressed={density === "compact"}
            onClick={() => setDensity("compact")}
          >
            Плотно
          </Button>
          <Popover>
            <PopoverTrigger asChild>
              <Button data-testid="columns-menu" variant="secondary">
                Столбцы
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56">
              <div className="flex flex-col gap-2">
                {tableFields.map((field) => (
                  <label
                    key={field.name}
                    className="flex items-center gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      data-testid={`column-toggle-${field.name}`}
                      checked={
                        field.primary_key || !hiddenColumns.includes(field.name)
                      }
                      disabled={field.primary_key}
                      onChange={() =>
                        setHiddenColumns((current) =>
                          current.includes(field.name)
                            ? current.filter((name) => name !== field.name)
                            : [...current, field.name],
                        )
                      }
                    />
                    {field.description || field.name}
                  </label>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      {error && (
        <div className="text-destructive" data-testid="records-error">
          {error}
        </div>
      )}
      <Sheet
        open={history !== null}
        onOpenChange={(open) => !open && setHistory(null)}
      >
        <SheetContent
          className="w-full overflow-y-auto sm:max-w-3xl"
          data-testid="record-history"
        >
          <SheetHeader>
            <SheetTitle>Версии записи</SheetTitle>
          </SheetHeader>
          <div className="flex gap-2 px-4">
            <Button
              variant="secondary"
              data-testid="history-by-day"
              onClick={() => {
                const current = history?.[0];
                if (!current) return;
                const key = Object.fromEntries(
                  businessFields
                    .filter((field) => field.primary_key)
                    .map((field) => [
                      field.name,
                      String(current[field.name] ?? ""),
                    ]),
                );
                api
                  .recordHistory(dictionary.name, key, "day")
                  .then(setHistory)
                  .catch((err: Error) => setError(err.message));
              }}
            >
              По дням
            </Button>
            <Button
              variant="secondary"
              data-testid="history-close"
              onClick={() => setHistory(null)}
            >
              Закрыть
            </Button>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                {dictionary.fields.map((field) => (
                  <TableHead key={field.name}>{field.name}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(history ?? []).map((row, index) => (
                <TableRow key={index}>
                  {dictionary.fields.map((field) => (
                    <TableCell key={field.name}>
                      {displayValue(field, row[field.name])}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SheetContent>
      </Sheet>
      {(dictionary.record_count ?? total) === 0 &&
        total === 0 &&
        !filteredEmpty && (
          <p
            data-testid="records-empty"
            className="text-sm text-muted-foreground"
          >
            В справочнике пока нет записей.
          </p>
        )}
      {selectionActive && (
        <div
          data-testid="bulk-bar"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2"
        >
          <span data-testid="bulk-count" role="status">
            Выбрано: {selectedKeys.length}
          </span>
          <Button
            data-testid="bulk-export"
            variant="secondary"
            onClick={() => {
              const header = visibleFields.map((field) => field.name).join(",");
              const lines = selectedRows.map((row) =>
                visibleFields
                  .map((field) => {
                    let text = String(row[field.name] ?? "");
                    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
                    return /[",\n]/.test(text)
                      ? `"${text.replaceAll('"', '""')}"`
                      : text;
                  })
                  .join(","),
              );
              const blob = new Blob([[header, ...lines].join("\n")], {
                type: "text/csv;charset=utf-8",
              });
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = `${dictionary.name}-selected.csv`;
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            Экспорт выбранных
          </Button>
          <Button
            data-testid="bulk-delete"
            variant="destructive"
            disabled={!writable}
            onClick={() => setPendingBulkDelete(true)}
          >
            Удалить выбранные
          </Button>
          <Button
            data-testid="bulk-clear"
            variant="ghost"
            onClick={() => setSelectedKeys([])}
          >
            Снять выбор
          </Button>
        </div>
      )}
      {filteredEmpty && (
        <div
          data-testid="records-no-match"
          className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
        >
          <p>Записи не найдены. Измените поиск или фильтр.</p>
          <Button
            data-testid="reset-search"
            variant="secondary"
            onClick={resetSearch}
          >
            Сбросить поиск
          </Button>
        </div>
      )}
      <Table data-testid="records-table" data-density={density}>
        <TableHeader>
          <TableRow>
            <TableHead className={cellPad}>
              <Checkbox
                data-testid="select-all-records"
                aria-label="Выбрать все записи на странице"
                checked={
                  allSelected ? true : someSelected ? "indeterminate" : false
                }
                onCheckedChange={(checked) =>
                  setSelectedKeys(
                    checked === true ? rows.map((row) => rowKey(row)) : [],
                  )
                }
              />
            </TableHead>
            {visibleFields.map((field) => (
              <TableHead
                key={field.name}
                className={cellPad}
                aria-sort={
                  sortBy === field.name
                    ? sortDir === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                }
              >
                <button
                  type="button"
                  data-testid={`sort-${field.name}`}
                  title={field.name}
                  className="inline-flex min-h-6 min-w-6 items-center text-left"
                  onClick={() => sortByColumn(field.name)}
                >
                  <span className="block">
                    {field.description || field.name}
                    {sortBy === field.name
                      ? sortDir === "asc"
                        ? " ↑"
                        : " ↓"
                      : ""}
                  </span>
                  {field.description ? (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {field.name}
                    </span>
                  ) : null}
                </button>
              </TableHead>
            ))}
            <TableHead className="sticky right-0 bg-card"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={index}>
              <TableCell className={cellPad}>
                <Checkbox
                  data-testid={`select-record-${rowKey(row)}`}
                  aria-label={`Выбрать запись ${rowKey(row)}`}
                  checked={selectedKeys.includes(rowKey(row))}
                  onCheckedChange={(checked) =>
                    setSelectedKeys((current) =>
                      checked === true
                        ? [...current, rowKey(row)]
                        : current.filter((key) => key !== rowKey(row)),
                    )
                  }
                />
              </TableCell>
              {visibleFields.map((field) => (
                <TableCell key={field.name} className={cellPad}>
                  {displayValue(field, row[field.name])}
                </TableCell>
              ))}
              <TableCell className={`${cellPad} sticky right-0 bg-card`}>
                <Popover
                  open={openActions === index}
                  onOpenChange={(open) => setOpenActions(open ? index : null)}
                >
                  <PopoverTrigger asChild>
                    <Button
                      variant="secondary"
                      data-testid="record-actions"
                      aria-label="Действия"
                      disabled={selectionActive}
                    >
                      Действия
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-40">
                    <div className="flex flex-col gap-1">
                      <Button
                        variant="ghost"
                        data-testid="record-edit"
                        disabled={!writable}
                        onClick={() => {
                          setOpenActions(null);
                          const next = Object.fromEntries(
                            businessFields.map((field) => [
                              field.name,
                              String(row[field.name] ?? ""),
                            ]),
                          );
                          setDraft(next);
                          setEditingKey(
                            Object.fromEntries(
                              businessFields
                                .filter((field) => field.primary_key)
                                .map((field) => [field.name, next[field.name]]),
                            ),
                          );
                        }}
                      >
                        Изменить
                      </Button>
                      {dictionary.historized && (
                        <Button
                          variant="ghost"
                          data-testid="record-versions"
                          onClick={() => {
                            setOpenActions(null);
                            const key = Object.fromEntries(
                              businessFields
                                .filter((field) => field.primary_key)
                                .map((field) => [
                                  field.name,
                                  String(row[field.name] ?? ""),
                                ]),
                            );
                            api
                              .recordHistory(dictionary.name, key)
                              .then(setHistory)
                              .catch((err: Error) => setError(err.message));
                          }}
                        >
                          Версии
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        data-testid="record-delete"
                        disabled={!writable}
                        className="text-destructive"
                        onClick={() => {
                          setOpenActions(null);
                          setDeleteKey("");
                          setPendingDelete(row);
                        }}
                      >
                        Удалить
                      </Button>
                    </div>
                  </PopoverContent>
                </Popover>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          data-testid="page-prev"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          Назад
        </Button>
        <span
          className="text-sm text-muted-foreground"
          data-testid="page-status"
        >
          Стр. {page} · {total} записей
        </span>
        <Button
          variant="secondary"
          data-testid="page-next"
          disabled={page * pageSize >= total}
          onClick={() => setPage(page + 1)}
        >
          Вперёд
        </Button>
      </div>
      {(writable || !canWrite) && (
        <div
          className="flex flex-col gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10"
          data-testid="record-form"
        >
          <strong>Запись</strong>
          <div className="grid gap-3 md:grid-cols-2">
            {businessFields.map((field) => (
              <label
                key={field.name}
                className="flex flex-col gap-1 text-sm text-muted-foreground"
              >
                {field.name}
                {field.type === "date" ? (
                  <DateField
                    testId={`field-${field.name}`}
                    disabled={!writable}
                    value={draft[field.name] || ""}
                    onChange={(value) =>
                      setDraft({ ...draft, [field.name]: value })
                    }
                  />
                ) : (
                  <Input
                    data-testid={`field-${field.name}`}
                    maxLength={field.type === "string" ? 1000 : undefined}
                    disabled={!writable}
                    value={draft[field.name] || ""}
                    onChange={(e) =>
                      setDraft({ ...draft, [field.name]: e.target.value })
                    }
                  />
                )}
              </label>
            ))}
          </div>
          {dictionary.historized && (
            <label className="flex flex-col gap-1 text-sm text-muted-foreground">
              Дата действия ({timeZone})
              <DateTimeField
                testId="effective-at"
                timeZone={timeZone}
                disabled={!writable}
                value={effectiveAt}
                onChange={setEffectiveAt}
              />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              data-testid="record-insert"
              disabled={!writable || saving}
              onClick={() => {
                if (savingRef.current) return;
                const effective = effectiveUtc();
                if (effective === null) return;
                savingRef.current = true;
                setSaving(true);
                api
                  .insertRecord(dictionary.name, draft, "добавление", effective)
                  .then(() => {
                    setDraft({});
                    setEditingKey(null);
                    return loadRef.current();
                  })
                  .catch((err: Error) => setError(err.message))
                  .finally(() => {
                    savingRef.current = false;
                    setSaving(false);
                  });
              }}
            >
              Добавить
            </Button>
            <Button
              variant="secondary"
              data-testid="record-save"
              disabled={!writable || saving}
              onClick={() => {
                if (savingRef.current) return;
                const effective = effectiveUtc();
                if (effective === null) return;
                if (
                  editingKey &&
                  businessFields.some(
                    (field) =>
                      field.primary_key &&
                      (draft[field.name] || "") !== editingKey[field.name],
                  )
                ) {
                  setError("Первичный ключ нельзя изменить");
                  return;
                }
                savingRef.current = true;
                setSaving(true);
                api
                  .updateRecord(dictionary.name, draft, "изменение", effective)
                  .then(() => loadRef.current())
                  .catch((err: Error) => setError(err.message))
                  .finally(() => {
                    savingRef.current = false;
                    setSaving(false);
                  });
              }}
            >
              Сохранить изменения
            </Button>
            <Button
              variant="secondary"
              data-testid="record-cancel"
              disabled={!writable}
              onClick={() => {
                setDraft({});
                setEditingKey(null);
                setEffectiveAt("");
                setError("");
              }}
            >
              Отменить
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Удалить запись?"
        description={`Запись будет удалена из текущего состояния справочника. Введите ключ ${pendingDeleteKey}.`}
        confirmDisabled={deleteKey !== pendingDeleteKey}
        onCancel={() => {
          setPendingDelete(null);
          setDeleteKey("");
        }}
        onConfirm={() => {
          const row = pendingDelete;
          if (!row || deleteKey !== pendingDeleteKey) return;
          setPendingDelete(null);
          setDeleteKey("");
          const effective = effectiveUtc();
          if (effective === null) return;
          api
            .deleteRecord(dictionary.name, row, "удаление", effective)
            .then(() => loadRef.current())
            .catch((err: Error) => setError(err.message));
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          Ключ записи
          <Input
            data-testid="delete-key"
            aria-label="Ключ записи"
            value={deleteKey}
            onChange={(event) => setDeleteKey(event.target.value)}
          />
        </label>
        {deleteKey && deleteKey !== pendingDeleteKey ? (
          <p
            data-testid="delete-key-error"
            className="text-sm text-destructive"
          >
            Ключ не совпадает.
          </p>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={pendingBulkDelete}
        title="Удалить выбранные записи?"
        description={`Будут удалены выбранные записи: ${selectedKeys.length}.`}
        onCancel={() => setPendingBulkDelete(false)}
        onConfirm={() => {
          const chosen = selectedRows;
          setPendingBulkDelete(false);
          const effective = effectiveUtc();
          if (effective === null) return;
          void (async () => {
            try {
              for (const row of chosen) {
                await api.deleteRecord(
                  dictionary.name,
                  row,
                  "удаление",
                  effective,
                );
              }
              setSelectedKeys([]);
              await loadRef.current();
            } catch (err) {
              try {
                await loadRef.current();
              } catch {
                /* list stays as-is if reload fails */
              }
              setError(
                err instanceof Error
                  ? err.message
                  : "Не удалось удалить записи",
              );
            }
          })();
        }}
      />
    </div>
  );
}
