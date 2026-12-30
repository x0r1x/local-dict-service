import { useEffect, useState } from "react";
import { api } from "../../shared/api/client";
import type { DiffResult, Me, Snapshot } from "../../shared/api/types";
import { can } from "../../shared/lib/permissions";

export function HistoryPanel({
  name,
  me,
  onTravel,
}: {
  name: string;
  me: Me;
  onTravel: (snapshotId: string | null) => void;
}) {
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [error, setError] = useState("");

  async function load() {
    setSnapshots(await api.listSnapshots(name));
  }

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, [name]);

  const current = snapshots.find((item) => item.is_current);
  const ancestors = new Set<string>();
  let cursor = current?.parent_id ?? null;
  const byId = new Map(snapshots.map((item) => [item.snapshot_id, item]));
  while (cursor != null) {
    ancestors.add(cursor);
    cursor = byId.get(cursor)?.parent_id ?? null;
  }

  return (
    <div className="stack">
      {error && <div className="error">{error}</div>}
      <table>
        <thead>
          <tr><th>Снимок</th><th>Когда</th><th>Кто</th><th>Что</th><th></th></tr>
        </thead>
        <tbody>
          {snapshots.map((item) => (
            <tr key={item.snapshot_id}>
              <td>{item.snapshot_id} {item.is_current && <span className="badge">текущий</span>}</td>
              <td>{new Date(item.timestamp).toLocaleString("ru-RU")}</td>
              <td>{item.author || "—"}</td>
              <td>{item.comment || item.operation}</td>
              <td className="row">
                <button className="btn secondary" onClick={() => onTravel(item.snapshot_id)}>Открыть</button>
                {can(me.permissions, "dict.rollback") && ancestors.has(item.snapshot_id) && (
                  <button
                    className="btn"
                    onClick={() => api.rollback(name, item.snapshot_id, "откат").then(load).catch((err: Error) => setError(err.message))}
                  >
                    Откатить
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <select value={left} onChange={(e) => setLeft(e.target.value)}>
          <option value="">Версия A</option>
          {snapshots.map((item) => <option key={item.snapshot_id} value={item.snapshot_id}>{item.snapshot_id}</option>)}
        </select>
        <select value={right} onChange={(e) => setRight(e.target.value)}>
          <option value="">Версия B</option>
          {snapshots.map((item) => <option key={item.snapshot_id} value={item.snapshot_id}>{item.snapshot_id}</option>)}
        </select>
        <button className="btn secondary" disabled={!left || !right} onClick={async () => setDiff(await api.diff(name, left, right))}>Сравнить</button>
        <button className="btn secondary" onClick={() => onTravel(null)}>Текущая версия</button>
      </div>
      {diff && (
        <div className="card stack">
          <div>Добавлено: {diff.added.length}, удалено: {diff.removed.length}, изменено: {diff.changed.length}</div>
          <div className="diff-grid">
            <div><strong>Добавлено</strong><pre>{JSON.stringify(diff.added, null, 2)}</pre></div>
            <div><strong>Удалено</strong><pre>{JSON.stringify(diff.removed, null, 2)}</pre></div>
            <div><strong>Изменено</strong><pre>{JSON.stringify(diff.changed, null, 2)}</pre></div>
          </div>
        </div>
      )}
    </div>
  );
}
