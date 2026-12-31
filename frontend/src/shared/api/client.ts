import { getToken } from "@/shared/auth/session";
import type {
  Dictionary,
  DiffResult,
  FieldSchema,
  ImportPreview,
  ImportValidation,
  RecordPage,
  Snapshot,
} from "@/shared/api/types";

const etags = new Map<string, string>();

export function importCommitErrors(
  payload: unknown,
): { row: number; message: string }[] | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as {
    details?: { errors?: unknown };
    errors?: { errors?: unknown };
  };
  if (Array.isArray(body.details?.errors)) {
    return body.details.errors as { row: number; message: string }[];
  }
  if (Array.isArray(body.errors?.errors)) {
    return body.errors.errors as { row: number; message: string }[];
  }
  return null;
}

async function readError(response: Response, fallback: string): Promise<Error> {
  if (response.status >= 500) {
    return new Error("Сервис временно недоступен. Повторите попытку.");
  }
  const payload = await response.json().catch(() => ({ detail: fallback }));
  return new Error(payload.detail || payload.message || fallback);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getToken();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    throw new Error("Сервис недоступен. Повторите попытку позже.");
  }
  const etag = response.headers.get("ETag");
  const dictionaryMatch = path.match(/^\/api\/v1\/dictionaries\/([^/?]+)/);
  if (etag && dictionaryMatch) {
    etags.set(decodeURIComponent(dictionaryMatch[1]), etag);
  }
  if (!response.ok) {
    if (response.status === 412 && dictionaryMatch) {
      const name = decodeURIComponent(dictionaryMatch[1]);
      await request<Dictionary>(
        `/api/v1/dictionaries/${encodeURIComponent(name)}`,
      ).catch(() => undefined);
    }
    throw await readError(response, "Ошибка запроса");
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

async function matchHeaders(name: string): Promise<Record<string, string>> {
  if (!etags.has(name)) {
    await request<Dictionary>(`/api/v1/dictionaries/${name}`);
  }
  const etag = etags.get(name);
  return etag ? { "If-Match": etag } : {};
}

async function mutate<T>(
  name: string,
  path: string,
  init: RequestInit,
): Promise<T> {
  const headers = {
    ...(init.headers as Record<string, string> | undefined),
    ...(await matchHeaders(name)),
  };
  const result = await request<T>(path, { ...init, headers });
  if (!(init.method === "DELETE" && path === `/api/v1/dictionaries/${name}`)) {
    await request<Dictionary>(`/api/v1/dictionaries/${name}`);
  }
  return result;
}

export const api = {
  listDictionaries: () => request<Dictionary[]>("/api/v1/dictionaries"),
  listSchemas: () => request<{ items: { name: string }[] }>("/api/v1/schemas"),
  getDictionary: (name: string) =>
    request<Dictionary>(`/api/v1/dictionaries/${name}`),
  createDictionary: (payload: {
    name: string;
    schema: string;
    title: string;
    description: string;
    fields: FieldSchema[];
    comment: string;
    historized?: boolean;
    validity_preset?: string;
    valid_from_column?: string;
    valid_to_column?: string;
  }) =>
    request<Dictionary>("/api/v1/dictionaries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  deleteDictionary: (name: string) =>
    mutate<void>(name, `/api/v1/dictionaries/${name}`, { method: "DELETE" }),
  updateSchema: (
    name: string,
    payload: {
      fields: FieldSchema[];
      title?: string;
      description?: string;
      comment: string;
    },
  ) =>
    mutate<Dictionary>(name, `/api/v1/dictionaries/${name}/schema`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  listRecords: (name: string, params: URLSearchParams) =>
    request<RecordPage>(
      `/api/v1/dictionaries/${name}/records?${params.toString()}`,
    ),
  insertRecord: (
    name: string,
    values: Record<string, unknown>,
    comment: string,
    effectiveAt?: string,
  ) =>
    mutate(name, `/api/v1/dictionaries/${name}/records`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        values,
        comment,
        effective_at: effectiveAt || null,
      }),
    }),
  updateRecord: (
    name: string,
    values: Record<string, unknown>,
    comment: string,
    effectiveAt?: string,
  ) =>
    mutate(name, `/api/v1/dictionaries/${name}/records`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        values,
        comment,
        effective_at: effectiveAt || null,
      }),
    }),
  deleteRecord: (
    name: string,
    values: Record<string, unknown>,
    comment: string,
    effectiveAt?: string,
  ) =>
    mutate<void>(name, `/api/v1/dictionaries/${name}/records`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        values,
        comment,
        effective_at: effectiveAt || null,
      }),
    }),
  recordHistory: ((
    name: string,
    key: Record<string, string>,
    granularity = "version",
  ) =>
    request(
      `/api/v1/dictionaries/${name}/records/history?${new URLSearchParams({ ...key, granularity }).toString()}`,
    )) as {
    (
      name: string,
      key: Record<string, string>,
      granularity: "day",
    ): Promise<{ day: string; record: Record<string, unknown> }[]>;
    (
      name: string,
      key: Record<string, string>,
      granularity?: "version",
    ): Promise<Record<string, unknown>[]>;
  },
  previewImport: async (name: string, file: File) => {
    const token = await getToken();
    const body = new FormData();
    body.append("file", file);
    const response = await fetch(
      `/api/v1/dictionaries/${name}/import/preview`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body,
      },
    );
    if (!response.ok)
      throw await readError(response, "Не удалось разобрать файл");
    return (await response.json()) as ImportPreview;
  },
  validateImport: async (
    name: string,
    file: File,
    mapping: Record<string, string>,
    mode: string,
  ) => {
    const token = await getToken();
    const body = new FormData();
    body.append("file", file);
    body.append("mapping", JSON.stringify(mapping));
    body.append("mode", mode);
    const response = await fetch(
      `/api/v1/dictionaries/${name}/import/validate`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body,
      },
    );
    if (!response.ok)
      throw await readError(response, "Ошибка проверки импорта");
    return (await response.json()) as ImportValidation;
  },
  commitImport: async (
    name: string,
    file: File,
    mapping: Record<string, string>,
    mode: string,
    comment: string,
    effectiveAt?: string,
  ) => {
    const token = await getToken();
    const body = new FormData();
    body.append("file", file);
    body.append("mapping", JSON.stringify(mapping));
    body.append("mode", mode);
    body.append("comment", comment);
    if (effectiveAt) body.append("effective_at", effectiveAt);
    const response = await fetch(`/api/v1/dictionaries/${name}/import/commit`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(await matchHeaders(name)),
      },
      body,
    });
    if (!response.ok) {
      if (response.status >= 500) {
        throw await readError(response, "Импорт отклонён");
      }
      const payload = await response
        .json()
        .catch(() => ({ detail: "Импорт отклонён" }));
      const rows = importCommitErrors(payload);
      const detail =
        payload &&
        typeof payload === "object" &&
        "detail" in payload &&
        typeof (payload as { detail?: unknown }).detail === "string"
          ? (payload as { detail: string }).detail
          : "Импорт отклонён";
      const error = new Error(detail) as Error & {
        importErrors?: { row: number; message: string }[];
      };
      if (rows) error.importErrors = rows;
      throw error;
    }
    await request<Dictionary>(`/api/v1/dictionaries/${name}`);
    return (await response.json()) as ImportValidation;
  },
  exportRecords: async (name: string, fmt: "csv" | "xlsx") => {
    const token = await getToken();
    let response: Response;
    try {
      response = await fetch(`/api/v1/dictionaries/${name}/export?fmt=${fmt}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      throw new Error("Сервис недоступен. Повторите попытку позже.");
    }
    if (!response.ok)
      throw await readError(response, "Не удалось выгрузить файл");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name}.${fmt}`;
    link.click();
    URL.revokeObjectURL(url);
  },
  listSnapshots: (name: string) =>
    request<Snapshot[]>(`/api/v1/dictionaries/${name}/snapshots`),
  diff: (name: string, left: string, right: string) =>
    request<DiffResult>(
      `/api/v1/dictionaries/${name}/diff?left=${left}&right=${right}`,
    ),
  rollback: (name: string, snapshot_id: string, comment: string) =>
    mutate<Snapshot>(name, `/api/v1/dictionaries/${name}/rollback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshot_id, comment }),
    }),
};
