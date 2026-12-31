import type { ApiError } from "@/shared/api/apiError";
import type { FieldSchema } from "@/shared/api/types";

const EFFECTIVE_AT_CODES = new Set([
  "invalid_effective_at",
  "missing_effective_at",
  "timezone_required",
]);

export function fieldCaption(field: FieldSchema) {
  return field.description || field.name;
}

export function requiredFieldMessage(field: FieldSchema) {
  return `Поле «${fieldCaption(field)}» обязательно.`;
}

export function invalidDateMessage(field: FieldSchema) {
  return `Поле «${fieldCaption(field)}»: укажите дату в формате ДД.ММ.ГГГГ.`;
}

function captionFor(fields: FieldSchema[], name: string) {
  const field = fields.find((item) => item.name === name);
  return field ? fieldCaption(field) : name;
}

function isDuplicateKey(error: ApiError) {
  if (error.code === "duplicate_key") return true;
  return Boolean(error.errors?.some((item) => item.code === "duplicate_key"));
}

function fieldMessage(
  fields: FieldSchema[],
  name: string,
  code: string,
  msg: string,
) {
  const field = fields.find((item) => item.name === name);
  if (code === "required" && field) return requiredFieldMessage(field);
  return msg.replace(name, captionFor(fields, name));
}

export function mapSaveError(
  error: ApiError,
  fields: FieldSchema[],
): { summary: string[]; fields: Record<string, string> } {
  const names = new Set(fields.map((field) => field.name));
  const fieldErrors: Record<string, string> = {};

  if (error.status === 412 || error.status === 428) {
    return { summary: [error.detail], fields: fieldErrors };
  }

  if (error.status === 409 && !isDuplicateKey(error)) {
    return { summary: [error.detail], fields: fieldErrors };
  }

  if (isDuplicateKey(error)) {
    const message =
      error.errors?.find((item) => item.code === "duplicate_key")?.msg ||
      error.detail;
    for (const field of fields.filter((item) => item.primary_key)) {
      fieldErrors[field.name] = message;
    }
  }

  for (const item of error.errors ?? []) {
    if (item.code === "duplicate_key") continue;
    if (item.field && names.has(item.field)) {
      fieldErrors[item.field] = fieldMessage(
        fields,
        item.field,
        item.code,
        item.msg,
      );
      continue;
    }
    if (EFFECTIVE_AT_CODES.has(item.code)) {
      fieldErrors["effective-at"] = item.msg;
    }
  }

  const summary = Object.values(fieldErrors);
  return {
    summary: summary.length ? [...new Set(summary)] : [error.detail],
    fields: fieldErrors,
  };
}
