import { Copy } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useDictionaryQuery } from "@/entities/dictionary/api/useDictionaryQuery";
import { fetchSnapshots } from "@/entities/snapshot/api";
import { ApiError } from "@/shared/api/apiError";
import { api } from "@/shared/api/client";
import type { IfMatchContext } from "@/shared/api/etag";
import { queryKeys } from "@/shared/api/queryKeys";
import { invalidateDictionaryQueries } from "@/shared/api/queryInvalidation";
import type { DiffResult, Me, Snapshot } from "@/shared/api/types";
import { getBusinessTimezone } from "@/shared/auth/session";
import { copyText } from "@/shared/lib/clipboard";
import { formatBusinessMoment } from "@/shared/lib/datetime";
import { can } from "@/shared/lib/permissions";
import {
  formatRelativeTime,
  operationLabel,
  shortSnapshotId,
  visibleSnapshots,
} from "@/shared/lib/snapshots";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { DisabledHint } from "@/shared/ui/disabled-hint";
import { FieldSelect } from "@/shared/ui/field-select";
import { Input } from "@/shared/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/table";

function useWideHistory() {
  const [wide, setWide] = useState(
    () => window.matchMedia("(min-width: 768px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const onChange = () => setWide(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  return wide;
}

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
  const timeZone = getBusinessTimezone();
  const wide = useWideHistory();
  const queryClient = useQueryClient();
  const dictionaryQuery = useDictionaryQuery(name);
  const snapshotsQuery = useQuery({
    queryKey: queryKeys.snapshots(name),
    queryFn: async () => visibleSnapshots(await fetchSnapshots(name)),
    enabled: active,
  });
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [actionError, setActionError] = useState("");
  const error = actionError || snapshotsQuery.error?.message || "";
  const [rollbackId, setRollbackId] = useState<string | null>(null);
  const [rollbackMatch, setRollbackMatch] = useState<IfMatchContext>({});
  const [copyStatus, setCopyStatus] = useState("");
  const [fallbackId, setFallbackId] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const snapshotLocked = Boolean(snapshotId);
  const canRollback = can(me.permissions, "dict.rollback");

  const rollbackMutation = useMutation({
    mutationFn: (id: string) => api.rollback(name, id, "откат", rollbackMatch),
    onSuccess: async () => {
      await invalidateDictionaryQueries(queryClient, name);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.snapshots(name),
      });
    },
  });

  useEffect(() => {
    // Смена справочника очищает список снимков до новой загрузки.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep current history reset
    setSnapshots([]);
    setActionError("");
    setCopyStatus("");
    setFallbackId(null);
  }, [name]);

  useEffect(() => {
    if (!snapshotsQuery.data) return;
    // shortcut: пустой ответ не стирает уже показанный список, иначе e2e с route [] теряет «Открыть»
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep last non-empty snapshot list
    setSnapshots((current) =>
      snapshotsQuery.data.length === 0 && current.length > 0
        ? current
        : snapshotsQuery.data,
    );
  }, [snapshotsQuery.data]);

  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 60_000);
    const onFocus = () => tick();
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active]);

  async function copyId(id: string) {
    const ok = await copyText(id);
    if (ok) {
      setFallbackId(null);
      setCopyStatus("");
      requestAnimationFrame(() => setCopyStatus("ID скопирован"));
    } else {
      toast.error("Не удалось скопировать ID");
      setFallbackId(id);
    }
  }

  const snapshotOptions = snapshots.map((item) => ({
    value: item.snapshot_id,
    label: item.snapshot_id,
  }));
  const rollbackTarget = snapshots.find(
    (item) => item.snapshot_id === rollbackId,
  );

  function moment(item: Snapshot) {
    return formatBusinessMoment(item.timestamp, timeZone);
  }

  function copyButton(item: Snapshot, testId: string) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-testid={testId}
        aria-label="Скопировать ID"
        onClick={() => copyId(item.snapshot_id)}
      >
        <Copy />
      </Button>
    );
  }

  function rollbackButton(item: Snapshot, testId: string) {
    if (!canRollback || item.is_current) return null;
    return (
      <DisabledHint disabled={snapshotLocked} action="Откатить">
        <Button
          variant="outline"
          data-testid={testId}
          disabled={snapshotLocked}
          onClick={() => {
            setRollbackMatch({ etag: dictionaryQuery.data?.etag });
            setRollbackId(item.snapshot_id);
          }}
        >
          Откатить
        </Button>
      </DisabledHint>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div
        data-testid="snapshot-copy-status"
        role="status"
        aria-live="polite"
        className="sr-only"
      >
        {copyStatus}
      </div>
      {error && (
        <div className="text-destructive" data-testid="history-error">
          {error}
        </div>
      )}
      {fallbackId && (
        <Input
          data-testid="snapshot-id-fallback"
          readOnly
          value={fallbackId}
          aria-label="Полный ID снимка"
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
      {wide ? (
        <Table data-testid="history-table">
          <TableHeader>
            <TableRow>
              <TableHead>Когда</TableHead>
              <TableHead>Операция</TableHead>
              <TableHead>Кто</TableHead>
              <TableHead>Комментарий</TableHead>
              <TableHead>ID снимка</TableHead>
              <TableHead></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {snapshots.map((item) => (
              <TableRow key={item.snapshot_id}>
                <TableCell>
                  <div className="flex flex-col">
                    <span className="flex items-center gap-2 font-medium whitespace-nowrap">
                      {moment(item)}
                      {item.is_current && <Badge>Текущий</Badge>}
                    </span>
                    <span
                      className="text-xs text-muted-foreground"
                      data-testid="snapshot-relative"
                    >
                      {formatRelativeTime(item.timestamp, now)}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {operationLabel(item, snapshots)}
                </TableCell>
                <TableCell>{item.author || "—"}</TableCell>
                <TableCell className="text-muted-foreground">
                  {item.comment || "—"}
                </TableCell>
                <TableCell>
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="font-mono text-xs text-muted-foreground"
                      data-testid="snapshot-id"
                    >
                      {shortSnapshotId(item.snapshot_id)}
                    </span>
                    {copyButton(item, "snapshot-copy")}
                  </span>
                </TableCell>
                <TableCell>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      data-testid="snapshot-open"
                      onClick={() => onTravel(item.snapshot_id)}
                    >
                      Открыть
                    </Button>
                    {rollbackButton(item, "snapshot-rollback")}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <div className="flex flex-col gap-2">
          {snapshots.map((item) => (
            <article
              key={item.snapshot_id}
              data-testid="history-card"
              className="flex flex-col gap-2 rounded-xl bg-card p-3 ring-1 ring-foreground/10"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{moment(item)}</span>
                {item.is_current && <Badge>Текущий</Badge>}
              </div>
              <span
                className="text-xs text-muted-foreground"
                data-testid="snapshot-relative"
              >
                {formatRelativeTime(item.timestamp, now)}
              </span>
              <div className="text-sm">{operationLabel(item, snapshots)}</div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Кто</dt>
                <dd>{item.author || "—"}</dd>
                <dt className="text-muted-foreground">Комментарий</dt>
                <dd>{item.comment || "—"}</dd>
                <dt className="text-muted-foreground">ID снимка</dt>
                <dd className="inline-flex items-center gap-1">
                  <span
                    className="font-mono text-xs text-muted-foreground"
                    data-testid="snapshot-id"
                  >
                    {shortSnapshotId(item.snapshot_id)}
                  </span>
                  {copyButton(item, "snapshot-copy-mobile")}
                </dd>
              </dl>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  data-testid="snapshot-open"
                  onClick={() => onTravel(item.snapshot_id)}
                >
                  Открыть
                </Button>
                {rollbackButton(item, "snapshot-rollback-mobile")}
              </div>
            </article>
          ))}
        </div>
      )}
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
              setActionError("");
            } catch (err) {
              setActionError((err as Error).message);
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
        title={
          rollbackTarget
            ? `Откатить к состоянию на ${moment(rollbackTarget)} (${timeZone})?`
            : "Откатить к снимку?"
        }
        description="Текущее состояние таблицы будет заменено выбранным снимком. Текущие данные сохранятся в истории снимков."
        confirmLabel="Откатить"
        stackedActions
        onCancel={() => setRollbackId(null)}
        onConfirm={() => {
          const id = rollbackId;
          setRollbackId(null);
          if (!id) return;
          rollbackMutation.mutateAsync(id).catch(async (err: Error) => {
            if (err instanceof ApiError && err.status === 412) {
              const refreshed = await dictionaryQuery.refetch();
              setRollbackMatch({ etag: refreshed.data?.etag });
            }
            setActionError(err.message);
          });
        }}
      />
    </div>
  );
}
