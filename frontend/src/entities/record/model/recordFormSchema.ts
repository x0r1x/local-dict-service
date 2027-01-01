import { zodResolver } from "@hookform/resolvers/zod";
import type { Resolver } from "react-hook-form";
import { z } from "zod";
import type { FieldSchema } from "@/shared/api/types";
import { getBusinessTimezone } from "@/shared/auth/session";
import { businessMomentToUtc } from "@/shared/lib/datetime";

export type RecordFormValues = {
  values: Record<string, string>;
  effectiveAt: string;
};

function fieldCaption(field: FieldSchema) {
  return field.description || field.name;
}

function requiredFieldMessage(field: FieldSchema) {
  return `Поле «${fieldCaption(field)}» обязательно.`;
}

function invalidDateMessage(field: FieldSchema) {
  return `Поле «${fieldCaption(field)}»: укажите дату в формате ДД.ММ.ГГГГ.`;
}

export function recordFormSchema(fields: FieldSchema[]) {
  return z
    .object({
      values: z.record(z.string(), z.string()),
      effectiveAt: z.string(),
    })
    .superRefine((data, ctx) => {
      for (const field of fields) {
        if (
          (field.required || field.primary_key) &&
          !(data.values[field.name] || "").trim()
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["values", field.name],
            message: requiredFieldMessage(field),
          });
        }
      }
      if (
        data.effectiveAt &&
        !businessMomentToUtc(data.effectiveAt, getBusinessTimezone())
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["effectiveAt"],
          message: "Некорректная дата действия",
        });
      }
    });
}

export function recordFormResolver(
  fields: FieldSchema[],
  invalidDates: Record<string, boolean> | (() => Record<string, boolean>),
): Resolver<RecordFormValues> {
  const zod = zodResolver(recordFormSchema(fields));
  return async (values, context, options) => {
    const result = await zod(values, context, options as never);
    const flags =
      typeof invalidDates === "function" ? invalidDates() : invalidDates;
    const dateErrors: Record<string, { type: string; message: string }> = {};
    for (const field of fields) {
      if (flags[field.name]) {
        dateErrors[field.name] = {
          type: "invalidDate",
          message: invalidDateMessage(field),
        };
      }
    }
    if (Object.keys(dateErrors).length === 0) {
      return result as Awaited<ReturnType<Resolver<RecordFormValues>>>;
    }
    const existingValues =
      result.errors &&
      typeof result.errors === "object" &&
      "values" in result.errors &&
      result.errors.values &&
      typeof result.errors.values === "object"
        ? (result.errors.values as Record<string, unknown>)
        : {};
    return {
      values: {},
      errors: {
        ...result.errors,
        values: {
          ...existingValues,
          ...dateErrors,
        },
      },
    } as Awaited<ReturnType<Resolver<RecordFormValues>>>;
  };
}
