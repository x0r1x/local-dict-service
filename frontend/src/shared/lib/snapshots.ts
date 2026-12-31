import type { Snapshot } from "@/shared/api/types";

const OPERATION_LABELS: Record<string, string> = {
  create: "Создание справочника",
  append: "Добавление записей",
  overwrite: "Изменение записей",
  delete: "Удаление записей",
  schema: "Изменение схемы",
  rollback: "Откат к снимку",
};

export function isServiceSnapshot(snapshot: Snapshot): boolean {
  return snapshot.summary?.["dict.service"] === "true";
}

export function visibleSnapshots(snapshots: Snapshot[]): Snapshot[] {
  return snapshots.filter((item) => !isServiceSnapshot(item));
}

function isServiceStep(snapshot: Snapshot, snapshots: Snapshot[]): boolean {
  if (snapshot.summary?.operation !== "delete") return false;
  if (snapshot.summary?.["total-records"] !== "0") return false;
  return snapshots.some(
    (other) =>
      other.parent_id === snapshot.snapshot_id &&
      other.summary?.operation === "append" &&
      other.author === snapshot.author &&
      other.comment === snapshot.comment,
  );
}

export function operationLabel(
  snapshot: Snapshot,
  snapshots: Snapshot[],
): string {
  if (isServiceStep(snapshot, snapshots)) return "Служебный шаг записи";
  const raw =
    snapshot.operation === "overwrite"
      ? snapshot.summary?.operation
      : snapshot.operation;
  return (raw && OPERATION_LABELS[raw]) || "Изменение";
}

export function formatRelativeTime(
  iso: string,
  now: Date = new Date(),
): string {
  const text = /Z$|[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`;
  const then = new Date(text);
  if (Number.isNaN(then.getTime())) return "";
  const seconds = Math.round((now.getTime() - then.getTime()) / 1000);
  if (Math.abs(seconds) < 60) return "только что";
  const rtf = new Intl.RelativeTimeFormat("ru-RU", { numeric: "auto" });
  const abs = Math.abs(seconds);
  if (abs < 3600) return rtf.format(-Math.round(seconds / 60), "minute");
  if (abs < 86400) return rtf.format(-Math.round(seconds / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(-Math.round(seconds / 86400), "day");
  if (abs < 86400 * 365) {
    return rtf.format(-Math.round(seconds / (86400 * 30)), "month");
  }
  return rtf.format(-Math.round(seconds / (86400 * 365)), "year");
}

export function shortSnapshotId(snapshotId: string): string {
  return snapshotId.slice(-6);
}
