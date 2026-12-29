import { useEffect, useState } from "react";
import { api } from "../../shared/api/client";
import type { Dictionary, Me } from "../../shared/api/types";
import { can } from "../../shared/lib/permissions";
import { RecordsPanel } from "../records/RecordsPanel";
import { SchemaEditor } from "../schema/SchemaEditor";
import { ImportPanel } from "../import/ImportPanel";
import { HistoryPanel } from "../history/HistoryPanel";

export function DictionaryDetail({
  dictionary,
  me,
  onChanged,
}: {
  dictionary: Dictionary;
  me: Me;
  onChanged: () => Promise<void>;
}) {
  const [tab, setTab] = useState<"records" | "schema" | "import" | "history">("records");
  const [fields, setFields] = useState(dictionary.fields);
  const [travel, setTravel] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setFields(dictionary.fields);
    setTravel(null);
    setError("");
  }, [dictionary.name, dictionary.current_snapshot_id]);

  return (
    <div className="stack">
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div>
            <h2 style={{ margin: 0 }}>{dictionary.title || dictionary.name}</h2>
            <div className="muted">{dictionary.description || dictionary.name}</div>
            <div className="row" style={{ marginTop: 8 }}>
              <span className="badge">{dictionary.historized ? "SCD2" : "SCD1"}</span>
              <span className="muted">{dictionary.name}</span>
            </div>
          </div>
          <button
            className="btn danger"
            disabled={!can(me.permissions, "dict.delete")}
            onClick={() => api.deleteDictionary(dictionary.name).then(onChanged)}
          >
            Удалить таблицу
          </button>
        </div>
      </div>
      <div className="tabs">
        <button className={`tab ${tab === "records" ? "active" : ""}`} onClick={() => setTab("records")}>Записи</button>
        <button className={`tab ${tab === "schema" ? "active" : ""}`} onClick={() => setTab("schema")}>Схема</button>
        <button
          className={`tab ${tab === "import" ? "active" : ""}`}
          disabled={!can(me.permissions, "dict.import")}
          onClick={() => setTab("import")}
        >
          Импорт
        </button>
        <button className={`tab ${tab === "history" ? "active" : ""}`} onClick={() => setTab("history")}>История</button>
      </div>
      <div className="card">
        {tab === "records" && <RecordsPanel key={dictionary.name} dictionary={dictionary} me={me} snapshotId={travel} />}
        {tab === "schema" && (
          <div className="stack">
            <SchemaEditor fields={fields.filter((field) => !field.system)} onChange={setFields} readOnly={!can(me.permissions, "dict.schema")} />
            {can(me.permissions, "dict.schema") && (
              <button
                className="btn"
                onClick={async () => {
                  try {
                    await api.updateSchema(dictionary.name, { fields, comment: "изменение схемы" });
                    await onChanged();
                  } catch (err) {
                    setError((err as Error).message);
                  }
                }}
              >
                Сохранить схему
              </button>
            )}
            {error && <div className="error">{error}</div>}
          </div>
        )}
        {tab === "import" && can(me.permissions, "dict.import") && <ImportPanel dictionary={dictionary} onDone={onChanged} />}
        {tab === "history" && <HistoryPanel name={dictionary.name} me={me} onTravel={(id) => { setTravel(id); setTab("records"); }} />}
      </div>
    </div>
  );
}
