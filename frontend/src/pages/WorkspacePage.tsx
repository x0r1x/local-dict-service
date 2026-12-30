import { useEffect, useMemo, useState } from "react";
import { api } from "../shared/api/client";
import type { Dictionary, FieldSchema, Me } from "../shared/api/types";
import { getBusinessTimezone, getPublicConfig } from "../shared/auth/session";
import { formatBusinessMoment } from "../shared/lib/datetime";
import { can } from "../shared/lib/permissions";
import { DictionaryDetail } from "../features/dictionary/DictionaryDetail";
import { CreateDictionaryForm } from "../features/schema/CreateDictionaryForm";
import { AppFooter } from "../features/shell/AppFooter";
import { AppHeader } from "../features/shell/AppHeader";
import { Button } from "../shared/ui/button";

export function WorkspacePage({
  me,
  onLogout,
}: {
  me: Me;
  onLogout: () => void;
}) {
  const [items, setItems] = useState<Dictionary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [refreshedAt, setRefreshedAt] = useState("");
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem("dict-theme");
    return saved === "dark" ? "dark" : "ops";
  });
  const config = getPublicConfig();
  const timeZone = getBusinessTimezone();

  async function reload() {
    const list = await api.listDictionaries();
    setItems(list);
    setRefreshedAt(formatBusinessMoment(new Date().toISOString(), timeZone));
    if (!selected && list[0]) setSelected(list[0].name);
  }

  useEffect(() => {
    reload().catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  const current = useMemo(
    () => items.find((item) => item.name === selected) || null,
    [items, selected],
  );

  function chooseTheme(next: "ops" | "dark") {
    setTheme(next);
    localStorage.setItem("dict-theme", next);
  }

  const crumb = creating
    ? "Новый справочник"
    : current?.title || current?.name || "Каталог";

  return (
    <div
      className={`flex h-screen flex-col overflow-hidden bg-background text-foreground ${theme === "dark" ? "theme-dark" : "theme-ops"}`}
      data-testid="app-shell"
    >
      <AppHeader
        me={me}
        theme={theme}
        environment={config?.environment || "stand"}
        crumb={crumb}
        onTheme={chooseTheme}
        onLogout={onLogout}
        onHome={() => {
          setCreating(false);
          if (items[0]) setSelected(items[0].name);
        }}
      />
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[272px_1fr]">
        <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto border-r border-border bg-sidebar p-4 text-sidebar-foreground">
          <div className="flex items-center justify-between gap-2">
            <strong>Справочники</strong>
            <Button
              data-testid="create-dictionary"
              disabled={!can(me.permissions, "dict.create")}
              onClick={() => setCreating(true)}
            >
              Создать
            </Button>
          </div>
          {items.map((item) => (
            <a
              key={item.name}
              href={`#${item.name}`}
              data-testid={`dict-link-${item.name}`}
              aria-current={selected === item.name ? "page" : undefined}
              className={`block rounded-xl px-3 py-2 text-inherit no-underline ${selected === item.name ? "bg-sidebar-accent" : "hover:bg-sidebar-accent"}`}
              onClick={(event) => {
                event.preventDefault();
                setSelected(item.name);
                setCreating(false);
              }}
            >
              <div>{item.title || item.name}</div>
              <div className="text-sm text-muted-foreground">
                {item.name} · {item.record_count ?? 0}
              </div>
            </a>
          ))}
        </aside>
        <main
          id="main"
          tabIndex={-1}
          className="flex min-h-0 flex-col gap-4 overflow-y-auto p-6 outline-none"
        >
          {error && (
            <div className="text-destructive" data-testid="workspace-error">
              {error}
            </div>
          )}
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
            <DictionaryDetail dictionary={current} me={me} onChanged={reload} />
          ) : (
            <div className="rounded-xl bg-card p-4 ring-1 ring-foreground/10">
              Выберите справочник слева.
            </div>
          )}
        </main>
      </div>
      <AppFooter
        environment={config?.environment || "stand"}
        version={config?.version || "1.0.0"}
        build={config?.build || "local"}
        timeZone={timeZone}
        refreshedAt={refreshedAt || "—"}
      />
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
