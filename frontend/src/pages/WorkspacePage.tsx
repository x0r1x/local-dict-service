import { useEffect, useMemo, useState } from "react";
import { api } from "../shared/api/client";
import type { Dictionary, FieldSchema, Me } from "../shared/api/types";
import { getBusinessTimezone, getPublicConfig } from "../shared/auth/session";
import { formatBusinessMoment } from "../shared/lib/datetime";
import { can } from "../shared/lib/permissions";
import { CatalogNav } from "../features/catalog/CatalogNav";
import { DictionaryDetail } from "../features/dictionary/DictionaryDetail";
import { CreateDictionaryForm } from "../features/schema/CreateDictionaryForm";
import { AppFooter } from "../features/shell/AppFooter";
import { AppHeader } from "../features/shell/AppHeader";
import {
  readFavorites,
  toggleFavorite,
  writeFavorites,
} from "../shared/lib/catalog";

export function WorkspacePage({
  me,
  onLogout,
}: {
  me: Me;
  onLogout: () => void | Promise<void>;
}) {
  const [items, setItems] = useState<Dictionary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [refreshedAt, setRefreshedAt] = useState("");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [favorites, setFavorites] = useState<string[]>(() =>
    readFavorites(me.username),
  );
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [narrow, setNarrow] = useState(
    () => window.matchMedia("(max-width: 767px)").matches,
  );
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
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load catalog on mount
    reload().catch((err: Error) => setError(err.message));
    // reload замыкает selected и timeZone; повторный запуск на каждом рендере сбрасывал бы каталог.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load catalog once on mount
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const onChange = () => setNarrow(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!catalogOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setCatalogOpen(false);
      document
        .querySelector<HTMLElement>('[data-testid="catalog-menu"]')
        ?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [catalogOpen]);

  const current = useMemo(
    () => items.find((item) => item.name === selected) || null,
    [items, selected],
  );

  function chooseTheme(next: "ops" | "dark") {
    const root = document.documentElement;
    root.classList.add("theme-switching");
    root.classList.toggle("dark", next === "dark");
    setTheme(next);
    localStorage.setItem("dict-theme", next);
    requestAnimationFrame(() => {
      root.classList.remove("theme-switching");
    });
  }

  const crumb = creating
    ? "Новый справочник"
    : current?.title || current?.name || "Каталог";
  const catalogOverlay = catalogOpen && narrow;

  return (
    <div
      className="flex h-screen flex-col overflow-hidden bg-background text-foreground"
      data-testid="app-shell"
    >
      <AppHeader
        me={me}
        theme={theme}
        environment={config?.environment || "stand"}
        crumb={crumb}
        onTheme={chooseTheme}
        onLogout={() => {
          Promise.resolve(onLogout()).catch((err: Error) =>
            setError(err.message),
          );
        }}
        onHome={() => {
          setCreating(false);
        }}
        catalogOpen={catalogOpen}
        onMenu={() => setCatalogOpen((open) => !open)}
      />
      <div className="relative grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[288px_1fr]">
        <div
          className={`${catalogOpen ? "absolute inset-0 z-20 flex md:static" : "hidden md:flex"} min-h-0`}
        >
          <CatalogNav
            items={items}
            selected={creating ? null : selected}
            query={catalogQuery}
            favorites={favorites}
            me={me}
            onQuery={setCatalogQuery}
            onSelect={(name) => {
              setSelected(name);
              setCreating(false);
              setCatalogOpen(false);
            }}
            onFavorite={(name) => {
              setFavorites((current) => {
                const next = toggleFavorite(current, name);
                writeFavorites(me.username, next);
                return next;
              });
            }}
            onCreate={() => {
              setCreating(true);
              setCatalogOpen(false);
            }}
          />
        </div>
        <main
          id="main"
          tabIndex={-1}
          inert={catalogOverlay || undefined}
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
