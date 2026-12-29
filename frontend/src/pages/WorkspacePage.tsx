import { useEffect, useMemo, useState } from "react";
import { api } from "../shared/api/client";
import type { Dictionary, FieldSchema, Me } from "../shared/api/types";
import { can } from "../shared/lib/permissions";
import { DictionaryDetail } from "../features/dictionary/DictionaryDetail";
import { CreateDictionaryForm } from "../features/schema/CreateDictionaryForm";

export function WorkspacePage({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const [items, setItems] = useState<Dictionary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState(() => localStorage.getItem("dict-theme") || "vitrina");

  async function reload() {
    const list = await api.listDictionaries();
    setItems(list);
    if (!selected && list[0]) setSelected(list[0].name);
  }

  useEffect(() => {
    reload().catch((err: Error) => setError(err.message));
  }, []);

  const current = useMemo(() => items.find((item) => item.name === selected) || null, [items, selected]);

  function chooseTheme(next: string) {
    setTheme(next);
    localStorage.setItem("dict-theme", next);
  }

  return (
    <div className={`shell theme-${theme}`}>
      <header className="topbar">
        <div className="brand"><span className="brand-mark">С</span>Локальные справочники</div>
        <div className="meta">
          <div className="theme-switch" role="group" aria-label="Вариант оформления">
            <button className={theme === "vitrina" ? "active" : ""} onClick={() => chooseTheme("vitrina")}>Витрина</button>
            <button className={theme === "ops" ? "active" : ""} onClick={() => chooseTheme("ops")}>Операционный</button>
            <button className={theme === "dark" ? "active" : ""} onClick={() => chooseTheme("dark")}>Тёмный</button>
          </div>
          <span>{me.username}</span>
          <span className="badge">{me.role}</span>
          <button className="btn secondary" onClick={onLogout}>Выйти</button>
        </div>
      </header>
      <div className="layout">
        <aside className="sidebar stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong>Справочники</strong>
            <button className="btn" disabled={!can(me.permissions, "dict.create")} onClick={() => setCreating(true)}>Создать</button>
          </div>
          {items.map((item) => (
            <a
              key={item.name}
              href={`#${item.name}`}
              className={`dict-link ${selected === item.name ? "active" : ""}`}
              onClick={(event) => {
                event.preventDefault();
                setSelected(item.name);
                setCreating(false);
              }}
            >
              <div>{item.title || item.name}</div>
              <div className="muted">{item.name} · {item.record_count ?? 0}</div>
            </a>
          ))}
        </aside>
        <main className="content stack">
          {error && <div className="error">{error}</div>}
          {creating && can(me.permissions, "dict.create") ? (
            <CreateDictionaryForm
              onCancel={() => setCreating(false)}
              onCreated={async (name) => {
                setCreating(false);
                await reload();
                setSelected(name);
              }}
            />
          ) : current ? (
            <DictionaryDetail
              dictionary={current}
              me={me}
              onChanged={reload}
            />
          ) : (
            <div className="card">Выберите справочник слева.</div>
          )}
        </main>
      </div>
    </div>
  );
}

export const emptyField = (): FieldSchema => ({
  name: "",
  type: "string",
  required: false,
  primary_key: false,
  unique: false,
  description: "",
});
