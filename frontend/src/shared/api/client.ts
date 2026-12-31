import { ApiError } from "@/shared/api/apiError";
import { currentEtag, rememberEtag } from "@/shared/api/etag";
import { http } from "@/shared/api/http";
import type {
  Dictionary,
  DiffResult,
  FieldSchema,
  ImportPreview,
  ImportValidation,
  RecordPage,
  Snapshot,
} from "@/shared/api/types";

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

function asRecord(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object") return null;
  return payload as Record<string, unknown>;
}

async function readError(
  response: Response,
  fallback: string,
): Promise<ApiError> {
  if (response.status >= 500) {
    return new ApiError({
      status: response.status,
      code: null,
      detail: "Сервис временно недоступен. Повторите попытку.",
      errors: null,
    });
  }
  const payload = asRecord(
    await response.json().catch(() => ({ detail: fallback })),
  );
  const detail =
    (typeof payload?.detail === "string" && payload.detail) ||
    (typeof payload?.message === "string" && payload.message) ||
    fallback;
  return new ApiError({
    status: response.status,
    code: typeof payload?.code === "string" ? payload.code : null,
    detail,
    errors: payload && "errors" in payload ? payload.errors : null,
  });
}

function rememberDictionaryEtag(path: string, response: Response) {
  const etag = response.headers.get("ETag");
  const dictionaryMatch = path.match(/^\/api\/v1\/dictionaries\/([^/?]+)/);
  if (etag && dictionaryMatch) {
    rememberEtag(decodeURIComponent(dictionaryMatch[1]), etag);
  }
  return dictionaryMatch;
}

async function refreshDictionaryOnConflict(
  status: number,
  dictionaryMatch: RegExpMatchArray | null,
) {
  if (status === 412 && dictionaryMatch) {
    const name = decodeURIComponent(dictionaryMatch[1]);
    await request<Dictionary>(
      `/api/v1/dictionaries/${encodeURIComponent(name)}`,
    ).catch(() => undefined);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await http(path, init);
  const dictionaryMatch = rememberDictionaryEtag(path, response);
  if (!response.ok) {
    await refreshDictionaryOnConflict(response.status, dictionaryMatch);
    throw await readError(response, "Ошибка запроса");
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

async function matchHeaders(name: string): Promise<Record<string, string>> {
  if (!currentEtag(name)) {
    await request<Dictionary>(`/api/v1/dictionaries/${name}`);
  }
  const etag = currentEtag(name);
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
    const body = new FormData();
    body.append("file", file);
    const path = `/api/v1/dictionaries/${name}/import/preview`;
    const response = await http(path, {
      method: "POST",
      body,
    });
    rememberDictionaryEtag(path, response);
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
    const body = new FormData();
    body.append("file", file);
    body.append("mapping", JSON.stringify(mapping));
    body.append("mode", mode);
    const path = `/api/v1/dictionaries/${name}/import/validate`;
    const response = await http(path, {
      method: "POST",
      body,
    });
    rememberDictionaryEtag(path, response);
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
    const body = new FormData();
    body.append("file", file);
    body.append("mapping", JSON.stringify(mapping));
    body.append("mode", mode);
    body.append("comment", comment);
    if (effectiveAt) body.append("effective_at", effectiveAt);
    const path = `/api/v1/dictionaries/${name}/import/commit`;
    const response = await http(path, {
      method: "POST",
      headers: {
        ...(await matchHeaders(name)),
      },
      body,
    });
    const dictionaryMatch = rememberDictionaryEtag(path, response);
    if (!response.ok) {
      await refreshDictionaryOnConflict(response.status, dictionaryMatch);
      if (response.status >= 500) {
        throw await readError(response, "Импорт отклонён");
      }
      const payload = await response
        .json()
        .catch(() => ({ detail: "Импорт отклонён" }));
      const rows = importCommitErrors(payload);
      const record = asRecord(payload);
      const detail =
        record && typeof record.detail === "string"
          ? record.detail
          : "Импорт отклонён";
      const error = new ApiError({
        status: response.status,
        code: typeof record?.code === "string" ? record.code : null,
        detail,
        errors: record && "errors" in record ? record.errors : null,
      }) as ApiError & {
        importErrors?: { row: number; message: string }[];
      };
      if (rows) error.importErrors = rows;
      throw error;
    }
    await request<Dictionary>(`/api/v1/dictionaries/${name}`);
    return (await response.json()) as ImportValidation;
  },
  exportRecords: async (name: string, fmt: "csv" | "xlsx") => {
    const path = `/api/v1/dictionaries/${name}/export?fmt=${fmt}`;
    let response: Response;
    try {
      response = await http(path);
    } catch {
      throw new Error("Сервис недоступен. Повторите попытку позже.");
    }
    rememberDictionaryEtag(path, response);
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
