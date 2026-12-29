import { useEffect, useState } from "react";
import { api } from "../../shared/api/client";
import type { Dictionary, Me } from "../../shared/api/types";
import { can } from "../../shared/lib/permissions";

export function RecordsPanel({
  dictionary,
  me,
  snapshotId,
}: {
  dictionary: Dictionary;
  me: Me;
  snapshotId?: number | null;
}) {
  const [search, setSearch] = useState("");
  const [filterField, setFilterField] = useState(dictionary.fields[0]?.name || "");
  const [filterValue, setFilterValue] = useState("");
  const [sortBy, setSortBy] = useState(dictionary.fields[0]?.name || "");
  const [sortDir, setSortDir] = useState("asc");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [effectiveAt, setEffectiveAt] = useState("");
  const [asOfDate, setAsOfDate] = useState("");
  const [history, setHistory] = useState<Record<string, unknown>[] | null>(null);
  const pageSize = 10;
  const writable = can(me.permissions, "dict.write_records") && !snapshotId;
  const businessFields = dictionary.fields.filter((field) => !field.system);
  const visibleFields = dictionary.historized ? dictionary.fields : businessFields;

  async function load() {
    const params = new URLSearchParams({
      page: String(page),
      page_size: String(pageSize),
      sort_dir: sortDir,
    });
    if (search) params.set("search", search);
    if (sortBy) params.set("sort_by", sortBy);
    if (filterField && filterValue) {
      params.set("filter_field", filterField);
      params.set("filter_value", filterValue);
    }
    if (snapshotId) params.set("snapshot_id", String(snapshotId));
    if (asOfDate) params.set("as_of_date", asOfDate);
    const data = await api.listRecords(dictionary.name, params);
    setRows(data.items);
    setTotal(data.total);
  }

  useEffect(() => {
    load().catch((err: Error) => setError(err.message));
  }, [dictionary.name, page, sortBy, sortDir, snapshotId, asOfDate]);

  return (
    <div className="stack">
      <div className="row">
        <input placeholder="Поиск" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={filterField} onChange={(e) => setFilterField(e.target.value)}>
          {dictionary.fields.map((field) => <option key={field.name}>{field.name}</option>)}
        </select>
        <input placeholder="Фильтр" value={filterValue} onChange={(e) => setFilterValue(e.target.value)} />
        <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
          {dictionary.fields.map((field) => <option key={field.name}>{field.name}</option>)}
        </select>
        <select value={sortDir} onChange={(e) => setSortDir(e.target.value)}>
          <option value="asc">по возрастанию</option>
          <option value="desc">по убыванию</option>
        </select>
        {dictionary.historized && (
          <label>Состояние на дату
            <input type="datetime-local" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
          </label>
        )}
        <button className="btn secondary" onClick={() => { setPage(1); load().catch((err: Error) => setError(err.message)); }}>Применить</button>
        {can(me.permissions, "dict.export") && (
          <>
            <button className="btn secondary" onClick={() => api.exportRecords(dictionary.name, "csv")}>CSV</button>
            <button className="btn secondary" onClick={() => api.exportRecords(dictionary.name, "xlsx")}>Excel</button>
          </>
        )}
      </div>
      {error && <div className="error">{error}</div>}
      {history && (
        <div className="card stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong>Версии записи</strong>
            <button className="btn secondary" onClick={() => setHistory(null)}>Закрыть</button>
          </div>
          <table>
            <thead>
              <tr>{visibleFields.map((field) => <th key={field.name}>{field.name}</th>)}</tr>
            </thead>
            <tbody>
              {history.map((row, index) => (
                <tr key={index}>{visibleFields.map((field) => <td key={field.name}>{String(row[field.name] ?? "")}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <table>
        <thead>
          <tr>
            {visibleFields.map((field) => <th key={field.name}>{field.name}</th>)}
            {writable && <th></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {visibleFields.map((field) => <td key={field.name}>{String(row[field.name] ?? "")}</td>)}
              <td className="row">
                {dictionary.historized && (
                  <button
                    className="btn secondary"
                    onClick={() => {
                      const key = Object.fromEntries(businessFields.filter((field) => field.primary_key).map((field) => [field.name, String(row[field.name] ?? "")]));
                      api.recordHistory(dictionary.name, key).then(setHistory).catch((err: Error) => setError(err.message));
                    }}
                  >
                    Версии
                  </button>
                )}
                {writable && (
                  <>
                    <button className="btn secondary" onClick={() => setDraft(Object.fromEntries(businessFields.map((field) => [field.name, String(row[field.name] ?? "")])))}>Изменить</button>
                    <button className="btn danger" onClick={() => api.deleteRecord(dictionary.name, row, "удаление", effectiveAt).then(load).catch((err: Error) => setError(err.message))}>Удалить</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <button className="btn secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Назад</button>
        <span className="muted">Стр. {page} · {total} записей</span>
        <button className="btn secondary" disabled={page * pageSize >= total} onClick={() => setPage(page + 1)}>Вперёд</button>
      </div>
      {writable && (
        <div className="card stack">
          <strong>Запись</strong>
          <div className="grid-2">
            {businessFields.map((field) => (
              <label key={field.name}>{field.name}
                <input value={draft[field.name] || ""} onChange={(e) => setDraft({ ...draft, [field.name]: e.target.value })} />
              </label>
            ))}
          </div>
          {dictionary.historized && (
            <label>Дата действия
              <input type="datetime-local" value={effectiveAt} onChange={(e) => setEffectiveAt(e.target.value)} />
            </label>
          )}
          <div className="row">
            <button className="btn" onClick={() => api.insertRecord(dictionary.name, draft, "добавление", effectiveAt).then(() => { setDraft({}); return load(); }).catch((err: Error) => setError(err.message))}>Добавить</button>
            <button className="btn secondary" onClick={() => api.updateRecord(dictionary.name, draft, "изменение", effectiveAt).then(load).catch((err: Error) => setError(err.message))}>Сохранить изменения</button>
          </div>
        </div>
      )}
    </div>
  );
}
