import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import {
  dictionaries as seed,
  snapshots,
  versions,
  type Dictionary,
  type Role,
} from "./data";

type Screen =
  | "records"
  | "create"
  | "import"
  | "history"
  | "empty"
  | "error";

type Panel = "none" | "edit" | "versions" | "diff";

const roleLabel: Record<Role, string> = {
  admin: "Администратор",
  user: "Редактор",
  viewer: "Наблюдатель",
};

function canWrite(role: Role) {
  return role === "admin" || role === "user";
}

function canAdmin(role: Role) {
  return role === "admin";
}

export function PrototypeApp() {
  const params = new URLSearchParams(window.location.search);
  const initialRole = (params.get("role") as Role) || "admin";
  const initialScreen = (params.get("screen") as Screen) || "records";
  const initialDict = params.get("dict") || "countries";
  const initialTheme = params.get("theme") === "dark" ? "dark" : "ops";

  const [role, setRole] = useState<Role>(
    initialRole === "viewer" || initialRole === "user" ? initialRole : "admin",
  );
  const [theme, setTheme] = useState<"ops" | "dark">(initialTheme);
  const [screen, setScreen] = useState<Screen>(initialScreen);
  const [dictName, setDictName] = useState(initialDict);
  const [query, setQuery] = useState(params.get("screen") === "empty" ? "нет совпадений" : "");
  const [selected, setSelected] = useState<string[]>(
    params.get("bulk") === "1" ? ["AM", "BY"] : [],
  );
  const [panel, setPanel] = useState<Panel>(
    params.get("panel") === "edit" || params.get("panel") === "versions" || params.get("panel") === "diff"
      ? (params.get("panel") as Panel)
      : "none",
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [density, setDensity] = useState<"compact" | "normal">("normal");
  const [createStep, setCreateStep] = useState(1);
  const [importStep, setImportStep] = useState(params.get("importStep") ? Number(params.get("importStep")) : 1);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<string[]>(["countries", "products"]);
  const [navQuery, setNavQuery] = useState("");
  const [toast, setToast] = useState("");

  const dict = seed.find((item) => item.name === dictName) || seed[0];
  const writable = canWrite(role);
  const admin = canAdmin(role);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("dict-theme", theme);
  }, [theme]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen(true);
      }
      if (event.key === "Escape") {
        setCommandOpen(false);
        setPanel("none");
        setMenuFor(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const rows = useMemo(() => {
    const key = dict.fields[0].name;
    return dict.rows.filter((row) => {
      if (!query.trim()) return true;
      return Object.values(row).some((value) =>
        value.toLowerCase().includes(query.trim().toLowerCase()),
      );
    }).map((row) => ({ ...row, _key: row[key] }));
  }, [dict, query]);

  const visibleDicts = seed.filter((item) => {
    const hay = `${item.title} ${item.name}`.toLowerCase();
    return hay.includes(navQuery.trim().toLowerCase());
  });

  function openDict(name: string) {
    setDictName(name);
    setScreen("records");
    setSelected([]);
    setPanel("none");
    setQuery("");
    setSidebarOpen(false);
  }

  function notify(text: string) {
    setToast(text);
    window.setTimeout(() => setToast(""), 2400);
  }

  const rowPad = density === "compact" ? "py-1.5" : "py-2.5";

  return (
    <div
      className={`flex min-h-screen flex-col bg-background text-foreground ${theme === "dark" ? "theme-dark" : "theme-ops"}`}
      data-testid="prototype-shell"
    >
      <a className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2" href="#main">
        К содержанию
      </a>
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-header px-3 text-header-foreground md:px-4">
        <Button
          variant="ghost"
          className="text-header-foreground md:hidden"
          aria-label="Открыть список справочников"
          onClick={() => setSidebarOpen(true)}
        >
          Меню
        </Button>
        <div className="flex min-w-0 items-center gap-2 font-semibold">
          <span className="grid size-7 place-items-center rounded-md bg-white text-sm text-primary">С</span>
          <span className="truncate">Справочники</span>
        </div>
        <Badge className="hidden bg-[#064e78] text-white sm:inline-flex">Стенд</Badge>
        <nav aria-label="Хлебные крошки" className="hidden min-w-0 items-center gap-2 text-sm text-white/90 lg:flex">
          <button className="hover:underline" onClick={() => openDict(dict.name)}>Справочники</button>
          <span aria-hidden="true">/</span>
          <span className="truncate">{screen === "create" ? "Новый справочник" : dict.title}</span>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="secondary"
            className="hidden bg-[#064e78] text-white hover:bg-[#053e60] sm:inline-flex"
            onClick={() => setCommandOpen(true)}
          >
            Поиск Ctrl+K
          </Button>
          <label className="sr-only" htmlFor="role-switch">Роль прототипа</label>
          <select
            id="role-switch"
            className="h-8 rounded-md border border-white/20 bg-[#064e78] px-2 text-sm text-white"
            value={role}
            onChange={(event) => setRole(event.target.value as Role)}
          >
            <option value="admin">admin</option>
            <option value="user">user</option>
            <option value="viewer">viewer</option>
          </select>
          <Button
            variant="secondary"
            className="bg-[#064e78] text-white hover:bg-[#053e60]"
            onClick={() => setTheme(theme === "dark" ? "ops" : "dark")}
          >
            {theme === "dark" ? "Тёмный" : "Операционный"}
          </Button>
          <div className="hidden items-center gap-2 md:flex">
            <span className="text-sm">{role === "admin" ? "admin" : role === "user" ? "editor" : "viewer"}</span>
            <Badge variant="secondary">{roleLabel[role]}</Badge>
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside
          className={`fixed inset-y-14 left-0 z-20 flex w-72 flex-col border-r border-border bg-sidebar text-sidebar-foreground md:static md:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"}`}
        >
          <div className="flex items-center justify-between gap-2 p-3">
            <strong>Каталог</strong>
            <Button
              size="sm"
              disabled={!admin}
              title={admin ? "Создать справочник" : "Создание доступно роли admin"}
              onClick={() => {
                setScreen("create");
                setCreateStep(1);
                setSidebarOpen(false);
              }}
            >
              Создать
            </Button>
          </div>
          {!admin && (
            <p className="px-3 pb-2 text-xs text-muted-foreground">
              Создание справочника доступно роли admin.
            </p>
          )}
          <div className="px-3 pb-2">
            <Input
              aria-label="Поиск справочника"
              placeholder="Найти справочник"
              value={navQuery}
              onChange={(event) => setNavQuery(event.target.value)}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Избранное</p>
            {visibleDicts.filter((item) => favorites.includes(item.name)).map((item) => (
              <DictLink key={`fav-${item.name}`} item={item} active={item.name === dict.name && screen !== "create"} onOpen={openDict} />
            ))}
            <p className="mt-2 px-2 py-1 text-xs font-medium text-muted-foreground">Все справочники</p>
            {visibleDicts.map((item) => (
              <DictLink
                key={item.name}
                item={item}
                active={item.name === dict.name && screen !== "create"}
                favorite={favorites.includes(item.name)}
                onOpen={openDict}
                onFavorite={() =>
                  setFavorites((current) =>
                    current.includes(item.name)
                      ? current.filter((name) => name !== item.name)
                      : [...current, item.name],
                  )
                }
              />
            ))}
          </div>
        </aside>

        <main id="main" className="flex min-w-0 flex-1 flex-col">
          <div className="flex-1 p-4 md:p-6">
            {screen === "create" ? (
              <CreateWizard step={createStep} onStep={setCreateStep} onCancel={() => setScreen("records")} onDone={() => { setScreen("records"); notify("Справочник создан"); }} />
            ) : (
              <>
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-2xl font-semibold tracking-tight">{dict.title}</h1>
                      <Badge>{dict.historized ? "SCD2" : "SCD1"}</Badge>
                      <span className="text-sm text-muted-foreground">{dict.name}</span>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{dict.description}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => setScreen("history")}>История</Button>
                    <Button
                      variant="secondary"
                      disabled={!writable}
                      title={writable ? "Импорт" : "Импорт доступен ролям admin и user"}
                      onClick={() => { setScreen("import"); setImportStep(1); }}
                    >
                      Импорт
                    </Button>
                    <Button variant="secondary">Экспорт</Button>
                    <Button
                      disabled={!writable}
                      onClick={() => setPanel("edit")}
                    >
                      Добавить запись
                    </Button>
                    {admin && (
                      <Button variant="destructive">Удалить таблицу</Button>
                    )}
                  </div>
                </div>

                {!writable && (
                  <div className="mb-4 rounded-lg border border-border bg-card px-3 py-2 text-sm" role="status">
                    Роль viewer: записи можно смотреть, искать и выгружать. Изменение, импорт и удаление недоступны.
                  </div>
                )}

                <div className="mb-3 flex gap-1 border-b border-border">
                  {[
                    ["records", "Записи"],
                    ["history", "Снимки"],
                  ].map(([id, label]) => (
                    <button
                      key={id}
                      className={`border-b-2 px-3 py-2 text-sm ${screen === id || (id === "records" && (screen === "empty" || screen === "error")) ? "border-primary font-medium" : "border-transparent text-muted-foreground"}`}
                      onClick={() => setScreen(id as Screen)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {screen === "history" ? (
                  <HistoryView onDiff={() => setPanel("diff")} admin={admin} />
                ) : screen === "import" ? (
                  <ImportWizard step={importStep} historized={dict.historized} onStep={setImportStep} onCancel={() => setScreen("records")} onDone={() => { setScreen("records"); notify("Импорт завершён"); }} />
                ) : (
                  <RecordsView
                    dict={dict}
                    rows={screen === "empty" ? [] : rows}
                    query={query}
                    onQuery={setQuery}
                    selected={selected}
                    onSelected={setSelected}
                    writable={writable}
                    densityPad={rowPad}
                    density={density}
                    onDensity={setDensity}
                    menuFor={menuFor}
                    onMenu={setMenuFor}
                    onEdit={() => setPanel("edit")}
                    onVersions={() => setPanel("versions")}
                    error={screen === "error"}
                    empty={screen === "empty" || rows.length === 0}
                    onClear={() => { setQuery(""); setScreen("records"); }}
                  />
                )}
              </>
            )}
          </div>
          <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-card px-4 py-2 text-xs text-muted-foreground">
            <span>Стенд</span>
            <span>Версия 0.3.0</span>
            <span>Europe/Moscow</span>
            <span>Каталог обновлён 12:40</span>
            <a className="underline-offset-2 hover:underline" href="/api/v1/docs">API</a>
            <a className="underline-offset-2 hover:underline" href="#help">Справка</a>
          </footer>
        </main>
      </div>

      {panel !== "none" && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={() => setPanel("none")}>
          <section
            className="flex h-full w-full max-w-xl flex-col bg-card shadow-xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="panel-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <h2 id="panel-title" className="text-lg font-semibold">
                {panel === "edit" ? "Запись" : panel === "versions" ? "Версии записи A-1" : "Сравнение версий"}
              </h2>
              <Button variant="ghost" onClick={() => setPanel("none")}>Закрыть</Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {panel === "edit" && <EditForm dict={dict} writable={writable} error={screen === "error"} />}
              {panel === "versions" && <VersionTimeline />}
              {panel === "diff" && <DiffView />}
            </div>
            {panel === "edit" && (
              <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
                <Button variant="secondary" onClick={() => setPanel("none")}>Отмена</Button>
                <Button disabled={!writable} onClick={() => { setPanel("none"); notify("Запись сохранена"); }}>Сохранить</Button>
              </div>
            )}
          </section>
        </div>
      )}

      {commandOpen && (
        <div className="fixed inset-0 z-50 grid place-items-start bg-black/40 p-4 pt-24" onClick={() => setCommandOpen(false)}>
          <div className="mx-auto w-full max-w-lg rounded-xl bg-card p-3 shadow-xl" onClick={(event) => event.stopPropagation()}>
            <Input autoFocus aria-label="Командная строка" placeholder="Справочник или действие" />
            <ul className="mt-2 text-sm">
              {seed.map((item) => (
                <li key={item.name}>
                  <button className="w-full rounded-md px-2 py-2 text-left hover:bg-muted" onClick={() => { openDict(item.name); setCommandOpen(false); }}>
                    Открыть {item.title}
                  </button>
                </li>
              ))}
              <li>
                <button className="w-full rounded-md px-2 py-2 text-left hover:bg-muted" onClick={() => { setScreen("create"); setCommandOpen(false); }}>
                  Создать справочник
                </button>
              </li>
            </ul>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-12 right-4 z-50 rounded-lg bg-foreground px-3 py-2 text-sm text-background" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function DictLink({
  item,
  active,
  favorite,
  onOpen,
  onFavorite,
}: {
  item: Dictionary;
  active: boolean;
  favorite?: boolean;
  onOpen: (name: string) => void;
  onFavorite?: () => void;
}) {
  return (
    <div className={`mb-1 flex items-center rounded-lg ${active ? "bg-sidebar-accent" : "hover:bg-sidebar-accent"}`}>
      <button className="min-w-0 flex-1 px-3 py-2 text-left" onClick={() => onOpen(item.name)}>
        <div className="truncate font-medium">{item.title}</div>
        <div className="truncate text-xs text-muted-foreground">{item.name} · {item.rows.length}</div>
      </button>
      {onFavorite && (
        <button className="px-2 text-sm" aria-label={favorite ? "Убрать из избранного" : "В избранное"} onClick={onFavorite}>
          {favorite ? "★" : "☆"}
        </button>
      )}
    </div>
  );
}

function RecordsView({
  dict,
  rows,
  query,
  onQuery,
  selected,
  onSelected,
  writable,
  densityPad,
  density,
  onDensity,
  menuFor,
  onMenu,
  onEdit,
  onVersions,
  error,
  empty,
  onClear,
}: {
  dict: Dictionary;
  rows: Record<string, string>[];
  query: string;
  onQuery: (value: string) => void;
  selected: string[];
  onSelected: (value: string[]) => void;
  writable: boolean;
  densityPad: string;
  density: "compact" | "normal";
  onDensity: (value: "compact" | "normal") => void;
  menuFor: string | null;
  onMenu: (value: string | null) => void;
  onEdit: () => void;
  onVersions: () => void;
  error: boolean;
  empty: boolean;
  onClear: () => void;
}) {
  const keys = rows.map((row) => row._key);
  const allSelected = keys.length > 0 && keys.every((key) => selected.includes(key));

  return (
    <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
      {error && (
        <div className="border-b border-destructive/30 bg-destructive/10 px-4 py-3 text-sm" role="alert">
          <strong>Не удалось сохранить запись.</strong> Поле «Артикул» обязательно. Исправьте значение и сохраните снова.
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <Input className="max-w-xs" aria-label="Поиск записей" placeholder="Поиск по записям" value={query} onChange={(event) => onQuery(event.target.value)} />
        <Button variant="secondary" size="sm">Фильтр</Button>
        <Button variant="secondary" size="sm" onClick={() => onDensity(density === "compact" ? "normal" : "compact")}>
          {density === "compact" ? "Обычная плотность" : "Компактно"}
        </Button>
        <Button variant="secondary" size="sm">Столбцы</Button>
        {dict.historized && (
          <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
            Состояние на
            <Input className="w-36" aria-label="Состояние на дату" placeholder="ДД.ММ.ГГГГ" defaultValue="10.06.2024" />
          </label>
        )}
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 bg-primary px-3 py-2 text-sm text-primary-foreground">
          <span>Выбрано: {selected.length}</span>
          <Button size="sm" variant="secondary">Экспорт выбранных</Button>
          <Button size="sm" variant="secondary" disabled={!writable}>Удалить выбранные</Button>
          <Button size="sm" variant="ghost" className="text-primary-foreground" onClick={() => onSelected([])}>Снять выбор</Button>
        </div>
      )}
      {empty ? (
        <div className="px-4 py-12 text-center">
          <p className="font-medium">Записи не найдены</p>
          <p className="mt-1 text-sm text-muted-foreground">Измените поиск или сбросьте фильтр, чтобы снова увидеть справочник.</p>
          <Button className="mt-4" variant="secondary" onClick={onClear}>Сбросить поиск</Button>
        </div>
      ) : (
        <div className="overflow-visible">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-left">
              <tr>
                <th className="w-10 px-3 py-2">
                  <Checkbox
                    aria-label="Выбрать все записи на странице"
                    checked={allSelected}
                    onCheckedChange={(value) => onSelected(value ? keys : [])}
                  />
                </th>
                {dict.fields.map((field) => (
                  <th key={field.name} className="px-3 py-2 font-medium">{field.label}</th>
                ))}
                {dict.historized && <th className="px-3 py-2 font-medium">Действует с</th>}
                <th className="px-3 py-2 font-medium">Действия</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row._key} className="border-t border-border hover:bg-muted/60">
                  <td className={`px-3 ${densityPad}`}>
                    <Checkbox
                      aria-label={`Выбрать ${row._key}`}
                      checked={selected.includes(row._key)}
                      onCheckedChange={(value) =>
                        onSelected(value ? [...selected, row._key] : selected.filter((key) => key !== row._key))
                      }
                    />
                  </td>
                  {dict.fields.map((field) => (
                    <td key={field.name} className={`px-3 ${densityPad}`}>{row[field.name]}</td>
                  ))}
                  {dict.historized && <td className={`px-3 ${densityPad}`}>{row.valid_from}</td>}
                  <td className={`relative px-3 ${densityPad}`}>
                    <Button size="sm" variant="secondary" aria-label={`Действия для ${row._key}`} onClick={() => onMenu(menuFor === row._key ? null : row._key)}>
                      Действия
                    </Button>
                    {menuFor === row._key && (
                      <div className="absolute right-3 z-20 mt-1 w-44 rounded-lg bg-popover p-1 text-foreground shadow-lg ring-1 ring-foreground/10">
                        <button className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-muted disabled:opacity-50" disabled={!writable} onClick={onEdit}>Изменить</button>
                        {dict.historized && <button className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-muted" onClick={onVersions}>Версии</button>}
                        <button className="block w-full rounded-md px-2 py-1.5 text-left text-destructive hover:bg-muted disabled:opacity-50" disabled={!writable}>Удалить</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center justify-between border-t border-border px-3 py-2 text-sm text-muted-foreground">
        <span>{empty ? "0 записей" : `1–${rows.length} из ${rows.length}`}</span>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" disabled>Назад</Button>
          <Button size="sm" variant="secondary" disabled>Вперёд</Button>
        </div>
      </div>
    </div>
  );
}

function EditForm({ dict, writable, error }: { dict: Dictionary; writable: boolean; error: boolean }) {
  return (
    <form className="grid gap-3" onSubmit={(event) => event.preventDefault()}>
      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm" role="alert">
          Не удалось сохранить запись. Исправьте отмеченные поля.
        </div>
      )}
      {dict.fields.map((field) => (
        <label key={field.name} className="grid gap-1 text-sm">
          <span>{field.label}{field.required ? " *" : ""}</span>
          <Input
            disabled={!writable || field.primary}
            defaultValue={error && field.primary ? "" : dict.rows[0]?.[field.name] || ""}
            aria-invalid={error && field.primary}
          />
          {field.primary && <span className="text-xs text-muted-foreground">Первичный ключ после создания не меняется.</span>}
          {error && field.primary && (
            <span className="text-sm text-destructive">Укажите {field.label.toLowerCase()}.</span>
          )}
        </label>
      ))}
      {dict.historized && (
        <label className="grid gap-1 text-sm">
          <span>Дата действия (Europe/Moscow)</span>
          <Input disabled={!writable} placeholder="ДД.ММ.ГГГГ ЧЧ:ММ" defaultValue="10.06.2024 19:45" />
        </label>
      )}
    </form>
  );
}

function VersionTimeline() {
  return (
    <ol className="relative ml-3 border-l border-border">
      {versions.map((item) => (
        <li key={item.from} className="mb-4 ml-4">
          <span className={`absolute -left-1.5 mt-1.5 size-3 rounded-full ${item.current ? "bg-primary" : "bg-border"}`} />
          <div className="flex items-center gap-2">
            <strong>{item.title}</strong>
            {item.current && <Badge>текущая</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">Цена {item.price}</p>
          <p className="text-sm">{item.from} — {item.to}</p>
        </li>
      ))}
    </ol>
  );
}

function DiffView() {
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">Снимок 5192044 → 6401188</p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left">
            <th className="py-2">Поле</th>
            <th>Было</th>
            <th>Стало</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-border">
            <td className="py-2">Название</td>
            <td className="bg-destructive/10">Ставка 3</td>
            <td className="bg-primary/10">Ставка 4</td>
          </tr>
          <tr className="border-t border-border">
            <td className="py-2">Цена</td>
            <td className="bg-destructive/10">12.5</td>
            <td className="bg-primary/10">13</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function HistoryView({ onDiff, admin }: { onDiff: () => void; admin: boolean }) {
  return (
    <div className="rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <div className="mb-3 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onDiff}>Сравнить выбранные</Button>
      </div>
      <ol className="grid gap-2">
        {snapshots.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
            <div>
              <div className="font-medium">{item.what}</div>
              <div className="text-sm text-muted-foreground">{item.when} · {item.who} · снимок {item.id}</div>
            </div>
            <div className="flex gap-2">
              {item.current && <Badge>текущий</Badge>}
              <Button size="sm" variant="secondary">Открыть</Button>
              {admin && !item.current && <Button size="sm" variant="destructive">Откатить</Button>}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function CreateWizard({
  step,
  onStep,
  onCancel,
  onDone,
}: {
  step: number;
  onStep: (step: number) => void;
  onCancel: () => void;
  onDone: () => void;
}) {
  const titles = ["Назначение", "История", "Поля", "Проверка"];
  return (
    <div className="mx-auto max-w-3xl rounded-xl bg-card p-5 ring-1 ring-foreground/10">
      <h1 className="text-2xl font-semibold">Новый справочник</h1>
      <ol className="mt-4 flex flex-wrap gap-2 text-sm">
        {titles.map((title, index) => (
          <li key={title} className={`rounded-full px-3 py-1 ${step === index + 1 ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
            {index + 1}. {title}
          </li>
        ))}
      </ol>
      <div className="mt-5 grid gap-3">
        {step === 1 && (
          <>
            <label className="grid gap-1 text-sm">Имя таблицы<Input defaultValue="regions" /></label>
            <label className="grid gap-1 text-sm">Заголовок<Input defaultValue="Регионы" /></label>
            <label className="grid gap-1 text-sm">Описание<Input defaultValue="Справочник регионов" /></label>
          </>
        )}
        {step === 2 && (
          <>
            <p className="text-sm text-muted-foreground">SCD2 хранит интервалы действия. SCD1 перезаписывает запись на месте.</p>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="scd" defaultChecked /> SCD2 — история изменений</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="scd" /> SCD1 — без бизнес-истории</label>
          </>
        )}
        {step === 3 && (
          <table className="w-full text-sm">
            <thead><tr className="text-left"><th className="py-2">Поле</th><th>Тип</th><th>Ключ</th></tr></thead>
            <tbody>
              <tr className="border-t"><td className="py-2">code</td><td>строка</td><td>да</td></tr>
              <tr className="border-t"><td className="py-2">name</td><td>строка</td><td>нет</td></tr>
            </tbody>
          </table>
        )}
        {step === 4 && (
          <dl className="grid gap-2 text-sm">
            <div><dt className="text-muted-foreground">Таблица</dt><dd>regions · Регионы</dd></div>
            <div><dt className="text-muted-foreground">История</dt><dd>SCD2, колонки valid_from_dttm / valid_to_dttm</dd></div>
            <div><dt className="text-muted-foreground">Поля</dt><dd>code (ключ), name</dd></div>
          </dl>
        )}
      </div>
      <div className="mt-6 flex justify-between">
        <Button variant="secondary" onClick={onCancel}>Отмена</Button>
        <div className="flex gap-2">
          {step > 1 && <Button variant="secondary" onClick={() => onStep(step - 1)}>Назад</Button>}
          {step < 4 ? <Button onClick={() => onStep(step + 1)}>Далее</Button> : <Button onClick={onDone}>Создать справочник</Button>}
        </div>
      </div>
    </div>
  );
}

function ImportWizard({
  step,
  historized,
  onStep,
  onCancel,
  onDone,
}: {
  step: number;
  historized: boolean;
  onStep: (step: number) => void;
  onCancel: () => void;
  onDone: () => void;
}) {
  const titles = ["Файл", "Сопоставление", "Проверка", "Загрузка"];
  return (
    <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10">
      <h2 className="text-xl font-semibold">Импорт записей</h2>
      <ol className="mt-3 flex flex-wrap gap-2 text-sm">
        {titles.map((title, index) => (
          <li key={title} className={`rounded-full px-3 py-1 ${step === index + 1 ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
            {index + 1}. {title}
          </li>
        ))}
      </ol>
      <div className="mt-4 grid gap-3 text-sm">
        {step === 1 && (
          <label className="grid gap-2 rounded-lg border border-dashed border-border p-6">
            <span>Выберите CSV или Excel</span>
            <Input type="file" aria-label="Файл импорта CSV или Excel" />
            <span className="text-muted-foreground">Пример: products.csv, 2 строки</span>
          </label>
        )}
        {step === 2 && (
          <table className="w-full">
            <thead><tr className="text-left"><th className="py-2">Колонка файла</th><th>Поле справочника</th></tr></thead>
            <tbody>
              <tr className="border-t"><td className="py-2">sku</td><td>Артикул</td></tr>
              <tr className="border-t"><td className="py-2">title</td><td>Название</td></tr>
              <tr className="border-t"><td className="py-2">price</td><td>Цена</td></tr>
            </tbody>
          </table>
        )}
        {step === 3 && (
          <div>
            <p>Принято: 1, ошибок: 1</p>
            <p className="mt-2 text-destructive">Строка 2: цена должна быть числом.</p>
            {historized && <p className="mt-2">Дата действия: 10.06.2024 19:45 (Europe/Moscow)</p>}
          </div>
        )}
        {step === 4 && (
          <div>
            <p>Будет добавлена 1 строка. Режим: добавить к существующим.</p>
            <p className="mt-2 text-muted-foreground">Полная замена потребует отдельного подтверждения.</p>
          </div>
        )}
      </div>
      <div className="mt-6 flex justify-between">
        <Button variant="secondary" onClick={onCancel}>Отмена</Button>
        <div className="flex gap-2">
          {step > 1 && <Button variant="secondary" onClick={() => onStep(step - 1)}>Назад</Button>}
          {step < 4 ? <Button onClick={() => onStep(step + 1)}>Далее</Button> : <Button onClick={onDone}>Загрузить</Button>}
        </div>
      </div>
    </div>
  );
}
