import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/apiError";
import { api } from "@/shared/api/client";

vi.mock("@/shared/auth/session", () => ({
  getToken: vi.fn(async () => "unit-token"),
}));

const NETWORK_MESSAGE = "Сервис недоступен. Повторите попытку позже.";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ApiError шага 6", () => {
  it("держит status, code, detail и errors как список {field, code, msg}", () => {
    const errors = [
      {
        field: "qty",
        code: "invalid_type",
        msg: "Поле qty: некорректное значение для типа int",
      },
    ];
    const error = new ApiError({
      status: 422,
      code: "invalid_type",
      detail: "Поле qty: некорректное значение для типа int",
      errors,
    });

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(422);
    expect(error.code).toBe("invalid_type");
    expect(error.detail).toBe("Поле qty: некорректное значение для типа int");
    expect(error.errors).toBe(errors);
    expect(error.message).toBe(error.detail);
  });

  it("сохраняет errors: null", () => {
    const empty = new ApiError({
      status: 422,
      code: null,
      detail: "Ошибка запроса",
      errors: null,
    });

    expect(empty.errors).toBeNull();
  });

  it("поднимает ApiError из problem+json и нормализует errors в ApiFieldError[]", async () => {
    const payload = {
      detail: "Ошибка проверки",
      code: "invalid_type",
      errors: [
        {
          field: "qty",
          code: "invalid_type",
          msg: "Поле qty: введите целое число",
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(JSON.stringify(payload), {
          status: 422,
          headers: { "Content-Type": "application/problem+json" },
        });
      }),
    );

    const error = await api
      .listDictionaries()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(422);
    expect(apiError.detail).toBe("Ошибка проверки");
    expect(apiError.errors).toEqual(payload.errors);
    expect(apiError.message).toBe("Ошибка проверки");
  });

  it("отбрасывает старый список loc/msg/type при чтении problem+json", async () => {
    const payload = {
      detail: "Ошибка проверки",
      code: "invalid_type",
      errors: [{ loc: ["body", "qty"], msg: "abc", type: "int_parsing" }],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(JSON.stringify(payload), {
          status: 422,
          headers: { "Content-Type": "application/problem+json" },
        });
      }),
    );

    const error = await api
      .listDictionaries()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).errors).toBeNull();
  });

  it("оставляет сетевую ошибку клиента с текстом недоступности", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    await expect(api.listDictionaries()).rejects.toThrow(NETWORK_MESSAGE);
  });
});
