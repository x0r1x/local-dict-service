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
import { ConfirmDialog } from "../../shared/ui/confirm-dialog";
import { DateField } from "../../shared/ui/date-field";
import { DateTimeField } from "../../shared/ui/date-time-field";
import { FieldSelect } from "../../shared/ui/field-select";
import { Input } from "../../shared/ui/input";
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
  const [editingKey, setEditingKey] = useState<Record<string, string> | null>(
    null,
  );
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
  const visibleFields = dictionary.historized
    ? dictionary.fields.filter(
        (field) =>
          !field.system ||
          field.name === dictionary.valid_from_column ||
          field.name === dictionary.valid_to_column ||
          field.name === "is_current",
      )
    : businessFields;
  const fieldOptions = dictionary.fields.map((field) => ({
    value: field.name,
    label: field.name,
  }));

  async function load() {
    const params = new URLSearchParams({
      page: String(page),
      page_size: String(pageSize),
      sort_dir: sortDir,
    });
    if (search) params.set("search", search);
    if (sortBy) params.set("sort_by", sortBy);
    if (filterField && filterValue) {
      params.set("filter_field", filterField);
      params.set("filter_value", filterValue);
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
    setRows(data.items);
    setTotal(data.total);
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

  return (
    <div className="flex flex-col gap-4">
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
        <FieldSelect
          testId="sort-by"
          value={sortBy}
          onValueChange={setSortBy}
          options={fieldOptions}
        />
        <FieldSelect
          testId="sort-dir"
          value={sortDir}
          onValueChange={setSortDir}
          options={[
            { value: "asc", label: "по возрастанию" },
            { value: "desc", label: "по убыванию" },
          ]}
        />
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
        {can(me.permissions, "dict.export") && (
          <>
            <Button
              variant="secondary"
              data-testid="export-csv"
              onClick={() =>
                api
                  .exportRecords(dictionary.name, "csv")
                  .catch((err: Error) => setError(err.message))
              }
            >
              CSV
            </Button>
            <Button
              variant="secondary"
              data-testid="export-xlsx"
              onClick={() =>
                api
                  .exportRecords(dictionary.name, "xlsx")
                  .catch((err: Error) => setError(err.message))
              }
            >
              Excel
            </Button>
          </>
        )}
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
      {(dictionary.record_count ?? total) === 0 && total === 0 && (
        <p
          data-testid="records-empty"
          className="text-sm text-muted-foreground"
        >
          В справочнике пока нет записей.
        </p>
      )}
      <Table data-testid="records-table">
        <TableHeader>
          <TableRow>
            {visibleFields.map((field) => (
              <TableHead key={field.name}>{field.name}</TableHead>
            ))}
            <TableHead></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={index}>
              {visibleFields.map((field) => (
                <TableCell key={field.name}>
                  {displayValue(field, row[field.name])}
                </TableCell>
              ))}
              <TableCell>
                <div className="flex gap-2">
                  {dictionary.historized && (
                    <Button
                      variant="secondary"
                      data-testid="record-versions"
                      onClick={() => {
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
                    variant="secondary"
                    data-testid="record-edit"
                    disabled={!writable}
                    onClick={() => {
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
                  <Button
                    variant="destructive"
                    data-testid="record-delete"
                    disabled={!writable}
                    onClick={() => setPendingDelete(row)}
                  >
                    Удалить
                  </Button>
                </div>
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
          {!canWrite && (
            <div
              className="text-muted-foreground"
              data-testid="viewer-readonly"
            >
              Роль viewer может только просматривать записи.
            </div>
          )}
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
        description="Запись будет удалена из текущего состояния справочника."
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const row = pendingDelete;
          setPendingDelete(null);
          if (!row) return;
          const effective = effectiveUtc();
          if (effective === null) return;
          api
            .deleteRecord(dictionary.name, row, "удаление", effective)
            .then(() => loadRef.current())
            .catch((err: Error) => setError(err.message));
        }}
      />
    </div>
  );
}
