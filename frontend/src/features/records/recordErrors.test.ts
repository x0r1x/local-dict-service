import { describe, expect, it } from "vitest";
import { ApiError } from "@/shared/api/apiError";
import type { FieldSchema } from "@/shared/api/types";
import { mapSaveError } from "@/features/records/recordErrors";

const STALE_MESSAGE =
  "Данные устарели: справочник уже изменён. Обновите страницу и повторите действие.";
const IF_MATCH_MESSAGE = "Требуется заголовок If-Match с ETag текущего снимка";
const DUPLICATE_KEY_MESSAGE = "Запись с таким первичным ключом уже существует";
const CONFLICT_MESSAGE = "Справочник items уже существует";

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

function mapContract(error: ApiError) {
  let mapped: { summary: string[]; fields: Record<string, string> } | undefined;
  expect(() => {
    mapped = (
      mapSaveError as unknown as (
        error: ApiError,
        schema: FieldSchema[],
      ) => { summary: string[]; fields: Record<string, string> }
    )(error, fields);
  }, "mapSaveError должен принимать ApiError и разбирать errors[].field").not.toThrow();
  expect(mapped).toBeDefined();
  return mapped!;
}

describe("mapSaveError по {field, code, msg}", () => {
  it("ставит ошибку типа на поле qty по errors[].field и code invalid_type", () => {
    const mapped = mapContract(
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
    );

    expect(mapped.fields.qty).toContain("целое число");
    expect(mapped.fields.qty).not.toContain("FieldType");
    expect(mapped.summary.join(" ")).toContain("целое число");
    expect(mapped.fields.code).toBeUndefined();
  });

  it("ставит ошибку уникальности на поле из code unique", () => {
    const mapped = mapContract(
      apiError({
        status: 422,
        code: "validation_error",
        detail: "проверка не разобрана регулярным выражением",
        errors: [
          {
            field: "qty",
            code: "unique",
            msg: "Значение поля qty должно быть уникальным",
          },
        ],
      }),
    );

    expect(mapped.fields.qty).toContain("уникальн");
    expect(mapped.summary.join(" ")).toContain("уникальн");
    expect(mapped.fields.code).toBeUndefined();
  });

  it("ставит дубль ключа на ключевые поля по code duplicate_key и текущему тексту", () => {
    const mapped = mapContract(
      apiError({
        status: 422,
        code: "validation_error",
        detail: DUPLICATE_KEY_MESSAGE,
        errors: [
          {
            field: null,
            code: "duplicate_key",
            msg: DUPLICATE_KEY_MESSAGE,
          },
        ],
      }),
    );

    expect(mapped.fields.code).toBe(DUPLICATE_KEY_MESSAGE);
    expect(mapped.summary).toContain(DUPLICATE_KEY_MESSAGE);
    expect(mapped.fields.qty).toBeUndefined();
  });

  it("показывает тот же текст дубля ключа по code duplicate_key при статусе 409", () => {
    const mapped = mapContract(
      apiError({
        status: 409,
        code: "duplicate_key",
        detail: DUPLICATE_KEY_MESSAGE,
        errors: [
          {
            field: null,
            code: "duplicate_key",
            msg: DUPLICATE_KEY_MESSAGE,
          },
        ],
      }),
    );

    expect(mapped.fields.code).toBe(DUPLICATE_KEY_MESSAGE);
    expect(mapped.summary).toContain(DUPLICATE_KEY_MESSAGE);
  });

  it("ставит «Не задан ключ» на поле ключа по code missing_key", () => {
    const mapped = mapContract(
      apiError({
        status: 422,
        code: "validation_error",
        detail: "проверка не разобрана регулярным выражением",
        errors: [
          {
            field: "code",
            code: "missing_key",
            msg: "Не задан ключ code",
          },
        ],
      }),
    );

    expect(mapped.fields.code).toContain("Не задан ключ");
    expect(mapped.summary.join(" ")).toContain("Не задан ключ");
    expect(mapped.fields.qty).toBeUndefined();
  });

  it("для 409 показывает текущее сообщение конфликта без поля из regex", () => {
    const mapped = mapContract(
      apiError({
        status: 409,
        code: "conflict",
        detail: "Поле qty: введите целое число",
        errors: null,
      }),
    );

    expect(mapped.summary).toEqual(["Поле qty: введите целое число"]);
    expect(mapped.fields).toEqual({});
  });

  it("для 409 без regex в detail оставляет текущее сообщение конфликта", () => {
    const mapped = mapContract(
      apiError({
        status: 409,
        code: "conflict",
        detail: CONFLICT_MESSAGE,
        errors: null,
      }),
    );

    expect(mapped.summary).toEqual([CONFLICT_MESSAGE]);
    expect(mapped.fields).toEqual({});
  });

  it("для 412 показывает текущий текст про устаревшие данные", () => {
    const mapped = mapContract(
      apiError({
        status: 412,
        code: "precondition_failed",
        detail: STALE_MESSAGE,
        errors: null,
      }),
    );

    expect(mapped.summary).toEqual([STALE_MESSAGE]);
    expect(mapped.fields).toEqual({});
  });

  it("для 412 не разбирает detail регулярным выражением поля", () => {
    const mapped = mapContract(
      apiError({
        status: 412,
        code: "precondition_failed",
        detail: "Поле qty: введите целое число",
        errors: null,
      }),
    );

    expect(mapped.summary).toEqual(["Поле qty: введите целое число"]);
    expect(mapped.fields).toEqual({});
  });

  it("для 428 показывает текущий текст про отсутствие If-Match", () => {
    const mapped = mapContract(
      apiError({
        status: 428,
        code: "precondition_required",
        detail: IF_MATCH_MESSAGE,
        errors: null,
      }),
    );

    expect(mapped.summary).toEqual([IF_MATCH_MESSAGE]);
    expect(mapped.fields).toEqual({});
  });

  it("для 428 не разбирает detail регулярным выражением поля", () => {
    const mapped = mapContract(
      apiError({
        status: 428,
        code: "precondition_required",
        detail: "Не задан ключ code",
        errors: null,
      }),
    );

    expect(mapped.summary).toEqual(["Не задан ключ code"]);
    expect(mapped.fields).toEqual({});
  });
});
