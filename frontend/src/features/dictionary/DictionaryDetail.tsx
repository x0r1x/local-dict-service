import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { fetchDictionary } from "@/entities/dictionary/api";
import { useDictionaryQuery } from "@/entities/dictionary/api/useDictionaryQuery";
import { fetchSnapshots } from "@/entities/snapshot/api";
import { ApiError } from "@/shared/api/apiError";
import { api } from "@/shared/api/client";
import type { IfMatchContext } from "@/shared/api/etag";
import { queryKeys } from "@/shared/api/queryKeys";
import { invalidateDictionaryQueries } from "@/shared/api/queryInvalidation";
import type { Dictionary, FieldSchema, Me } from "@/shared/api/types";
import { getBusinessTimezone } from "@/shared/auth/session";
import { formatBusinessMoment } from "@/shared/lib/datetime";
import { can } from "@/shared/lib/permissions";
import { RecordsPanel } from "@/features/records/RecordsPanel";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { DisabledHint } from "@/shared/ui/disabled-hint";
import { Input } from "@/shared/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { DictionaryHeader } from "@/features/dictionary/DictionaryHeader";

const SNAPSHOT_REASON = "Недоступно: открыт старый снимок, только чтение";

const SchemaEditor = lazy(() =>
  import("@/features/schema/SchemaEditor").then((module) => ({
    default: module.SchemaEditor,
  })),
);
const ImportPanel = lazy(() =>
  import("@/features/import/ImportPanel").then((module) => ({
    default: module.ImportPanel,
  })),
);
const HistoryPanel = lazy(() =>
  import("@/features/history/HistoryPanel").then((module) => ({
    default: module.HistoryPanel,
  })),
);

