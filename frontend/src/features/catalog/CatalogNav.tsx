import type { MouseEvent } from "react";
import { Link } from "react-router";
import type { Dictionary, Me } from "@/shared/api/types";
import { filterDictionaries } from "@/shared/lib/catalog";
import { can } from "@/shared/lib/permissions";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

function releasePointerFocus(event: MouseEvent<HTMLAnchorElement>) {
  if (event.detail === 0) return;
  event.currentTarget.blur();
  // Chromium keeps sequential Tab start at the last focused node after blur.
  document.body.tabIndex = -1;
  document.body.focus();
}

export function CatalogNav({
  items,
  selected,
  query,
  favorites,
  me,
  onQuery,
  onSelect,
  onFavorite,
  onCreate,
}: {
  items: Dictionary[];
  selected: string | null;
  query: string;
  favorites: string[];
  me: Me;
  onQuery: (value: string) => void;
  onSelect: (name: string) => void;
  onFavorite: (name: string) => void;
  onCreate: () => void;
}) {
  const visible = filterDictionaries(items, query);
  const favoriteItems = visible.filter((item) => favorites.includes(item.name));
  const canCreate = can(me.permissions, "dict.create");

  return (
    <aside
      id="catalog-nav"
      data-testid="catalog-nav"
      className="flex h-full min-h-0 w-full flex-col gap-3 overflow-y-auto border-r border-border bg-sidebar p-4 text-sidebar-foreground md:w-[288px]"
    >
      <div className="flex items-center justify-between gap-2">
        <strong>Каталог</strong>
        <Button
          data-testid="create-dictionary"
          disabled={!canCreate}
          aria-describedby={canCreate ? undefined : "create-denied"}
          onClick={onCreate}
        >
          Создать
        </Button>
      </div>
      {!canCreate && (
        <p
          id="create-denied"
          data-testid="create-denied"
          className="text-sm text-muted-foreground"
        >
          Создание справочника недоступно для этой роли.
        </p>
      )}
      <Input
        data-testid="catalog-search"
        aria-label="Поиск справочника"
        placeholder="Найти справочник"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
      />
      {visible.length === 0 ? (
        <p
          data-testid="catalog-empty"
          className="text-sm text-muted-foreground"
        >
          Справочники не найдены. Измените запрос.
        </p>
      ) : (
        <>
          {favoriteItems.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-xs font-medium text-muted-foreground">
                Избранное
              </p>
              {favoriteItems.map((item) => (
                <Link
                  key={`fav-${item.name}`}
                  to={`/dictionaries/${item.schema}/${item.name}/records`}
                  data-testid={`favorite-link-${item.name}`}
                  aria-current={selected === item.name ? "page" : undefined}
                  title={item.title || item.name}
                  className={`block rounded-xl px-3 py-2 text-inherit no-underline ${selected === item.name ? "bg-sidebar-accent" : "hover:bg-sidebar-accent"}`}
                  onClick={(event) => {
                    onSelect(item.name);
                    releasePointerFocus(event);
                  }}
                >
                  <div className="truncate">{item.title || item.name}</div>
                </Link>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-muted-foreground">
              Все справочники
            </p>
            {visible.map((item) => (
              <CatalogItem
                key={item.name}
                item={item}
                selected={selected === item.name}
                favorite={favorites.includes(item.name)}
                onSelect={onSelect}
                onFavorite={onFavorite}
              />
            ))}
          </div>
        </>
      )}
    </aside>
  );
}

function CatalogItem({
  item,
  selected,
  favorite,
  onSelect,
  onFavorite,
}: {
  item: Dictionary;
  selected: boolean;
  favorite: boolean;
  onSelect: (name: string) => void;
  onFavorite: (name: string) => void;
}) {
  return (
    <div
      className={`flex items-center rounded-xl ${selected ? "bg-sidebar-accent" : "hover:bg-sidebar-accent"}`}
    >
      <Link
        to={`/dictionaries/${item.schema}/${item.name}/records`}
        data-testid={`dict-link-${item.name}`}
        aria-current={selected ? "page" : undefined}
        className="min-w-0 flex-1 px-3 py-2 text-inherit no-underline"
        onClick={(event) => {
          onSelect(item.name);
          releasePointerFocus(event);
        }}
      >
        <div className="truncate" title={item.title || item.name}>
          {item.title || item.name}
        </div>
        <div
          className="truncate text-sm text-muted-foreground"
          title={`${item.qualified_name || item.name} · ${item.record_count ?? 0}`}
        >
          {item.qualified_name || item.name} · {item.record_count ?? 0}
        </div>
      </Link>
      <Button
        data-testid={`favorite-${item.name}`}
        variant="ghost"
        size="icon-sm"
        aria-label={
          favorite
            ? `Убрать ${item.title || item.name} из избранного`
            : `Добавить ${item.title || item.name} в избранное`
        }
        aria-pressed={favorite}
        onClick={() => onFavorite(item.name)}
      >
        {favorite ? "★" : "☆"}
      </Button>
    </div>
  );
}
