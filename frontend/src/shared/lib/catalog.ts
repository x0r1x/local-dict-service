import type { Dictionary } from "../api/types";

const FAVORITES_KEY = "dict-favorites";

export function filterDictionaries(items: Dictionary[], query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  return items.filter((item) =>
    `${item.title || ""} ${item.name}`.toLowerCase().includes(needle),
  );
}

export function readFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function writeFavorites(names: string[]) {
  localStorage.setItem(FAVORITES_KEY, JSON.stringify(names));
}

export function toggleFavorite(names: string[], name: string) {
  return names.includes(name)
    ? names.filter((item) => item !== name)
    : [...names, name];
}
