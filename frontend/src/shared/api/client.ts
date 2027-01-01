import { ApiError, asApiFieldErrors } from "@/shared/api/apiError";
import {
  ifMatchFor,
  MISSING_RECORD_ETAG,
  RECORD_WRITE_OPS,
  type IfMatchContext,
  type IfMatchOp,
} from "@/shared/api/etag";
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

export type { IfMatchContext, IfMatchOp };

export function importCommitErrors(
  payload: unknown,
): { row: number; message: string }[] | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as {
    details?: { errors?: unknown };
  };
  if (Array.isArray(body.details?.errors)) {
    return body.details.errors as { row: number; message: string }[];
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
    errors: asApiFieldErrors(
      payload && "errors" in payload ? payload.errors : null,
    ),
  });
}

function dictionaryNameFromPath(path: string): string | null {
  const dictionaryMatch = path.match(/^\/api\/v1\/dictionaries\/([^/?]+)/);
  return dictionaryMatch ? decodeURIComponent(dictionaryMatch[1]) : null;
}

async function refreshDictionaryOnConflict(status: number, path: string) {
  const name = dictionaryNameFromPath(path);
  if (status === 412 && name) {
    await request<Dictionary>(
      `/api/v1/dictionaries/${encodeURIComponent(name)}`,
    ).catch(() => undefined);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await http(path, init);
  if (!response.ok) {
    await refreshDictionaryOnConflict(response.status, path);
    throw await readError(response, "Ошибка запроса");
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

async function mutate<T>(
  path: string,
  init: RequestInit,
  op: IfMatchOp,
  ctx: IfMatchContext,
): Promise<T> {
  if (RECORD_WRITE_OPS.has(op) && !ctx.recordEtag) {
    throw new Error(MISSING_RECORD_ETAG);
  }
  const headers = {
    ...(init.headers as Record<string, string> | undefined),
    ...ifMatchFor(op, ctx),
  };
  return request<T>(path, { ...init, headers });
}

export const api = {
  listDictionaries: () => request<Dictionary[]>("/api/v1/dictionaries"),
  listSchemas: () => request<{ items: { name: string }[] }>("/api/v1/schemas"),
  getDictionary: (name: string) =>
    request<Dictionary>(`/api/v1/dictionaries/${name}`),
  getDictionarySnapshot: async (name: string) => {
    const path = `/api/v1/dictionaries/${name}`;
    const response = await http(path);
    if (!response.ok) {
      await refreshDictionaryOnConflict(response.status, path);
      throw await readError(response, "Ошибка запроса");
    }
    const dictionary = (await response.json()) as Dictionary;
    return {
      ...dictionary,
      etag: response.headers.get("ETag"),
    };
  },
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
  deleteDictionary: (name: string, ctx: IfMatchContext = {}) =>
    mutate<void>(
      `/api/v1/dictionaries/${name}`,
      { method: "DELETE" },
      "deleteDictionary",
      ctx,
    ),
  updateSchema: async (
    name: string,
    payload: {
      fields: FieldSchema[];
      title?: string;
      description?: string;
      comment: string;
    },
    ctx: IfMatchContext = {},
  ) => {
    const path = `/api/v1/dictionaries/${name}/schema`;
    const response = await http(path, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...ifMatchFor("updateSchema", ctx),
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      await refreshDictionaryOnConflict(response.status, path);
      throw await readError(response, "Ошибка запроса");
    }
    const dictionary = (await response.json()) as Dictionary;
    return {
      ...dictionary,
      etag: response.headers.get("ETag"),
    };
  },
  listRecords: (name: string, params: URLSearchParams, signal?: AbortSignal) =>
    request<RecordPage>(
      `/api/v1/dictionaries/${name}/records?${params.toString()}`,
      { signal },
    ),
  insertRecord: (
    name: string,
    values: Record<string, unknown>,
    comment: string,
    effectiveAt?: string,
    ctx: IfMatchContext = {},
  ) =>
    mutate(
      `/api/v1/dictionaries/${name}/records`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          values,
          comment,
          effective_at: effectiveAt || null,
        }),
      },
      "insertRecord",
      ctx,
    ),
  updateRecord: (
    name: string,
    values: Record<string, unknown>,
    comment: string,
    effectiveAt?: string,
    ctx: IfMatchContext = {},
  ) =>
    mutate(
      `/api/v1/dictionaries/${name}/records`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          values,
          comment,
          effective_at: effectiveAt || null,
        }),
      },
      "updateRecord",
      ctx,
    ),
  deleteRecord: (
    name: string,
    values: Record<string, unknown>,
    comment: string,
    effectiveAt?: string,
    ctx: IfMatchContext = {},
    op: IfMatchOp = "deleteRecord",
  ) =>
    mutate<void>(
      `/api/v1/dictionaries/${name}/records`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          values,
          comment,
          effective_at: effectiveAt || null,
        }),
      },
      op,
      ctx,
    ),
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
    ctx: IfMatchContext = {},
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
        ...ifMatchFor("commitImport", ctx),
      },
      body,
    });
    if (!response.ok) {
      await refreshDictionaryOnConflict(response.status, path);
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
        errors: asApiFieldErrors(
          record && "errors" in record ? record.errors : null,
        ),
      }) as ApiError & {
        importErrors?: { row: number; message: string }[];
      };
      if (rows) error.importErrors = rows;
      throw error;
    }
    return (await response.json()) as ImportValidation;
  },
  exportRecords: async (name: string, fmt: "csv" | "xlsx") => {
    const path = `/api/v1/dictionaries/${name}/export?fmt=${fmt}`;
    const response = await http(path);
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
  rollback: (
    name: string,
    snapshot_id: string,
    comment: string,
    ctx: IfMatchContext = {},
  ) =>
    mutate<Snapshot>(
      `/api/v1/dictionaries/${name}/rollback`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ snapshot_id, comment }),
      },
      "rollback",
      ctx,
    ),
};
