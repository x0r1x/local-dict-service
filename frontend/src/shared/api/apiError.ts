export type ApiFieldError = { field: string | null; code: string; msg: string };

export function asApiFieldErrors(value: unknown): ApiFieldError[] | null {
  if (!Array.isArray(value)) return null;
  const items: ApiFieldError[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const record = item as Record<string, unknown>;
    if (typeof record.code !== "string" || typeof record.msg !== "string") {
      return null;
    }
    const field =
      record.field === null || typeof record.field === "string"
        ? record.field
        : null;
    items.push({ field, code: record.code, msg: record.msg });
  }
  return items;
}

export class ApiError extends Error {
  status: number;
  code: string | null;
  detail: string;
  errors: ApiFieldError[] | null;

  constructor(init: {
    status: number;
    code: string | null;
    detail: string;
    errors: ApiFieldError[] | null;
  }) {
    super(init.detail);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.detail = init.detail;
    this.errors = init.errors;
  }
}
