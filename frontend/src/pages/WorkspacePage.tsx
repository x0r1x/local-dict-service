import { useEffect, useMemo, useState } from "react";
import { api } from "../shared/api/client";
import type { Dictionary, FieldSchema, Me } from "../shared/api/types";
import { can } from "../shared/lib/permissions";
import { DictionaryDetail } from "../features/dictionary/DictionaryDetail";
import { CreateDictionaryForm } from "../features/schema/CreateDictionaryForm";
import { Badge } from "../shared/ui/badge";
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
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem("dict-theme");
    return saved === "dark" ? "dark" : "ops";
  });

  async function reload() {
    const list = await api.listDictionaries();
    setItems(list);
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

  function chooseTheme(next: string) {
    setTheme(next);
    localStorage.setItem("dict-theme", next);
  }

  return (
    <div
      className={`grid min-h-screen grid-rows-[auto_1fr] bg-background text-foreground ${theme === "dark" ? "theme-dark" : "theme-ops"}`}
      data-testid="app-shell"
    >
      <header className="flex items-center justify-between bg-header px-6 py-3 text-header-foreground">
        <div className="flex items-center gap-2 font-bold">
          <span className="grid size-7 place-items-center rounded-lg bg-white text-sm text-primary">
            С
          </span>
          Локальные справочники
        </div>
        <div className="flex items-center gap-3">
          <div
            className="flex gap-1 rounded-full bg-white/15 p-1"
            role="group"
            aria-label="Вариант оформления"
          >
            <Button
              data-testid="theme-ops"
              size="sm"
              variant={theme === "ops" ? "secondary" : "ghost"}
              className={
                theme === "ops" ? "" : "bg-[#064e78] text-header-foreground"
              }
              onClick={() => chooseTheme("ops")}
            >
              Операционный
            </Button>
            <Button
              data-testid="theme-dark"
              size="sm"
              variant={theme === "dark" ? "secondary" : "ghost"}
              className={
                theme === "dark" ? "" : "bg-[#064e78] text-header-foreground"
              }
              onClick={() => chooseTheme("dark")}
            >
              Тёмный
            </Button>
          </div>
          <a
            data-testid="swagger-link"
            className="text-header-foreground underline-offset-4 hover:underline"
            href="/api/v1/docs"
            target="_blank"
            rel="noreferrer"
          >
            Swagger
          </a>
          <span data-testid="current-user">{me.username}</span>
          <Badge data-testid="current-role" variant="secondary">
            {me.role}
          </Badge>
          <Button
            className="bg-[#064e78] text-header-foreground hover:bg-[#053e60]"
            data-testid="logout"
            variant="secondary"
            onClick={onLogout}
          >
            Выйти
          </Button>
        </div>
      </header>
      <div className="grid min-h-0 grid-cols-1 md:grid-cols-[272px_1fr]">
        <aside className="flex max-h-[calc(100vh-4rem)] flex-col gap-3 overflow-y-auto border-r border-border bg-sidebar p-4 text-sidebar-foreground">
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
        <main className="flex flex-col gap-4 p-6">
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
