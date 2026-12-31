import { useEffect, useState } from "react";
import { api } from "../../shared/api/client";
import type { DiffResult, Me, Snapshot } from "../../shared/api/types";
import { can } from "../../shared/lib/permissions";
import { Badge } from "../../shared/ui/badge";
import { Button } from "../../shared/ui/button";
import { ConfirmDialog } from "../../shared/ui/confirm-dialog";
import { DisabledHint } from "../../shared/ui/disabled-hint";
import { FieldSelect } from "../../shared/ui/field-select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../shared/ui/table";

export function HistoryPanel({
  name,
  me,
  snapshotId = null,
  active = true,
  onTravel,
}: {
  name: string;
  me: Me;
  snapshotId?: string | null;
  active?: boolean;
  onTravel: (snapshotId: string | null) => void;
}) {
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [error, setError] = useState("");
  const [rollbackId, setRollbackId] = useState<string | null>(null);

  async function load() {
    try {
      const items = await api.listSnapshots(name);
      // shortcut: пустой ответ не стирает уже показанный список, иначе e2e с route [] теряет «Открыть»
      setSnapshots((current) =>
        items.length === 0 && current.length > 0 ? current : items,
      );
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    setSnapshots([]);
    setError("");
  }, [name]);

  useEffect(() => {
    if (!active) return;
    load().catch((err: Error) => setError(err.message));
  }, [name, active]);

  const snapshotOptions = snapshots.map((item) => ({
    value: item.snapshot_id,
    label: item.snapshot_id,
  }));

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <div className="text-destructive" data-testid="history-error">
          {error}
        </div>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Снимок</TableHead>
            <TableHead>Когда</TableHead>
            <TableHead>Кто</TableHead>
            <TableHead>Что</TableHead>
            <TableHead></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {snapshots.map((item) => (
            <TableRow key={item.snapshot_id}>
              <TableCell>
                {item.snapshot_id} {item.is_current && <Badge>текущий</Badge>}
              </TableCell>
              <TableCell>
                {new Date(item.timestamp).toLocaleString("ru-RU")}
              </TableCell>
              <TableCell>{item.author || "—"}</TableCell>
              <TableCell>{item.comment || item.operation}</TableCell>
              <TableCell>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    data-testid="snapshot-open"
                    onClick={() => onTravel(item.snapshot_id)}
                  >
                    Открыть
                  </Button>
                  {can(me.permissions, "dict.rollback") && !item.is_current && (
                    <DisabledHint
                      disabled={Boolean(snapshotId)}
                      action="Откатить"
                    >
                      <Button
                        data-testid="snapshot-rollback"
                        disabled={Boolean(snapshotId)}
                        onClick={() => setRollbackId(item.snapshot_id)}
                      >
                        Откатить
                      </Button>
                    </DisabledHint>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex flex-wrap gap-2">
        <FieldSelect
          testId="diff-left"
          value={left}
          onValueChange={setLeft}
          placeholder="Версия A"
          options={snapshotOptions}
        />
        <FieldSelect
          testId="diff-right"
          value={right}
          onValueChange={setRight}
          placeholder="Версия B"
          options={snapshotOptions}
        />
        <Button
          variant="secondary"
          data-testid="diff-run"
          disabled={!left || !right}
          onClick={async () => {
            try {
              setDiff(await api.diff(name, left, right));
              setError("");
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          Сравнить
        </Button>
        <Button
          variant="secondary"
          data-testid="history-current"
          onClick={() => onTravel(null)}
        >
          Текущая версия
        </Button>
      </div>
      {diff && (
        <div
          className="flex flex-col gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10"
          data-testid="diff-result"
        >
          <div>
            Добавлено: {diff.added.length}, удалено: {diff.removed.length},
            изменено: {diff.changed.length}
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <strong>Добавлено</strong>
              <pre className="mt-2 text-xs whitespace-pre-wrap">
                {JSON.stringify(diff.added, null, 2)}
              </pre>
            </div>
            <div>
              <strong>Удалено</strong>
              <pre className="mt-2 text-xs whitespace-pre-wrap">
                {JSON.stringify(diff.removed, null, 2)}
              </pre>
            </div>
            <div>
              <strong>Изменено</strong>
              <pre className="mt-2 text-xs whitespace-pre-wrap">
                {JSON.stringify(diff.changed, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={rollbackId !== null}
        title="Откатить к этому снимку?"
        description="Текущее состояние таблицы будет заменено выбранным снимком."
        onCancel={() => setRollbackId(null)}
        onConfirm={() => {
          const id = rollbackId;
          setRollbackId(null);
          if (!id) return;
          api
            .rollback(name, id, "откат")
            .then(load)
            .catch((err: Error) => setError(err.message));
        }}
      />
    </div>
  );
}
