import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { useDictionaryQuery } from "@/entities/dictionary/api/useDictionaryQuery";
import { fetchRecordHistory, fetchRecords } from "@/entities/record/api";
import { api } from "@/shared/api/client";
import { ApiError } from "@/shared/api/apiError";
import { MISSING_RECORD_ETAG, type IfMatchContext } from "@/shared/api/etag";
import { queryKeys, type RecordsParams } from "@/shared/api/queryKeys";
import { invalidateDictionaryQueries } from "@/shared/api/queryInvalidation";
import type { Dictionary, Me, RecordPage } from "@/shared/api/types";
import {
  businessMomentToUtc,
  formatBusinessDate,
  formatBusinessMoment,
  formatDayRange,
  isOpenIntervalEnd,
  nextIsoDay,
} from "@/shared/lib/datetime";
import { can } from "@/shared/lib/permissions";
import { getBusinessTimezone } from "@/shared/auth/session";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { DisabledHint } from "@/shared/ui/disabled-hint";
import { DateField } from "@/shared/ui/date-field";
import { DateTimeField } from "@/shared/ui/date-time-field";
import { FieldSelect } from "@/shared/ui/field-select";
import { Input } from "@/shared/ui/input";
import { RecordPanel } from "@/features/records/RecordPanel";
import {
  invalidDateMessage,
  mapSaveError,
  requiredFieldMessage,
} from "@/features/records/recordErrors";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/shared/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/table";

type DayEnvelope = { day: string; record: Record<string, unknown> };

function collapseDayHistory(
  items: DayEnvelope[],
  validFrom: string,
  validTo: string,
) {
  const groups: {
    start: string;
    end: string;
    record: Record<string, unknown>;
  }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (
      last &&
      last.record[validFrom] === item.record[validFrom] &&
      last.record[validTo] === item.record[validTo] &&
      nextIsoDay(last.end) === item.day
    ) {
      last.end = item.day;
      continue;
    }
    groups.push({ start: item.day, end: item.day, record: item.record });
  }
  return groups;
}

