import { getToken } from "../auth/session";
import type {
  Dictionary,
  DiffResult,
  FieldSchema,
  ImportPreview,
  ImportValidation,
  RecordPage,
  Snapshot,
} from "./types";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getToken();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({ detail: response.statusText }));
    throw new Error(payload.detail || payload.message || "Ошибка запроса");
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export const api = {
  listDictionaries: () => request<Dictionary[]>("/api/v1/dictionaries"),
  getDictionary: (name: string) => request<Dictionary>(`/api/v1/dictionaries/${name}`),
  createDictionary: (payload: {
    name: string;
    title: string;
    description: string;
    fields: FieldSchema[];
    comment: string;
  }) =>
    request<Dictionary>("/api/v1/dictionaries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  deleteDictionary: (name: string) => request<void>(`/api/v1/dictionaries/${name}`, { method: "DELETE" }),
  updateSchema: (name: string, payload: { fields: FieldSchema[]; title?: string; description?: string; comment: string }) =>
    request<Dictionary>(`/api/v1/dictionaries/${name}/schema`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  listRecords: (name: string, params: URLSearchParams) =>
    request<RecordPage>(`/api/v1/dictionaries/${name}/records?${params.toString()}`),
  insertRecord: (name: string, values: Record<string, unknown>, comment: string) =>
    request(`/api/v1/dictionaries/${name}/records`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values, comment }),
    }),
  updateRecord: (name: string, values: Record<string, unknown>, comment: string) =>
    request(`/api/v1/dictionaries/${name}/records`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values, comment }),
    }),
  deleteRecord: (name: string, values: Record<string, unknown>, comment: string) =>
    request<void>(`/api/v1/dictionaries/${name}/records`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values, comment }),
    }),
  previewImport: async (name: string, file: File) => {
    const token = await getToken();
    const body = new FormData();
    body.append("file", file);
    const response = await fetch(`/api/v1/dictionaries/${name}/import/preview`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body,
    });
    if (!response.ok) throw new Error("Не удалось разобрать файл");
    return (await response.json()) as ImportPreview;
  },
  validateImport: async (name: string, file: File, mapping: Record<string, string>, mode: string) => {
    const token = await getToken();
    const body = new FormData();
    body.append("file", file);
    body.append("mapping", JSON.stringify(mapping));
    body.append("mode", mode);
    const response = await fetch(`/api/v1/dictionaries/${name}/import/validate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body,
    });
    if (!response.ok) throw new Error("Ошибка проверки импорта");
    return (await response.json()) as ImportValidation;
  },
  commitImport: async (
    name: string,
    file: File,
    mapping: Record<string, string>,
    mode: string,
    comment: string,
  ) => {
    const token = await getToken();
    const body = new FormData();
    body.append("file", file);
    body.append("mapping", JSON.stringify(mapping));
    body.append("mode", mode);
    body.append("comment", comment);
    const response = await fetch(`/api/v1/dictionaries/${name}/import/commit`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({ message: "Импорт отклонён" }));
      throw new Error(payload.message || "Импорт отклонён");
    }
    return (await response.json()) as ImportValidation;
  },
  exportRecords: async (name: string, fmt: "csv" | "xlsx") => {
    const token = await getToken();
    const response = await fetch(`/api/v1/dictionaries/${name}/export?fmt=${fmt}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error("Не удалось выгрузить файл");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name}.${fmt}`;
    link.click();
    URL.revokeObjectURL(url);
  },
  listSnapshots: (name: string) => request<Snapshot[]>(`/api/v1/dictionaries/${name}/snapshots`),
  diff: (name: string, left: number, right: number) =>
    request<DiffResult>(`/api/v1/dictionaries/${name}/diff?left=${left}&right=${right}`),
  rollback: (name: string, snapshot_id: number, comment: string) =>
    request<Snapshot>(`/api/v1/dictionaries/${name}/rollback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshot_id, comment }),
    }),
};
