import { api } from "@/shared/api/client";
import type { Dictionary } from "@/shared/api/types";

export type DictionarySnapshot = Dictionary & { etag: string | null };

export async function fetchDictionaries(): Promise<Dictionary[]> {
  return api.listDictionaries();
}

export async function fetchDictionary(
  name: string,
): Promise<DictionarySnapshot> {
  return api.getDictionarySnapshot(name);
}

export async function fetchSchemas(): Promise<{ items: { name: string }[] }> {
  return api.listSchemas();
}