export function DictionaryDetail({
  dictionary,
  me,
  onChanged,
}: {
  dictionary: Dictionary;
  me: Me;
  onChanged: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const dictionaryQuery = useDictionaryQuery(dictionary.name);
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = location.pathname.endsWith("/schema")
    ? "schema"
    : location.pathname.endsWith("/import")
      ? "import"
      : location.pathname.endsWith("/history")
        ? "history"
        : "records";
  const travel = searchParams.get("snapshot");
  const schemaForm = useForm<{ fields: FieldSchema[] }>({
    defaultValues: {
      fields: dictionary.fields.filter((field) => !field.system),
    },
  });
  const [error, setError] = useState("");
  const schemaMatch = useRef<IfMatchContext>({});
  const deleteDictMatch = useRef<IfMatchContext>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteName, setDeleteName] = useState("");
  const [deleteImpact, setDeleteImpact] = useState<
    | { status: "loading" }
    | { status: "ready"; records: number | null; snapshots: number | null }
  >({ status: "loading" });
  const [createRequest, setCreateRequest] = useState(0);
  const [schemaSaving, setSchemaSaving] = useState(false);
  const [importHintOpen, setImportHintOpen] = useState(false);
  const restoreFocus = useRef(false);
  const deleteSeq = useRef(0);
  const schemaSaveLock = useRef(false);
  const pendingCreate = useRef(false);
  const importReasonId = useId();
  const snapshotOpen = Boolean(travel);
  const timeZone = getBusinessTimezone();

  useEffect(() => {
    // Сброс локального UI при смене справочника или снимка; перенос в рендер меняет поведение.
    schemaForm.reset({
      fields: dictionary.fields.filter((field) => !field.system),
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep current reset timing
    setError("");
    schemaMatch.current = {};
    deleteDictMatch.current = {};
    setCreateRequest(0);
    setSchemaSaving(false);
    setImportHintOpen(false);
    // dictionary.fields читается в момент смены name/snapshot; включение fields сбрасывало бы вкладку чаще.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when dictionary identity changes
  }, [dictionary.name, dictionary.current_snapshot_id]);

  useEffect(() => {
    // Смена справочника возвращает вкладку «Записи» и закрывает диалоги.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep current tab reset
    setConfirmDelete(false);
    setDeleteName("");
    deleteSeq.current += 1;
  }, [dictionary.name]);

  const bannerQuery = useQuery({
    queryKey: queryKeys.snapshots(dictionary.name),
    queryFn: () => fetchSnapshots(dictionary.name),
    enabled: Boolean(travel),
  });
  const bannerSnapshots =
    travel && !bannerQuery.isError && !bannerQuery.isFetching
      ? (bannerQuery.data ?? [])
      : [];

  useEffect(() => {
    if (travel !== null || !restoreFocus.current) return;
    restoreFocus.current = false;
    const add = document.querySelector<HTMLButtonElement>(
      '[data-testid="add-record"]',
    );
    if (add && !add.disabled) {
      add.focus();
      return;
    }
    document.querySelector<HTMLElement>('[data-testid="tab-records"]')?.focus();
  }, [travel]);

  function freezeSchemaMatch() {
    if (!schemaMatch.current.etag && dictionaryQuery.data?.etag) {
      schemaMatch.current = { etag: dictionaryQuery.data.etag };
    }
  }

  function dictionaryTabPath(value: string) {
    return `/dictionaries/${dictionary.schema}/${dictionary.name}/${value}`;
  }

  function applyTab(value: string) {
    if (value === "import" && !can(me.permissions, "dict.import")) return;
    if (value === "import" && snapshotOpen) return;
    if (value === "schema") {
      schemaMatch.current = {};
      freezeSchemaMatch();
    }
    navigate({ pathname: dictionaryTabPath(value), search: location.search });
  }

  function setTravel(id: string | null) {
    const next = new URLSearchParams(searchParams);
    if (id) next.set("snapshot", id);
    else next.delete("snapshot");
    setSearchParams(next);
  }

  async function refreshMatchOnConflict(
    err: unknown,
    target: { current: IfMatchContext },
  ) {
    if (!(err instanceof ApiError) || err.status !== 412) return;
    const refreshed = await dictionaryQuery.refetch();
    target.current = { etag: refreshed.data?.etag };
  }

  const schemaMutation = useMutation({
    mutationFn: async () => {
      const updated = await api.updateSchema(
        dictionary.name,
        {
          fields: schemaForm.getValues("fields").map((field) => ({
            name: field.name,
            type: field.type,
            required: field.required,
            primary_key: field.primary_key,
            unique: field.unique,
            description: field.description,
            system: field.system,
            field_id: field.field_id,
          })),
          comment: "изменение схемы",
        },
        schemaMatch.current,
      );
      if (updated.etag) {
        queryClient.setQueryData(
          queryKeys.dictionary(dictionary.name),
          updated,
        );
        schemaMatch.current = { etag: updated.etag };
      }
      return updated;
    },
    onSuccess: async () => {
      await invalidateDictionaryQueries(queryClient, dictionary.name);
      await onChanged();
    },
  });

  const deleteDictionaryMutation = useMutation({
    mutationFn: () =>
      api.deleteDictionary(dictionary.name, deleteDictMatch.current),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.dictionaries(),
      });
      await onChanged();
    },
  });

  useEffect(() => {
    if (tab !== "schema") return;
    if (!schemaMatch.current.etag && dictionaryQuery.data?.etag) {
      schemaMatch.current = { etag: dictionaryQuery.data.etag };
    }
  }, [tab, dictionaryQuery.data?.etag]);

  useEffect(() => {
    if (!confirmDelete || deleteDictMatch.current.etag) return;
    if (dictionaryQuery.data?.etag) {
      deleteDictMatch.current = { etag: dictionaryQuery.data.etag };
    }
  }, [confirmDelete, dictionaryQuery.data?.etag]);

  function openDelete() {
    const seq = ++deleteSeq.current;
    deleteDictMatch.current = { etag: dictionaryQuery.data?.etag };
    setConfirmDelete(true);
    setDeleteName("");
    setDeleteImpact({ status: "loading" });
    void Promise.allSettled([
      fetchDictionary(dictionary.name),
      fetchSnapshots(dictionary.name),
    ]).then(([dictResult, snapResult]) => {
      if (seq !== deleteSeq.current) return;
      setDeleteImpact({
        status: "ready",
        records:
          dictResult.status === "fulfilled"
            ? (dictResult.value.record_count ?? null)
            : null,
        snapshots:
          snapResult.status === "fulfilled"
            ? snapResult.value.filter(
                (item) => item.summary?.["dict.service"] !== "true",
              ).length
            : null,
      });
    });
  }

  const deleteReady = deleteImpact.status === "ready";
  const deleteNameMatches = deleteName === dictionary.name;

  const opened = bannerSnapshots.find((item) => item.snapshot_id === travel);
  const travelLabel = opened
    ? `Открыт снимок от ${formatBusinessMoment(opened.timestamp, timeZone)} (${timeZone})`
    : `Открыт снимок (${timeZone})`;

  return (
    <div className="flex flex-col gap-4">
      <DictionaryHeader
        dictionary={dictionary}
        me={me}
        snapshotOpen={snapshotOpen}
        onHistory={() => applyTab("history")}
        onImport={() => {
          if (snapshotOpen) return;
          applyTab("import");
        }}
        onExport={(format) => {
          api
            .exportRecords(dictionary.name, format)
            .catch((err: Error) => setError(err.message));
        }}
        onAdd={() => {
          applyTab("records");
          if (schemaSaveLock.current) {
            pendingCreate.current = true;
            return;
          }
          setCreateRequest((current) => current + 1);
        }}
        onDelete={openDelete}
      />
      {!can(me.permissions, "dict.write_records") && (
        <p
          id="viewer-readonly"
          data-testid="viewer-readonly"
          className="text-sm text-muted-foreground"
        >
          Просмотр, поиск и выгрузка доступны. Изменение записей недоступно.
        </p>
      )}
      {travel && (
        <p
          id="snapshot-readonly"
          data-testid="snapshot-readonly"
          className="text-sm text-muted-foreground"
        >
          Открыт снимок. Добавление записей недоступно.
        </p>
      )}
      {error && (
        <div className="text-destructive" data-testid="page-error">
          {error}
        </div>
      )}
      <Tabs value={tab} onValueChange={applyTab}>
        <TabsList>
          <TabsTrigger data-testid="tab-records" value="records">
            Записи
          </TabsTrigger>
          <TabsTrigger data-testid="tab-schema" value="schema">
            Схема
          </TabsTrigger>
          <TabsTrigger
            data-testid="tab-import"
            value="import"
            disabled={!can(me.permissions, "dict.import")}
            aria-disabled={snapshotOpen ? true : undefined}
            aria-describedby={snapshotOpen ? importReasonId : undefined}
            className="relative"
            onMouseEnter={() => {
              if (snapshotOpen) setImportHintOpen(true);
            }}
            onMouseLeave={() => setImportHintOpen(false)}
            onFocus={() => {
              if (snapshotOpen) setImportHintOpen(true);
            }}
            onBlur={() => setImportHintOpen(false)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setImportHintOpen(false);
              }
            }}
          >
            Импорт
            {snapshotOpen ? (
              <span id={importReasonId} className="sr-only">
                {SNAPSHOT_REASON}
              </span>
            ) : null}
            {snapshotOpen && importHintOpen ? (
              <span
                role="tooltip"
                className="absolute z-20 mt-1 rounded-md bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
              >
                {SNAPSHOT_REASON}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger data-testid="tab-history" value="history">
            История
          </TabsTrigger>
        </TabsList>
        <Card>
          <CardContent>
            <TabsContent value="records">
              {travel ? (
                <div
                  data-testid="snapshot-banner"
                  role="status"
                  aria-atomic="true"
                  className="mb-3 flex flex-wrap items-start justify-between gap-3 rounded-lg bg-muted px-3 py-2"
                >
                  <div className="min-w-0">
                    <p
                      data-testid="snapshot-banner-title"
                      className="font-medium"
                    >
                      {travelLabel}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Только чтение: добавление, изменение, удаление и импорт
                      недоступны.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    data-testid="snapshot-banner-current"
                    onClick={() => {
                      restoreFocus.current = true;
                      setTravel(null);
                    }}
                  >
                    К текущей версии
                  </Button>
                </div>
              ) : null}
              <RecordsPanel
                key={`${dictionary.schema}/${dictionary.name}`}
                dictionary={dictionary}
                me={me}
                snapshotId={travel}
                createRequest={createRequest}
                onCreateHandled={() => setCreateRequest(0)}
              />
            </TabsContent>
            <TabsContent value="schema">
              <div className="flex flex-col gap-3">
                {dictionary.historized && (
                  <p className="text-sm text-muted-foreground">
                    Колонки интервала:{" "}
                    <span data-testid="schema-interval-from">
                      {dictionary.valid_from_column}
                    </span>
                    {" / "}
                    <span data-testid="schema-interval-to">
                      {dictionary.valid_to_column}
                    </span>
                  </p>
                )}
                <Suspense fallback={<p role="status">Загрузка…</p>}>
                  <FormProvider {...schemaForm}>
                    <SchemaEditor
                      readOnly={
                        !can(me.permissions, "dict.schema") ||
                        schemaSaving ||
                        snapshotOpen
                      }
                    />
                  </FormProvider>
                </Suspense>
                {can(me.permissions, "dict.schema") && (
                  <DisabledHint disabled={snapshotOpen} action="Сбросить">
                    <Button
                      variant="secondary"
                      data-testid="schema-reset"
                      disabled={schemaSaving || snapshotOpen}
                      onClick={() => {
                        schemaForm.reset({
                          fields: dictionary.fields.filter(
                            (field) => !field.system,
                          ),
                        });
                        setError("");
                      }}
                    >
                      Сбросить
                    </Button>
                  </DisabledHint>
                )}
                {can(me.permissions, "dict.schema") && (
                  <DisabledHint
                    disabled={snapshotOpen}
                    action="Сохранить схему"
                  >
                    <Button
                      data-testid="save-schema"
                      disabled={schemaSaving || snapshotOpen}
                      onClick={async () => {
                        schemaSaveLock.current = true;
                        setSchemaSaving(true);
                        setError("");
                        try {
                          if (!schemaMatch.current.etag) freezeSchemaMatch();
                          await schemaMutation.mutateAsync();
                        } catch (err) {
                          await refreshMatchOnConflict(err, schemaMatch);
                          setError((err as Error).message);
                        } finally {
                          schemaSaveLock.current = false;
                          setSchemaSaving(false);
                          if (pendingCreate.current) {
                            pendingCreate.current = false;
                            applyTab("records");
                            setCreateRequest((current) => current + 1);
                          }
                        }
                      }}
                    >
                      Сохранить схему
                    </Button>
                  </DisabledHint>
                )}
                {error && (
                  <div className="text-destructive" data-testid="schema-error">
                    {error}
                  </div>
                )}
              </div>
            </TabsContent>
            <TabsContent value="import">
              {can(me.permissions, "dict.import") && (
                <Suspense fallback={<p role="status">Загрузка…</p>}>
                  <ImportPanel dictionary={dictionary} onDone={onChanged} />
                </Suspense>
              )}
            </TabsContent>
            <TabsContent value="history" forceMount hidden={tab !== "history"}>
              <Suspense fallback={<p role="status">Загрузка…</p>}>
                <HistoryPanel
                  name={dictionary.name}
                  me={me}
                  snapshotId={travel}
                  active={tab === "history"}
                  onTravel={(id) => {
                    const next = new URLSearchParams(searchParams);
                    if (id) next.set("snapshot", id);
                    else next.delete("snapshot");
                    navigate({
                      pathname: dictionaryTabPath("records"),
                      search: next.toString() ? `?${next.toString()}` : "",
                    });
                  }}
                />
              </Suspense>
            </TabsContent>
          </CardContent>
        </Card>
      </Tabs>
      <ConfirmDialog
        open={confirmDelete}
        title={`Удалить таблицу «${dictionary.title || dictionary.name}»?`}
        description="Действие необратимо. Будут удалены таблица, все её записи и вся история снимков."
        confirmLabel="Удалить таблицу"
        confirmVariant="destructive"
        confirmDisabled={!deleteReady || !deleteNameMatches}
        onCancel={() => {
          setConfirmDelete(false);
          setDeleteName("");
        }}
        onCloseAutoFocus={() => {
          document
            .querySelector<HTMLElement>('[data-testid="delete-dictionary"]')
            ?.focus();
        }}
        onConfirm={() => {
          if (!deleteReady || !deleteNameMatches) return;
          setConfirmDelete(false);
          setDeleteName("");
          deleteDictionaryMutation.mutateAsync().catch(async (err: Error) => {
            await refreshMatchOnConflict(err, deleteDictMatch);
            setError(err.message);
          });
        }}
      >
        <div data-testid="delete-dict-impact" className="text-sm">
          {deleteImpact.status === "loading" ? (
            <p
              data-testid="delete-dict-impact-loading"
              role="status"
              className="animate-pulse text-muted-foreground"
            >
              Загрузка…
            </p>
          ) : (
            <ul className="list-disc space-y-1 pl-5">
              <li>
                Записей в таблице:{" "}
                {deleteImpact.records === null
                  ? "нет данных"
                  : deleteImpact.records}
              </li>
              <li>
                Снимков истории:{" "}
                {deleteImpact.snapshots === null
                  ? "нет данных"
                  : deleteImpact.snapshots}
              </li>
            </ul>
          )}
        </div>
        <label className="flex flex-col gap-1 text-sm break-all">
          Для подтверждения введите имя таблицы {dictionary.name}
          <Input
            data-testid="delete-dict-name"
            value={deleteName}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setDeleteName(event.target.value)}
          />
        </label>
      </ConfirmDialog>
    </div>
  );
}
