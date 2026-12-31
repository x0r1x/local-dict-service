import { useEffect, useState } from "react";
import { api } from "../../shared/api/client";
import type { Dictionary, Me } from "../../shared/api/types";
import { can } from "../../shared/lib/permissions";
import { RecordsPanel } from "../records/RecordsPanel";
import { SchemaEditor } from "../schema/SchemaEditor";
import { ImportPanel } from "../import/ImportPanel";
import { HistoryPanel } from "../history/HistoryPanel";
import { Button } from "../../shared/ui/button";
import { Card, CardContent } from "../../shared/ui/card";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../shared/ui/tabs";
import { DictionaryHeader } from "./DictionaryHeader";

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
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [createRequest, setCreateRequest] = useState(0);
  const [schemaSaving, setSchemaSaving] = useState(false);

  useEffect(() => {
    setFields(dictionary.fields);
    setTravel(null);
    setError("");
    setCreateRequest(0);
    setSchemaSaving(false);
  }, [dictionary.name, dictionary.current_snapshot_id]);

  return (
    <div className="flex flex-col gap-4">
      <DictionaryHeader
        dictionary={dictionary}
        me={me}
        snapshotOpen={Boolean(travel)}
        onHistory={() => setTab("history")}
        onImport={() => setTab("import")}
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
          >
            Импорт
          </TabsTrigger>
          <TabsTrigger data-testid="tab-history" value="history">
            История
          </TabsTrigger>
        </TabsList>
        <Card>
          <CardContent>
            <TabsContent value="records">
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
                  readOnly={!can(me.permissions, "dict.schema") || schemaSaving}
                />
                {can(me.permissions, "dict.schema") && (
                  <Button
                    variant="secondary"
                    data-testid="schema-reset"
                    disabled={schemaSaving}
                    onClick={() => {
                      setFields(dictionary.fields);
                      setError("");
                    }}
                  >
                    Сбросить
                  </Button>
                )}
                {can(me.permissions, "dict.schema") && (
                  <Button
                    data-testid="save-schema"
                    disabled={schemaSaving}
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
            <TabsContent value="history">
              <HistoryPanel
                name={dictionary.name}
                me={me}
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
