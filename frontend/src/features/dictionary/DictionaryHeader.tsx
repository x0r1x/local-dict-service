import type { Dictionary, Me } from "@/shared/api/types";
import { can } from "@/shared/lib/permissions";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { DisabledHint } from "@/shared/ui/disabled-hint";

export function DictionaryHeader({
  dictionary,
  me,
  snapshotOpen = false,
  onHistory,
  onImport,
  onExport,
  onAdd,
  onDelete,
}: {
  dictionary: Dictionary;
  me: Me;
  snapshotOpen?: boolean;
  onHistory: () => void;
  onImport: () => void;
  onExport: (format: "csv" | "xlsx") => void;
  onAdd: () => void;
  onDelete: () => void;
}) {
  const canWrite = can(me.permissions, "dict.write_records");
  const canImport = can(me.permissions, "dict.import");
  const canDelete = can(me.permissions, "dict.delete");
  const canExport = can(me.permissions, "dict.export");

  return (
    <Card>
      <CardContent data-testid="page-header" className="flex flex-col gap-3">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 flex-col gap-2">
            <h2 className="text-2xl font-semibold tracking-tight">
              {dictionary.title || dictionary.name}
            </h2>
            <div className="text-muted-foreground">
              {dictionary.description || dictionary.name}
            </div>
            <div className="flex items-center gap-2">
              <Badge>{dictionary.historized ? "SCD2" : "SCD1"}</Badge>
              <span className="text-muted-foreground">
                {dictionary.qualified_name || dictionary.name}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              data-testid="page-history"
              onClick={onHistory}
            >
              История
            </Button>
            <DisabledHint disabled={snapshotOpen} action="Импорт">
              <Button
                variant="secondary"
                data-testid="page-import"
                disabled={!canImport || snapshotOpen}
                aria-describedby={canImport ? undefined : "import-denied"}
                onClick={onImport}
              >
                Импорт
              </Button>
            </DisabledHint>
            {canExport && (
              <>
                <Button
                  variant="secondary"
                  data-testid="export-csv"
                  onClick={() => onExport("csv")}
                >
                  CSV
                </Button>
                <Button
                  variant="secondary"
                  data-testid="export-xlsx"
                  onClick={() => onExport("xlsx")}
                >
                  Excel
                </Button>
              </>
            )}
            <DisabledHint disabled={snapshotOpen} action="Добавить запись">
              <Button
                data-testid="add-record"
                disabled={!canWrite || snapshotOpen}
                aria-describedby={
                  !canWrite
                    ? "viewer-readonly"
                    : snapshotOpen
                      ? "snapshot-readonly"
                      : undefined
                }
                onClick={onAdd}
              >
                Добавить запись
              </Button>
            </DisabledHint>
            {canDelete && (
              <DisabledHint disabled={snapshotOpen} action="Удалить таблицу">
                <Button
                  variant="destructive"
                  data-testid="delete-dictionary"
                  className="lg:ml-4"
                  disabled={snapshotOpen}
                  onClick={onDelete}
                >
                  Удалить таблицу
                </Button>
              </DisabledHint>
            )}
          </div>
        </div>
        {!canImport && (
          <p
            id="import-denied"
            data-testid="import-denied"
            className="text-sm text-muted-foreground"
          >
            Импорт недоступен для этой роли.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
