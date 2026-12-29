import { useState } from "react";
import { api } from "../../shared/api/client";
import type { FieldSchema } from "../../shared/api/types";
import { emptyField } from "../../pages/WorkspacePage";
import { SchemaEditor } from "./SchemaEditor";

export function CreateDictionaryForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [fields, setFields] = useState<FieldSchema[]>([
    { ...emptyField(), name: "code", primary_key: true, required: true },
    { ...emptyField(), name: "name", required: true },
  ]);
  const [error, setError] = useState("");
  const [historized, setHistorized] = useState(true);
  const [preset, setPreset] = useState("valid");
  const [validFrom, setValidFrom] = useState("valid_from_dttm");
  const [validTo, setValidTo] = useState("valid_to_dttm");

  return (
    <div className="card stack">
      <h2>Новый справочник</h2>
      <div className="grid-2">
        <label>Имя таблицы<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Заголовок<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      </div>
      <label>Описание<textarea value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <label>Тип историзации
        <select value={historized ? "scd2" : "scd1"} onChange={(e) => setHistorized(e.target.value === "scd2")}>
          <option value="scd2">SCD2 — интервалы действия</option>
          <option value="scd1">SCD1 — перезапись без истории</option>
        </select>
      </label>
      {historized && (
        <>
          <label>Колонки интервала
            <select
              value={preset}
              onChange={(e) => {
                const next = e.target.value;
                setPreset(next);
                if (next === "valid") {
                  setValidFrom("valid_from_dttm");
                  setValidTo("valid_to_dttm");
                }
                if (next === "start_end") {
                  setValidFrom("start_dttm");
                  setValidTo("end_dttm");
                }
              }}
            >
              <option value="valid">valid_from_dttm / valid_to_dttm</option>
              <option value="start_end">start_dttm / end_dttm</option>
              <option value="custom">Свои имена колонок</option>
            </select>
          </label>
          {preset === "custom" && (
            <div className="grid-2">
              <label>Колонка начала<input value={validFrom} onChange={(e) => setValidFrom(e.target.value)} /></label>
              <label>Колонка окончания<input value={validTo} onChange={(e) => setValidTo(e.target.value)} /></label>
            </div>
          )}
        </>
      )}
      <SchemaEditor fields={fields} onChange={setFields} />
      {error && <div className="error">{error}</div>}
      <div className="row">
        <button
          className="btn"
          onClick={async () => {
            try {
              const created = await api.createDictionary({
                name,
                title,
                description,
                fields,
                comment: "создание таблицы",
                historized,
                validity_preset: preset,
                valid_from_column: historized ? validFrom : undefined,
                valid_to_column: historized ? validTo : undefined,
              });
              await onCreated(created.name);
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          Создать Iceberg-таблицу
        </button>
        <button className="btn secondary" onClick={onCancel}>Отмена</button>
      </div>
    </div>
  );
}
