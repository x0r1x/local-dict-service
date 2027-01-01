import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Navigate, Outlet, useNavigate, useParams } from "react-router";
import { fetchDictionaries } from "@/entities/dictionary/api";
import { queryKeys } from "@/shared/api/queryKeys";
import type { Me } from "@/shared/api/types";
import { getBusinessTimezone, getPublicConfig } from "@/shared/auth/session";
import { formatBusinessMoment } from "@/shared/lib/datetime";
import { can } from "@/shared/lib/permissions";
import { CatalogNav } from "@/features/catalog/CatalogNav";
import { DictionaryDetail } from "@/features/dictionary/DictionaryDetail";
const CreateDictionaryForm = lazy(() =>
  import("@/features/schema/CreateDictionaryForm").then((module) => ({
    default: module.CreateDictionaryForm,
  })),
);
import { AppFooter } from "@/features/shell/AppFooter";
import { AppHeader } from "@/features/shell/AppHeader";
import {
  readFavorites,
  toggleFavorite,
  writeFavorites,
} from "@/shared/lib/catalog";

export function WorkspacePage({
  me,
  onLogout,
}: {
  me: Me;
  onLogout: () => void | Promise<void>;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { schema: pathSchema, name: pathName } = useParams();
  const [creating, setCreating] = useState(false);
  const dictionariesQuery = useQuery({
    queryKey: queryKeys.dictionaries(),
    queryFn: fetchDictionaries,
  });
  const [actionError, setActionError] = useState("");
  const error = actionError || dictionariesQuery.error?.message || "";
  const items = useMemo(
    () => dictionariesQuery.data ?? [],
    [dictionariesQuery.data],
  );
  const refreshedAt = dictionariesQuery.dataUpdatedAt
    ? formatBusinessMoment(
        new Date(dictionariesQuery.dataUpdatedAt).toISOString(),
        getBusinessTimezone(),
      )
    : "";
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
    await queryClient.invalidateQueries({ queryKey: queryKeys.dictionaries() });
  }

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

  const currentName = pathName ?? items[0]?.name ?? null;
  const current = useMemo(
    () => items.find((item) => item.name === currentName) || null,
    [items, currentName],
  );
  const schemaMismatch = Boolean(
    current && pathSchema && current.schema !== pathSchema,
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
    : schemaMismatch
      ? "Справочник не найден"
      : current?.title || current?.name || "Каталог";
  const catalogOverlay = catalogOpen && narrow;

  if (!pathName && !creating && items[0] && dictionariesQuery.isSuccess) {
    return (
      <Navigate
        to={`/dictionaries/${items[0].schema}/${items[0].name}/records`}
        replace
      />
    );
  }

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
            setActionError(err.message),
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
            selected={creating ? null : currentName}
            query={catalogQuery}
            favorites={favorites}
            me={me}
            onQuery={setCatalogQuery}
            onSelect={() => {
              setCreating(false);
              setCatalogOpen(false);
            }}
            onFavorite={(name) => {
              setFavorites((currentFavorites) => {
                const next = toggleFavorite(currentFavorites, name);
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
            <Suspense fallback={<p role="status">Загрузка…</p>}>
              <CreateDictionaryForm
                onCancel={() => setCreating(false)}
                onCreated={async (name) => {
                  setCreating(false);
                  await reload();
                  const created = (
                    queryClient.getQueryData<typeof items>(
                      queryKeys.dictionaries(),
                    ) ?? []
                  ).find((item) => item.name === name);
                  if (created) {
                    navigate(
                      `/dictionaries/${created.schema}/${created.name}/records`,
                    );
                  }
                }}
              />
            </Suspense>
          ) : schemaMismatch ? (
            <div className="rounded-xl bg-card p-4 ring-1 ring-foreground/10">
              <h2 className="text-2xl font-semibold tracking-tight">
                Справочник не найден
              </h2>
            </div>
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
      <Outlet />
    </div>
  );
}
