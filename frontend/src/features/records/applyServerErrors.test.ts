import { describe, expect, it, vi } from "vitest";
import type { UseFormSetError } from "react-hook-form";
import { ApiError } from "@/shared/api/apiError";
import type { FieldSchema } from "@/shared/api/types";
import type { RecordFormValues } from "@/entities/record/model/recordFormSchema";
import { applyServerErrors } from "@/features/records/applyServerErrors";

const STALE_MESSAGE =
  "Данные устарели: справочник уже изменён. Обновите страницу и повторите действие.";

const fields: FieldSchema[] = [
  {
    name: "code",
    type: "string",
    required: true,
    primary_key: true,
    unique: true,
    description: "Код",
    system: false,
  },
  {
    name: "qty",
    type: "int",
    required: true,
    primary_key: false,
    unique: true,
    description: "Количество",
    system: false,
  },
];

function apiError(init: {
  status: number;
  code: string | null;
  detail: string;
  errors: { field: string | null; code: string; msg: string }[] | null;
}) {
  return new ApiError(init);
}

describe("applyServerErrors", () => {
  it("ставит ошибку типа на values.qty", () => {
    const setError = vi.fn() as unknown as UseFormSetError<RecordFormValues>;
    applyServerErrors(
      apiError({
        status: 422,
        code: "validation_error",
        detail: "проверка не разобрана регулярным выражением",
        errors: [
          {
            field: "qty",
            code: "invalid_type",
            msg: "Поле qty: введите целое число",
          },
        ],
      }),
      fields,
      setError,
    );
    expect(setError).toHaveBeenCalledWith(
      "values.qty",
      expect.objectContaining({
        type: "server",
        message: expect.stringContaining("целое число"),
      }),
    );
  });

  it("кладёт ошибку с field: null в root.serverError", () => {
    const setError = vi.fn() as unknown as UseFormSetError<RecordFormValues>;
    applyServerErrors(
      apiError({
        status: 422,
        code: "validation_error",
        detail: "Не удалось сохранить запись",
        errors: [
          {
            field: null,
            code: "validation_error",
            msg: "Не удалось сохранить запись",
          },
        ],
      }),
      fields,
      setError,
    );
    expect(setError).toHaveBeenCalledWith(
      "root.serverError",
      expect.objectContaining({
        type: "server",
        message: "Не удалось сохранить запись",
      }),
    );
    expect(setError).not.toHaveBeenCalledWith("values.qty", expect.anything());
  });

  it("для 412 ставит сводку в root.serverError без поля", () => {
    const setError = vi.fn() as unknown as UseFormSetError<RecordFormValues>;
    applyServerErrors(
      apiError({
        status: 412,
        code: "precondition_failed",
        detail: STALE_MESSAGE,
        errors: null,
      }),
      fields,
      setError,
    );
    expect(setError).toHaveBeenCalledWith(
      "root.serverError",
      expect.objectContaining({
        type: "server",
        message: STALE_MESSAGE,
      }),
    );
    expect(setError).not.toHaveBeenCalledWith(
      expect.stringMatching(/^values\./),
      expect.anything(),
    );
  });
});
