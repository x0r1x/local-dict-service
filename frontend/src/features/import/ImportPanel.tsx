import { useState } from "react";
import { api } from "../../shared/api/client";
import type { Dictionary, ImportPreview, ImportValidation } from "../../shared/api/types";

export function ImportPanel({ dictionary, onDone }: { dictionary: Dictionary; onDone: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mode, setMode] = useState("append");
  const [validation, setValidation] = useState<ImportValidation | null>(null);
  const [error, setError] = useState("");
  const [effectiveAt, setEffectiveAt] = useState("");

  return (
    <div className="stack">
      <input type="file" accept=".csv,.xlsx" onChange={(e) => setFile(e.target.files?.[0] || null)} />
      <button
        className="btn secondary"
        disabled={!file}
        onClick={async () => {
          if (!file) return;
          try {
            const data = await api.previewImport(dictionary.name, file);
            setPreview(data);
            setMapping(data.suggested_mapping);
            setError("");
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        Предпросмотр
      </button>
      {preview && (
        <>
          <div className="muted">Строк: {preview.total_rows}</div>
          <table>
            <thead><tr><th>Колонка файла</th><th>Поле справочника</th></tr></thead>
            <tbody>
              {preview.columns.map((column) => (
                <tr key={column}>
                  <td>{column}</td>
                  <td>
                    <select value={mapping[column] || ""} onChange={(e) => setMapping({ ...mapping, [column]: e.target.value })}>
                      <option value="">—</option>
                      {dictionary.fields.filter((field) => !field.system).map((field) => <option key={field.name}>{field.name}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            {dictionary.historized && (
              <label>Дата действия
                <input type="datetime-local" value={effectiveAt} onChange={(e) => setEffectiveAt(e.target.value)} />
              </label>
            )}
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="append">Добавить к существующим</option>
              <option value="replace">Полная замена</option>
            </select>
            <button
              className="btn secondary"
              onClick={async () => {
                if (!file) return;
                try {
                  setValidation(await api.validateImport(dictionary.name, file, mapping, mode));
                  setError("");
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            >
              Проверить
            </button>
            <button
              className="btn"
              onClick={async () => {
                if (!file) return;
                try {
                  await api.commitImport(dictionary.name, file, mapping, mode, "импорт", effectiveAt);
                  await onDone();
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            >
              Загрузить
            </button>
          </div>
        </>
      )}
      {validation && (
        <div>
          <div className={validation.valid ? "ok" : "error"}>
            Принято: {validation.accepted_rows}, ошибок: {validation.rejected_rows}
          </div>
          {validation.errors.map((item) => <div key={item.row} className="error">Строка {item.row}: {item.message}</div>)}
        </div>
      )}
      {error && <div className="error">{error}</div>}
    </div>
  );
}
