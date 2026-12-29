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

  return (
    <div className="card stack">
      <h2>Новый справочник</h2>
      <div className="grid-2">
        <label>Имя таблицы<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Заголовок<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      </div>
      <label>Описание<textarea value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <SchemaEditor fields={fields} onChange={setFields} />
      {error && <div className="error">{error}</div>}
      <div className="row">
        <button
          className="btn"
          onClick={async () => {
            try {
              const created = await api.createDictionary({ name, title, description, fields, comment: "создание таблицы" });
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
