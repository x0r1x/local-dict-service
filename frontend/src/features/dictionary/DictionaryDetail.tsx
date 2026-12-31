import { useEffect, useId, useRef, useState } from "react";
import { api } from "../../shared/api/client";
import type { Dictionary, Me, Snapshot } from "../../shared/api/types";
import { getBusinessTimezone } from "../../shared/auth/session";
import { formatBusinessMoment } from "../../shared/lib/datetime";
import { can } from "../../shared/lib/permissions";
import { RecordsPanel } from "../records/RecordsPanel";
import { SchemaEditor } from "../schema/SchemaEditor";
import { ImportPanel } from "../import/ImportPanel";
import { HistoryPanel } from "../history/HistoryPanel";
import { Button } from "../../shared/ui/button";
import { Card, CardContent } from "../../shared/ui/card";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog";
import { DisabledHint } from "../../shared/ui/disabled-hint";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../shared/ui/tabs";
import { DictionaryHeader } from "./DictionaryHeader";

const SNAPSHOT_REASON = "Недоступно: открыт старый снимок, только чтение";

export function DictionaryDetail({
  dictionary,
  me,
  onChanged,
}: {
  dictionary: Dictionary;
  me: Me;
  onChanged: () => Promise<void>;
}) {
  const [tab, setTab] = useState("records");
  const [fields, setFields] = useState(dictionary.fields);
  const [travel, setTravel] = useState<string | null>(null);
  const [bannerSnapshots, setBannerSnapshots] = useState<Snapshot[]>([]);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [createRequest, setCreateRequest] = useState(0);
  const [schemaSaving, setSchemaSaving] = useState(false);
  const [importHintOpen, setImportHintOpen] = useState(false);
  const restoreFocus = useRef(false);
  const importReasonId = useId();
  const snapshotOpen = Boolean(travel);
  const timeZone = getBusinessTimezone();

  useEffect(() => {
    setFields(dictionary.fields);
    setTravel(null);
    setBannerSnapshots([]);
    setError("");
    setCreateRequest(0);
    setSchemaSaving(false);
    setImportHintOpen(false);
  }, [dictionary.name, dictionary.current_snapshot_id]);

  useEffect(() => {
    setTab("records");
  }, [dictionary.name]);

  useEffect(() => {
    if (!travel) {
      setBannerSnapshots([]);
      return;
    }
    let cancelled = false;
    api
      .listSnapshots(dictionary.name)
      .then((items) => {
        if (!cancelled) setBannerSnapshots(items);
      })
      .catch(() => {
        if (!cancelled) setBannerSnapshots([]);
      });
    return () => {
      cancelled = true;
    };
  }, [travel, dictionary.name]);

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
        onHistory={() => setTab("history")}
        onImport={() => {
          if (snapshotOpen) return;
          setTab("import");
        }}
        onExport={(format) => {
          api
            .exportRecords(dictionary.name, format)
            .catch((err: Error) => setError(err.message));
        }}
        onAdd={() => {
          setTab("records");
          setCreateRequest((current) => current + 1);
        }}
        onDelete={() => setConfirmDelete(true)}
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
      <Tabs
        value={tab}
        onValueChange={(value) => {
          if (value === "import" && !can(me.permissions, "dict.import")) return;
          if (value === "import" && snapshotOpen) return;
          setTab(value);
        }}
      >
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
                key={dictionary.name}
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
                <SchemaEditor
                  fields={fields.filter((field) => !field.system)}
                  onChange={setFields}
                  readOnly={
                    !can(me.permissions, "dict.schema") ||
                    schemaSaving ||
                    snapshotOpen
                  }
                />
                {can(me.permissions, "dict.schema") && (
                  <DisabledHint disabled={snapshotOpen} action="Сбросить">
                    <Button
                      variant="secondary"
                      data-testid="schema-reset"
                      disabled={schemaSaving || snapshotOpen}
                      onClick={() => {
                        setFields(dictionary.fields);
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
                        setSchemaSaving(true);
                        setError("");
                        try {
                          await api.updateSchema(dictionary.name, {
                            fields,
                            comment: "изменение схемы",
                          });
                          await onChanged();
                        } catch (err) {
                          setError((err as Error).message);
                        } finally {
                          setSchemaSaving(false);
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
                <ImportPanel dictionary={dictionary} onDone={onChanged} />
              )}
            </TabsContent>
            <TabsContent value="history" forceMount hidden={tab !== "history"}>
              <HistoryPanel
                name={dictionary.name}
                me={me}
                snapshotId={travel}
                active={tab === "history"}
                onTravel={(id) => {
                  setTravel(id);
                  setTab("records");
                }}
              />
            </TabsContent>
          </CardContent>
        </Card>
      </Tabs>
      <ConfirmDialog
        open={confirmDelete}
        title={`Удалить таблицу ${dictionary.title || dictionary.name}?`}
        description="Таблица и её данные будут удалены."
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          api
            .deleteDictionary(dictionary.name)
            .then(onChanged)
            .catch((err: Error) => setError(err.message));
        }}
      />
    </div>
  );
}