export function RecordsPanel({
  dictionary,
  me,
  snapshotId,
  createRequest = 0,
  onCreateHandled,
}: {
  dictionary: Dictionary;
  me: Me;
  snapshotId?: string | null;
  createRequest?: number;
  onCreateHandled?: () => void;
}) {
  const defaultField = dictionary.fields[0]?.name || "";
  const [searchParams, setSearchParams] = useSearchParams();
  const appliedSearch = searchParams.get("q") ?? "";
  const appliedFilterField = searchParams.get("filter_field") || defaultField;
  const appliedFilterValue = searchParams.get("filter_value") ?? "";
  const sortBy = searchParams.get("sort") || defaultField;
  const sortDir = searchParams.get("dir") === "desc" ? "desc" : "asc";
  const page = Math.max(
    1,
    Number.parseInt(searchParams.get("page") || "1", 10) || 1,
  );
  const asOfDateParam = searchParams.get("as_of_date") ?? "";
  const asOfDttmParam = searchParams.get("as_of_dttm") ?? "";
  const [search, setSearch] = useState(appliedSearch);
  const [filterField, setFilterField] = useState(appliedFilterField);
  const [filterValue, setFilterValue] = useState(appliedFilterValue);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [effectiveAt, setEffectiveAt] = useState("");
  const [asOfMode, setAsOfMode] = useState<"date" | "datetime">(
    asOfDttmParam ? "datetime" : "date",
  );
  const [asOfDate, setAsOfDate] = useState(asOfDateParam);
  const [asOfDttm, setAsOfDttm] = useState(asOfDttmParam);
  const [urlSlice, setUrlSlice] = useState(
    `${appliedSearch}\0${appliedFilterField}\0${appliedFilterValue}\0${asOfDateParam}\0${asOfDttmParam}`,
  );
  const nextUrlSlice = `${appliedSearch}\0${appliedFilterField}\0${appliedFilterValue}\0${asOfDateParam}\0${asOfDttmParam}`;
  if (urlSlice !== nextUrlSlice) {
    setUrlSlice(nextUrlSlice);
    setSearch(appliedSearch);
    setFilterField(appliedFilterField);
    setFilterValue(appliedFilterValue);
    setAsOfDate(asOfDateParam);
    setAsOfDttm(asOfDttmParam);
    if (asOfDttmParam) setAsOfMode("datetime");
    else if (asOfDateParam) setAsOfMode("date");
  }
  const [historyMode, setHistoryMode] = useState<"version" | "day">("version");
  const [historyRequestMode, setHistoryRequestMode] = useState<
    "version" | "day"
  >("version");
  const [historyKey, setHistoryKey] = useState<Record<string, string> | null>(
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
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelMode, setPanelMode] = useState<"create" | "edit">("create");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [summaryErrors, setSummaryErrors] = useState<string[]>([]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [deleteEffectiveAt, setDeleteEffectiveAt] = useState("");
  const [panelExited, setPanelExited] = useState(true);
  const initialDraft = useRef("");
  const invalidDates = useRef<Record<string, boolean>>({});
  const openerRef = useRef<HTMLElement | null>(null);
  const openerRecordKey = useRef<string | null>(null);
  const discardFocusRef = useRef<HTMLElement | null>(null);
  const saveSeq = useRef(0);
  const panelSession = useRef(0);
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
  const recordMatch = useRef<IfMatchContext>({});
  const deleteMatch = useRef<IfMatchContext>({});
  const bulkMatch = useRef<IfMatchContext>({});
  const [settledPage, setSettledPage] = useState(1);
  const [heldHistory, setHeldHistory] = useState<unknown>(null);
  const queryClient = useQueryClient();
  const pageSize = 10;
  const saveMutation = useMutation({
    mutationFn: async (input: {
      mode: "create" | "edit";
      payload: Record<string, unknown>;
      effective: string;
      ctx: IfMatchContext;
    }) =>
      input.mode === "create"
        ? api.insertRecord(
            dictionary.name,
            input.payload,
            "добавление",
            input.effective,
            input.ctx,
          )
        : api.updateRecord(
            dictionary.name,
            input.payload,
            "изменение",
            input.effective,
            input.ctx,
          ),
    onSuccess: async () => {
      await invalidateDictionaryQueries(queryClient, dictionary.name);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.snapshots(dictionary.name),
      });
    },
  });
  const canWrite = can(me.permissions, "dict.write_records");
  const writable = canWrite && !snapshotId;
  const businessFields = useMemo(
    () => dictionary.fields.filter((field) => !field.system),
    [dictionary.fields],
  );

  const timeZone = getBusinessTimezone();

  function parseEffective(value: string, onInvalid: (message: string) => void) {
    if (!value) return "";
    const utc = businessMomentToUtc(value, timeZone);
    if (!utc) {
      onInvalid("Некорректная дата действия");
      return null;
    }
    return utc;
  }

  function draftSignature(values: Record<string, string>, moment: string) {
    const normalized = Object.fromEntries(
      businessFields.map((field) => [field.name, values[field.name] || ""]),
    );
    return JSON.stringify({ values: normalized, moment });
  }

  function panelDirty() {
    return (
      draftSignature(draft, effectiveAt) !== initialDraft.current ||
      Object.values(invalidDates.current).some(Boolean)
    );
  }

  function rememberOpener(fallbackTestId: string) {
    const active = document.activeElement;
    openerRef.current =
      active instanceof HTMLElement && active !== document.body
        ? active
        : document.querySelector<HTMLElement>(
            `[data-testid="${fallbackTestId}"]`,
          );
  }

  function restoreOpener() {
    const active = document.activeElement;
    const panel = document.querySelector('[data-testid="record-panel"]');
    const focusElsewhere =
      active instanceof HTMLElement &&
      active !== document.body &&
      document.contains(active) &&
      !(panel && panel.contains(active));
    if (focusElsewhere) return;
    const opener = openerRef.current;
    if (opener && document.contains(opener)) {
      opener.focus();
      return;
    }
    const recordKey = openerRecordKey.current;
    if (recordKey) {
      const row = [
        ...document.querySelectorAll<HTMLElement>('[data-testid="record-row"]'),
      ].find((item) => item.dataset.recordKey === recordKey);
      if (row) {
        row.focus();
        return;
      }
    }
    document.querySelector<HTMLElement>('[data-testid="add-record"]')?.focus();
  }

  function showPanelErrors(error: Error) {
    if (error instanceof ApiError) {
      const mapped = mapSaveError(error, businessFields);
      setFieldErrors(mapped.fields);
      setSummaryErrors(mapped.summary);
      return;
    }
    setFieldErrors({});
    setSummaryErrors([error.message]);
  }

  function closePanel() {
    panelSession.current += 1;
    setPanelOpen(false);
    recordMatch.current = {};
    setDraft({});
    setEditingKey(null);
    setEffectiveAt("");
    setFieldErrors({});
    setSummaryErrors([]);
    setConfirmDiscard(false);
    invalidDates.current = {};
  }

  function requestClosePanel() {
    if (savingRef.current) return;
    if (panelDirty()) {
      const active = document.activeElement;
      discardFocusRef.current = active instanceof HTMLElement ? active : null;
      setConfirmDiscard(true);
      return;
    }
    closePanel();
  }

  function openCreatePanel() {
    if (!writable) return;
    rememberOpener("add-record");
    panelSession.current += 1;
    setPanelMode("create");
    setDraft({});
    setEditingKey(null);
    setEffectiveAt("");
    setFieldErrors({});
    setSummaryErrors([]);
    setError("");
    invalidDates.current = {};
    initialDraft.current = draftSignature({}, "");
    recordMatch.current = {};
    setPanelOpen(true);
  }

  function openRecord(row: Record<string, unknown>, opener?: HTMLElement) {
    if (opener) openerRef.current = opener;
    else rememberOpener("record-actions");
    openerRecordKey.current =
      opener?.dataset.testid === "record-row" ? rowKey(row) : null;
    panelSession.current += 1;
    const next = Object.fromEntries(
      businessFields.map((field) => [
        field.name,
        field.type === "date"
          ? String(row[field.name] ?? "").slice(0, 10)
          : String(row[field.name] ?? ""),
      ]),
    );
    setPanelMode("edit");
    setDraft(next);
    setEditingKey(
      Object.fromEntries(
        businessFields
          .filter((field) => field.primary_key)
          .map((field) => [field.name, next[field.name]]),
      ),
    );
    setEffectiveAt("");
    setFieldErrors({});
    setSummaryErrors([]);
    setError("");
    invalidDates.current = {};
    initialDraft.current = draftSignature(next, "");
    freezeRecordMatch(recordMatch, row);
    setPanelOpen(true);
  }

  function displayValue(field: { name: string; type: string }, value: unknown) {
    if (field.type === "date") return formatBusinessDate(value);
    if (
      field.type === "timestamp" ||
      field.name === dictionary.valid_from_column ||
      field.name === dictionary.valid_to_column
    ) {
      if (
        field.name === dictionary.valid_to_column &&
        isOpenIntervalEnd(value)
      ) {
        return "бессрочно";
      }
      return formatBusinessMoment(value, timeZone);
    }
    return String(value ?? "");
  }
  function cellTitle(field: { name: string; type: string }, value: unknown) {
    if (field.name === dictionary.valid_to_column && isOpenIntervalEnd(value)) {
      return formatBusinessMoment(value, timeZone);
    }
    return displayValue(field, value);
  }
  function closeHistory() {
    setHistoryKey(null);
    setHistoryMode("version");
    setHistoryRequestMode("version");
  }
  function loadHistory(
    key: Record<string, string>,
    granularity: "version" | "day",
  ) {
    const sameKey =
      historyKey !== null &&
      historyRequestMode === granularity &&
      JSON.stringify(historyKey) === JSON.stringify(key);
    setHistoryKey(key);
    setHistoryRequestMode(granularity);
    if (sameKey) {
      void queryClient.refetchQueries({
        queryKey: queryKeys.recordHistory(
          dictionary.name,
          `${granularity}:${Object.values(key).join("/")}`,
        ),
      });
    }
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
  const dictionaryQuery = useDictionaryQuery(dictionary.name);
  const asOfDttmUtc =
    asOfMode === "datetime" && asOfDttm
      ? businessMomentToUtc(asOfDttm, getBusinessTimezone()) || ""
      : "";
  const recordsParams: RecordsParams = {
    page,
    search: appliedSearch,
    filter_field: appliedFilterValue ? appliedFilterField : "",
    filter_value: appliedFilterValue,
    sort_by: sortBy,
    sort_dir: sortDir === "desc" ? "desc" : "asc",
    snapshot_id: snapshotId ? String(snapshotId) : "",
    as_of_date: asOfMode === "date" ? asOfDate : "",
    as_of_dttm: asOfDttmUtc,
    schema: dictionary.schema,
  };
  const recordsQuery = useQuery({
    queryKey: queryKeys.records(dictionary.name, recordsParams),
    queryFn: ({ signal }) =>
      fetchRecords(dictionary.name, recordsParams, signal),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === dictionary.name &&
      previousQuery?.queryKey[2] === dictionary.schema
        ? previousData
        : undefined,
  });
  const historyQuery = useQuery({
    queryKey: queryKeys.recordHistory(
      dictionary.name,
      historyKey
        ? `${historyRequestMode}:${Object.values(historyKey).join("/")}`
        : "",
    ),
    queryFn: () =>
      fetchRecordHistory(dictionary.name, historyKey ?? {}, historyRequestMode),
    enabled: historyKey !== null,
    placeholderData: keepPreviousData,
  });
  const historyDisplayMode =
    historyKey && historyQuery.isSuccess && !historyQuery.isPlaceholderData
      ? historyRequestMode
      : historyMode;
  const historyFields =
    historyDisplayMode === "day"
      ? dictionary.fields.filter(
          (field) =>
            field.name !== dictionary.valid_from_column &&
            field.name !== dictionary.valid_to_column,
        )
      : dictionary.fields;
  if (
    recordsQuery.isSuccess &&
    !recordsQuery.isPlaceholderData &&
    settledPage !== page
  ) {
    setSettledPage(page);
  }
  if (
    historyQuery.data &&
    !historyQuery.isPlaceholderData &&
    heldHistory !== historyQuery.data
  ) {
    setHeldHistory(historyQuery.data);
  }
  if (
    historyQuery.isSuccess &&
    !historyQuery.isPlaceholderData &&
    historyMode !== historyRequestMode
  ) {
    setHistoryMode(historyRequestMode);
  }
  if (!historyKey && heldHistory !== null) {
    setHeldHistory(null);
  }
  const statusPage = recordsQuery.isError ? settledPage : page;
  const pageData =
    !recordsQuery.isFetchedAfterMount && !recordsQuery.isPlaceholderData
      ? undefined
      : (recordsQuery.data ??
        (recordsQuery.isError
          ? queryClient.getQueryData<typeof recordsQuery.data>(
              queryKeys.records(dictionary.name, {
                ...recordsParams,
                page: settledPage,
              }),
            )
          : undefined));
  const rows = pageData?.items ?? [];
  const total = pageData?.total ?? 0;
  const loading =
    recordsQuery.isFetching &&
    !recordsQuery.isPlaceholderData &&
    !recordsQuery.isError;
  const historyPayload =
    historyQuery.data ?? (historyQuery.isError ? heldHistory : undefined);
  const history =
    historyDisplayMode === "version"
      ? ((historyPayload as Record<string, unknown>[] | undefined) ?? null)
      : null;
  const dayHistory =
    historyDisplayMode === "day"
      ? ((historyPayload as DayEnvelope[] | undefined) ?? null)
      : null;
  const historyOpen =
    historyKey !== null &&
    (historyQuery.isSuccess ||
      heldHistory !== null ||
      historyQuery.isPlaceholderData);
  const historyError = historyQuery.error?.message ?? "";
  const listError =
    error ||
    recordsQuery.error?.message ||
    dictionaryQuery.error?.message ||
    (historyQuery.isError && !historyOpen
      ? (historyQuery.error?.message ?? "")
      : "");
  const filteredEmpty =
    total === 0 && Boolean(appliedSearch || appliedFilterValue);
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

  function sameListedRecord(
    item: Record<string, unknown>,
    row: Record<string, unknown>,
  ) {
    const samePk = businessFields
      .filter((field) => field.primary_key)
      .every(
        (field) =>
          String(item[field.name] ?? "") === String(row[field.name] ?? ""),
      );
    if (!samePk) return false;
    if (!dictionary.historized) return true;
    const column = dictionary.valid_from_column;
    if (row[column] == null || item[column] == null) return true;
    return String(item[column]) === String(row[column]);
  }

  function recordEtagOf(
    row: Record<string, unknown>,
    page: RecordPage | undefined = pageData,
  ): string | undefined {
    const keys = page?.record_keys;
    const etags = page?.record_etags;
    const items = page?.items ?? [];
    if (!keys || !etags) return undefined;
    let index = items.indexOf(row);
    if (index < 0) {
      index = items.findIndex((item) => sameListedRecord(item, row));
    }
    if (index < 0) return undefined;
    const key = keys[index];
    return key ? etags[key] : undefined;
  }

  function freezeRecordMatch(
    target: { current: IfMatchContext },
    row: Record<string, unknown>,
    page?: RecordPage,
  ) {
    target.current = { recordEtag: recordEtagOf(row, page ?? pageData) };
  }

  async function refreshFrozenMatch(
    target: { current: IfMatchContext },
    row?: Record<string, unknown> | null,
  ) {
    await dictionaryQuery.refetch();
    const refreshed = await recordsQuery.refetch();
    if (row) {
      target.current = {
        recordEtag: recordEtagOf(row, refreshed.data),
      };
    }
  }

  function patchSearch(mutate: (next: URLSearchParams) => void) {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      mutate(next);
      return next;
    });
  }

  function writeAppliedSlice(nextPage: number) {
    patchSearch((next) => {
      if (search) next.set("q", search);
      else next.delete("q");
      if (filterValue) {
        next.set("filter_field", filterField);
        next.set("filter_value", filterValue);
      } else {
        next.delete("filter_field");
        next.delete("filter_value");
      }
      if (nextPage > 1) next.set("page", String(nextPage));
      else next.delete("page");
    });
  }

  function applyFilters() {
    const unchanged =
      appliedSearch === search &&
      appliedFilterField === filterField &&
      appliedFilterValue === filterValue &&
      page === 1;
    writeAppliedSlice(1);
    setSelectedKeys([]);
    setOpenActions(null);
    if (unchanged) void recordsQuery.refetch();
  }

  function goToPage(next: number) {
    writeAppliedSlice(next);
    setSelectedKeys([]);
    setOpenActions(null);
  }

  useEffect(() => {
    if (!panelOpen || panelMode !== "edit" || !editingKey) return;
    if (!recordMatch.current.recordEtag) {
      const row = rows.find((item) =>
        businessFields
          .filter((field) => field.primary_key)
          .every(
            (field) =>
              String(item[field.name] ?? "") === editingKey[field.name],
          ),
      );
      if (row) freezeRecordMatch(recordMatch, row);
    }
  }, [
    panelOpen,
    panelMode,
    editingKey,
    rows,
    pageData?.record_etags,
    pageData?.record_keys,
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

  useEffect(() => {
    if (!createRequest) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- open create panel from parent request
    openCreatePanel();
    onCreateHandled?.();
    // openCreatePanel и onCreateHandled меняются каждый рендер; запрос обрабатывается по createRequest.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react only to createRequest
  }, [createRequest]);

  useEffect(() => {
    if (panelOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- keep panel mounted until exit animation ends
      setPanelExited(false);
      return;
    }
    let frame = 0;
    const waitUntilGone = () => {
      if (!document.querySelector('[data-testid="record-panel"]')) {
        setPanelExited(true);
        return;
      }
      frame = requestAnimationFrame(waitUntilGone);
    };
    waitUntilGone();
    return () => cancelAnimationFrame(frame);
  }, [panelOpen]);

  function sortByColumn(name: string) {
    const nextDir = sortBy === name && sortDir === "asc" ? "desc" : "asc";
    patchSearch((next) => {
      if (search) next.set("q", search);
      else next.delete("q");
      if (filterValue) {
        next.set("filter_field", filterField);
        next.set("filter_value", filterValue);
      } else {
        next.delete("filter_field");
        next.delete("filter_value");
      }
      next.set("sort", name);
      next.set("dir", nextDir);
      next.delete("page");
    });
  }

  function resetSearch() {
    setSearch("");
    setFilterValue("");
    patchSearch((next) => {
      next.delete("q");
      next.delete("filter_field");
      next.delete("filter_value");
      next.delete("page");
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        data-testid="records-toolbar"
        className="flex flex-wrap items-end justify-between gap-3"
      >
        <form
          data-testid="records-filter-form"
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
        >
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
                onValueChange={(value) => {
                  const mode = value as "date" | "datetime";
                  setAsOfMode(mode);
                  patchSearch((next) => {
                    if (mode === "date") next.delete("as_of_dttm");
                    else next.delete("as_of_date");
                  });
                }}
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
                    onChange={(value) => {
                      setAsOfDate(value);
                      patchSearch((next) => {
                        if (value) next.set("as_of_date", value);
                        else next.delete("as_of_date");
                        next.delete("as_of_dttm");
                      });
                    }}
                  />
                </label>
              ) : (
                <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                  Состояние на момент ({timeZone})
                  <DateTimeField
                    testId="as-of-dttm"
                    timeZone={timeZone}
                    value={asOfDttm}
                    onChange={(value) => {
                      setAsOfDttm(value);
                      patchSearch((next) => {
                        if (value) next.set("as_of_dttm", value);
                        else next.delete("as_of_dttm");
                        next.delete("as_of_date");
                      });
                    }}
                  />
                </label>
              )}
            </>
          )}
          <Button variant="secondary" type="submit" data-testid="apply-filters">
            Применить
          </Button>
        </form>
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
      {listError && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-destructive" data-testid="records-error">
            {listError}
          </div>
          <Button
            type="button"
            variant="secondary"
            data-testid="records-retry"
            onClick={() => {
              void recordsQuery.refetch();
            }}
          >
            Повторить
          </Button>
        </div>
      )}
      {loading && (
        <p data-testid="records-loading" role="status">
          Загрузка…
        </p>
      )}
      {dictionary.historized &&
        !panelOpen &&
        panelExited &&
        selectionActive && (
          <label className="flex max-w-md flex-col gap-1 text-sm text-muted-foreground">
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
      <Sheet
        modal={false}
        open={historyOpen}
        onOpenChange={(open) => {
          if (!open) closeHistory();
        }}
      >
        <SheetContent
          overlayClassName="inset-x-0 top-14 bottom-0"
          className="overflow-y-auto data-[side=right]:inset-y-auto data-[side=right]:top-14 data-[side=right]:bottom-0 data-[side=right]:h-auto data-[side=right]:w-full data-[side=right]:sm:max-w-3xl"
          data-testid="record-history"
          onFocusOutside={(event) => event.preventDefault()}
        >
          <SheetHeader>
            <SheetTitle>Версии записи</SheetTitle>
          </SheetHeader>
          <div className="flex gap-2 px-4">
            <Button
              variant="secondary"
              data-testid="history-by-day"
              onClick={() => {
                if (!historyKey) return;
                loadHistory(historyKey, "day");
              }}
            >
              По дням
            </Button>
            <Button
              variant="secondary"
              data-testid="history-show-versions"
              onClick={() => {
                if (!historyKey) return;
                loadHistory(historyKey, "version");
              }}
            >
              Версии
            </Button>
            <Button
              variant="secondary"
              data-testid="history-close"
              onClick={closeHistory}
            >
              Закрыть
            </Button>
          </div>
          {historyError && (
            <div className="px-4 text-destructive">{historyError}</div>
          )}
          <Table
            scrollRegion={{
              tabIndex: 0,
              role: "region",
              "aria-label": "Версии записи",
              "data-testid": "record-history-scroll",
            }}
          >
            <TableHeader>
              <TableRow>
                {historyDisplayMode === "day" && <TableHead>День</TableHead>}
                {historyFields.map((field) => (
                  <TableHead key={field.name}>{field.name}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {historyDisplayMode === "day"
                ? collapseDayHistory(
                    dayHistory ?? [],
                    dictionary.valid_from_column || "valid_from_dttm",
                    dictionary.valid_to_column || "valid_to_dttm",
                  ).map((group, index) => (
                    <TableRow key={index}>
                      <TableCell>
                        {formatDayRange(group.start, group.end)}
                      </TableCell>
                      {historyFields.map((field) => (
                        <TableCell
                          key={field.name}
                          title={cellTitle(field, group.record[field.name])}
                        >
                          {displayValue(field, group.record[field.name])}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                : (history ?? []).map((row, index) => (
                    <TableRow key={index}>
                      {historyFields.map((field) => (
                        <TableCell
                          key={field.name}
                          title={cellTitle(field, row[field.name])}
                        >
                          {displayValue(field, row[field.name])}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
            </TableBody>
          </Table>
        </SheetContent>
      </Sheet>
      {!loading &&
        (dictionary.record_count ?? total) === 0 &&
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
          <DisabledHint
            disabled={Boolean(snapshotId)}
            action="Удалить выбранные"
          >
            <Button
              data-testid="bulk-delete"
              variant="destructive"
              disabled={!writable}
              onClick={() => {
                bulkMatch.current = {};
                setPendingBulkDelete(true);
              }}
            >
              Удалить выбранные
            </Button>
          </DisabledHint>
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
      <span id="record-row-hint" className="sr-only">
        Enter — открыть запись
      </span>
      <Table
        data-testid="records-table"
        data-density={density}
        aria-busy={loading}
      >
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
            <TableHead className="sticky right-0 z-10 bg-card pl-2"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow
              key={rowKey(row)}
              data-testid="record-row"
              data-record-key={rowKey(row)}
              tabIndex={0}
              aria-describedby="record-row-hint"
              className="cursor-pointer hover:bg-muted/50 focus:outline-2 focus:outline-offset-[-2px] focus:outline-ring focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
              onClick={(event) => {
                if (!event.currentTarget.contains(event.target as Node)) return;
                if (
                  (event.target as HTMLElement).closest(
                    "button, a, input, [role='menuitem']",
                  )
                )
                  return;
                if (window.getSelection()?.toString()) return;
                openRecord(row, event.currentTarget);
              }}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  openRecord(row, event.currentTarget);
                }
              }}
            >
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
              {visibleFields.map((field) => {
                const text = displayValue(field, row[field.name]);
                return (
                  <TableCell key={field.name} className={cellPad}>
                    <span
                      className="block max-w-48 truncate"
                      title={cellTitle(field, row[field.name])}
                    >
                      {text}
                    </span>
                  </TableCell>
                );
              })}
              <TableCell
                className={`${cellPad} sticky right-0 z-10 bg-card pl-2`}
              >
                <Popover
                  open={openActions === index}
                  onOpenChange={(open) => setOpenActions(open ? index : null)}
                >
                  <PopoverTrigger asChild>
                    <Button
                      variant="secondary"
                      data-testid="record-actions"
                      aria-label="Действия"
                      disabled={selectionActive && !snapshotId}
                    >
                      Действия
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-40">
                    <div className="flex flex-col gap-1">
                      <DisabledHint
                        disabled={Boolean(snapshotId)}
                        action="Изменить"
                      >
                        <Button
                          variant="ghost"
                          data-testid="record-edit"
                          disabled={!writable}
                          onClick={() => {
                            const actions =
                              document.querySelectorAll<HTMLElement>(
                                '[data-testid="record-actions"]',
                              )[index];
                            setOpenActions(null);
                            openRecord(row, actions);
                          }}
                        >
                          Изменить
                        </Button>
                      </DisabledHint>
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
                            loadHistory(key, "version");
                          }}
                        >
                          Версии
                        </Button>
                      )}
                      <DisabledHint
                        disabled={Boolean(snapshotId)}
                        action="Удалить"
                      >
                        <Button
                          variant="ghost"
                          data-testid="record-delete"
                          disabled={!writable}
                          className="text-destructive"
                          onClick={() => {
                            setOpenActions(null);
                            setDeleteKey("");
                            setDeleteEffectiveAt("");
                            deleteMatch.current = {};
                            freezeRecordMatch(deleteMatch, row);
                            setPendingDelete(row);
                          }}
                        >
                          Удалить
                        </Button>
                      </DisabledHint>
                    </div>
                  </PopoverContent>
                </Popover>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!loading && (
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            data-testid="page-prev"
            disabled={page <= 1}
            onClick={() => goToPage(page - 1)}
          >
            Назад
          </Button>
          <span
            className="text-sm text-muted-foreground"
            data-testid="page-status"
          >
            Стр. {statusPage} · {total} записей
          </span>
          <Button
            variant="secondary"
            data-testid="page-next"
            disabled={page * pageSize >= total}
            onClick={() => goToPage(page + 1)}
          >
            Вперёд
          </Button>
        </div>
      )}
      <RecordPanel
        open={panelOpen}
        mode={panelMode}
        dictionary={dictionary}
        fields={businessFields}
        draft={draft}
        effectiveAt={effectiveAt}
        timeZone={timeZone}
        writable={writable}
        snapshotOpen={Boolean(snapshotId)}
        saving={saving}
        fieldErrors={fieldErrors}
        summaryErrors={summaryErrors}
        onDraft={(name, value) =>
          setDraft((current) => ({ ...current, [name]: value }))
        }
        onDateInvalid={(name, invalid) => {
          invalidDates.current = { ...invalidDates.current, [name]: invalid };
        }}
        onEffectiveAt={setEffectiveAt}
        onCloseRequest={requestClosePanel}
        onCloseAutoFocus={restoreOpener}
        onSave={async () => {
          if (savingRef.current || !writable) return;
          const nextErrors: Record<string, string> = {};
          for (const field of businessFields) {
            if (invalidDates.current[field.name]) {
              nextErrors[field.name] = invalidDateMessage(field);
              continue;
            }
            if (
              (field.required || field.primary_key) &&
              !(draft[field.name] || "").trim()
            ) {
              nextErrors[field.name] = requiredFieldMessage(field);
            }
          }
          const effective = parseEffective(effectiveAt, (message) => {
            nextErrors["effective-at"] = message;
          });
          if (Object.keys(nextErrors).length > 0 || effective === null) {
            setFieldErrors(nextErrors);
            setSummaryErrors([...new Set(Object.values(nextErrors))]);
            return;
          }
          const session = panelSession.current;
          const seq = ++saveSeq.current;
          savingRef.current = true;
          setSaving(true);
          setFieldErrors({});
          setSummaryErrors([]);
          const payload = editingKey ? { ...draft, ...editingKey } : draft;
          if (panelMode === "edit") {
            if (!recordMatch.current.recordEtag && editingKey) {
              const row = rows.find((item) =>
                businessFields
                  .filter((field) => field.primary_key)
                  .every(
                    (field) =>
                      String(item[field.name] ?? "") === editingKey[field.name],
                  ),
              );
              if (row) freezeRecordMatch(recordMatch, row);
            }
            if (!recordMatch.current.recordEtag) {
              const refreshed = await recordsQuery.refetch();
              const row =
                rows.find((item) =>
                  businessFields
                    .filter((field) => field.primary_key)
                    .every(
                      (field) =>
                        String(item[field.name] ?? "") ===
                        String(payload[field.name] ?? ""),
                    ),
                ) ?? payload;
              freezeRecordMatch(recordMatch, row, refreshed.data);
            }
            if (!recordMatch.current.recordEtag) {
              showPanelErrors(new Error(MISSING_RECORD_ETAG));
              savingRef.current = false;
              setSaving(false);
              return;
            }
          }
          const request = saveMutation.mutateAsync({
            mode: panelMode,
            payload,
            effective,
            ctx: recordMatch.current,
          });
          request
            .then(async () => {
              if (seq !== saveSeq.current || session !== panelSession.current)
                return;
              closePanel();
              toast.success("Запись сохранена");
              savingRef.current = false;
              setSaving(false);
            })
            .catch(async (err: Error) => {
              if (seq !== saveSeq.current || session !== panelSession.current)
                return;
              if (err instanceof ApiError && err.status === 412) {
                const row =
                  rows.find((item) =>
                    businessFields
                      .filter((field) => field.primary_key)
                      .every(
                        (field) =>
                          String(item[field.name] ?? "") ===
                          String(payload[field.name] ?? ""),
                      ),
                  ) ?? payload;
                await refreshFrozenMatch(recordMatch, row);
              }
              showPanelErrors(err);
            })
            .finally(() => {
              if (seq !== saveSeq.current) return;
              savingRef.current = false;
              setSaving(false);
            });
        }}
      />
      <ConfirmDialog
        open={confirmDiscard}
        title="Закрыть без сохранения?"
        description="Несохранённые изменения будут потеряны."
        cancelLabel="Остаться"
        confirmLabel="Закрыть"
        onCancel={() => setConfirmDiscard(false)}
        onCloseAutoFocus={() => {
          const target = discardFocusRef.current;
          if (target && document.contains(target)) target.focus();
        }}
        onConfirm={closePanel}
      />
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
          const effective = parseEffective(deleteEffectiveAt, setError);
          if (effective === null) return;
          if (!deleteMatch.current.recordEtag)
            freezeRecordMatch(deleteMatch, row);
          if (!deleteMatch.current.recordEtag) {
            void recordsQuery.refetch().then((refreshed) => {
              freezeRecordMatch(deleteMatch, row, refreshed.data);
              if (!deleteMatch.current.recordEtag) {
                setError(MISSING_RECORD_ETAG);
                return;
              }
              api
                .deleteRecord(
                  dictionary.name,
                  row,
                  "удаление",
                  effective,
                  deleteMatch.current,
                )
                .then(async () => {
                  setSelectedKeys([]);
                  await invalidateDictionaryQueries(
                    queryClient,
                    dictionary.name,
                  );
                })
                .catch(async (err: Error) => {
                  if (err instanceof ApiError && err.status === 412) {
                    await refreshFrozenMatch(deleteMatch, row);
                  }
                  setError(err.message);
                });
            });
            return;
          }
          api
            .deleteRecord(
              dictionary.name,
              row,
              "удаление",
              effective,
              deleteMatch.current,
            )
            .then(async () => {
              setSelectedKeys([]);
              await invalidateDictionaryQueries(queryClient, dictionary.name);
            })
            .catch(async (err: Error) => {
              if (err instanceof ApiError && err.status === 412) {
                await refreshFrozenMatch(deleteMatch, row);
              }
              setError(err.message);
            });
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
        {dictionary.historized && (
          <label className="flex flex-col gap-1 text-sm">
            Дата действия ({timeZone})
            <DateTimeField
              testId="delete-effective-at"
              timeZone={timeZone}
              value={deleteEffectiveAt}
              onChange={setDeleteEffectiveAt}
            />
          </label>
        )}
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

          const effective = parseEffective(effectiveAt, setError);
          if (effective === null) return;
          void (async () => {
            try {
              const frozen = chosen.map((row) => ({
                row,
                recordEtag: recordEtagOf(row),
              }));
              for (const item of frozen) {
                if (!item.recordEtag) {
                  throw new Error(MISSING_RECORD_ETAG);
                }
                await api.deleteRecord(
                  dictionary.name,
                  item.row,
                  "удаление",
                  effective,
                  { recordEtag: item.recordEtag },
                  "bulkDelete",
                );
              }
              setSelectedKeys([]);
              await invalidateDictionaryQueries(queryClient, dictionary.name);
            } catch (err) {
              try {
                await invalidateDictionaryQueries(queryClient, dictionary.name);
                setSelectedKeys([]);
              } catch {
                /* list stays as-is if reload fails */
              }
              if (err instanceof ApiError && err.status === 412) {
                await recordsQuery.refetch();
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
