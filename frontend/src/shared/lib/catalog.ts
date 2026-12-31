import type { Dictionary } from "@/shared/api/types";

function favoritesKey(username: string) {
  return `dict-favorites:${username}`;
}

export function filterDictionaries(items: Dictionary[], query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  return items.filter((item) =>
    `${item.title || ""} ${item.name}`.toLowerCase().includes(needle),
  );
}

export function readFavorites(username: string): string[] {
  try {
    const raw = localStorage.getItem(favoritesKey(username));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function writeFavorites(username: string, names: string[]) {
  localStorage.setItem(favoritesKey(username), JSON.stringify(names));
}

export function toggleFavorite(names: string[], name: string) {
  return names.includes(name)
    ? names.filter((item) => item !== name)
    : [...names, name];
}
