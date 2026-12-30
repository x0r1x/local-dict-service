import type { FieldSchema } from "../../shared/api/types";

const REQUIRED = /^Поле (\S+) обязательно$/;
const TYPED = /^Поле (\S+):/;
const UNIQUE = /^Значение поля (\S+) должно быть уникальным$/;
const KEY = /^Не задан ключ (\S+)$/;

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

export function mapSaveError(
  message: string,
  fields: FieldSchema[],
): { summary: string[]; fields: Record<string, string> } {
  const names = new Set(fields.map((field) => field.name));
  const fieldErrors: Record<string, string> = {};

  const required = REQUIRED.exec(message);
  if (required && names.has(required[1])) {
    fieldErrors[required[1]] = requiredFieldMessage(
      fields.find((field) => field.name === required[1])!,
    );
  }

  const typed = TYPED.exec(message);
  if (typed && names.has(typed[1])) {
    fieldErrors[typed[1]] = message.replace(
      typed[1],
      captionFor(fields, typed[1]),
    );
  }

  const unique = UNIQUE.exec(message);
  if (unique && names.has(unique[1])) {
    fieldErrors[unique[1]] = message.replace(
      unique[1],
      captionFor(fields, unique[1]),
    );
  }

  const key = KEY.exec(message);
  if (key && names.has(key[1])) {
    fieldErrors[key[1]] = message.replace(key[1], captionFor(fields, key[1]));
  }

  if (
    message.includes("первичным ключом") ||
    message.includes("Первичный ключ")
  ) {
    for (const field of fields.filter((item) => item.primary_key)) {
      fieldErrors[field.name] = message;
    }
  }

  if (
    message.includes("дата действия") ||
    message.includes("Дата действия") ||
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
