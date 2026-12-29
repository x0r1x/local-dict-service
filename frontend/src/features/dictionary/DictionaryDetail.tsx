import { useEffect, useState } from "react";
import { api } from "../../shared/api/client";
import type { Dictionary, Me } from "../../shared/api/types";
import { can } from "../../shared/lib/permissions";
import { RecordsPanel } from "../records/RecordsPanel";
import { SchemaEditor } from "../schema/SchemaEditor";
import { ImportPanel } from "../import/ImportPanel";
import { HistoryPanel } from "../history/HistoryPanel";
import { Badge } from "../../shared/ui/badge";
import { Button } from "../../shared/ui/button";
import { Card, CardContent } from "../../shared/ui/card";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../shared/ui/tabs";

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

  useEffect(() => {
    setFields(dictionary.fields);
    setTravel(null);
    setError("");
  }, [dictionary.name, dictionary.current_snapshot_id]);

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">
              {dictionary.title || dictionary.name}
            </h2>
            <div className="text-muted-foreground">
              {dictionary.description || dictionary.name}
            </div>
            <div className="flex items-center gap-2">
              <Badge>{dictionary.historized ? "SCD2" : "SCD1"}</Badge>
              <span className="text-muted-foreground">{dictionary.name}</span>
            </div>
          </div>
          <Button
            variant="destructive"
            disabled={!can(me.permissions, "dict.delete")}
            data-testid="delete-dictionary"
            onClick={() => setConfirmDelete(true)}
          >
            Удалить таблицу
          </Button>
        </CardContent>
      </Card>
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
              />
            </TabsContent>
            <TabsContent value="schema">
              <div className="flex flex-col gap-3">
                <SchemaEditor
                  fields={fields.filter((field) => !field.system)}
                  onChange={setFields}
                  readOnly={!can(me.permissions, "dict.schema")}
                />
                {can(me.permissions, "dict.schema") && (
                  <Button
                    variant="secondary"
                    data-testid="schema-reset"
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
                    onClick={async () => {
                      try {
                        await api.updateSchema(dictionary.name, {
                          fields,
                          comment: "изменение схемы",
                        });
                        await onChanged();
                      } catch (err) {
                        setError((err as Error).message);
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
        title="Удалить таблицу?"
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
