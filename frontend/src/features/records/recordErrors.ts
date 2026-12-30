import type { FieldSchema } from "../../shared/api/types";

export type RecordFieldError = {
  field: string;
  message: string;
};

const REQUIRED = /^Поле (\S+) обязательно$/;
const TYPED = /^Поле (\S+):/;
const UNIQUE = /^Значение поля (\S+) должно быть уникальным$/;
const KEY = /^Не задан ключ (\S+)$/;

export function fieldCaption(field: FieldSchema) {
  return field.description || field.name;
}

export function requiredFieldMessage(field: FieldSchema) {
  return `Поле ${field.name} обязательно`;
}

export function mapSaveError(
  message: string,
  fields: FieldSchema[],
): { summary: string[]; fields: Record<string, string> } {
  const names = new Set(fields.map((field) => field.name));
  const fieldErrors: Record<string, string> = {};

  const required = REQUIRED.exec(message);
  if (required && names.has(required[1])) fieldErrors[required[1]] = message;

  const typed = TYPED.exec(message);
  if (typed && names.has(typed[1])) fieldErrors[typed[1]] = message;

  const unique = UNIQUE.exec(message);
  if (unique && names.has(unique[1])) fieldErrors[unique[1]] = message;

  const key = KEY.exec(message);
  if (key && names.has(key[1])) fieldErrors[key[1]] = message;

  if (
    message.includes("первичным ключом") ||
    message.includes("Первичный ключ")
  ) {
    for (const field of fields.filter((item) => item.primary_key)) {
      fieldErrors[field.name] = message;
    }
  }

  if (
    message.includes("дата") ||
    message.includes("Дата") ||
    message.includes("меткой")
  ) {
    fieldErrors["effective-at"] = message;
  }

  const summary = Object.values(fieldErrors);
  return {
    summary: summary.length ? [...new Set(summary)] : [message],
    fields: fieldErrors,
  };
}
