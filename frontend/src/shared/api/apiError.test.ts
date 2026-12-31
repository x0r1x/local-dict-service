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

describe("ApiError шага 3", () => {
  it("держит status, code, detail и сырое errors без нормализации", () => {
    const raw = {
      loc: ["body", "qty"],
      msg: "некорректное значение",
      type: "int",
    };
    const error = new ApiError({
      status: 422,
      code: "invalid_type",
      detail: "Поле qty: некорректное значение для типа int",
      errors: raw,
    });

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(422);
    expect(error.code).toBe("invalid_type");
    expect(error.detail).toBe("Поле qty: некорректное значение для типа int");
    expect(error.errors).toBe(raw);
    expect(error.message).toBe(error.detail);
  });

  it("сохраняет errors: null и старый список loc/msg/type как unknown", () => {
    const legacy = [
      { loc: ["body", "code"], msg: "обязательно", type: "missing" },
    ];
    const empty = new ApiError({
      status: 422,
      code: null,
      detail: "Ошибка запроса",
      errors: null,
    });
    const oldShape = new ApiError({
      status: 422,
      code: null,
      detail: "Ошибка запроса",
      errors: legacy,
    });

    expect(empty.errors).toBeNull();
    expect(oldShape.errors).toBe(legacy);
    expect(oldShape.errors).not.toEqual([
      { field: "code", code: "missing", msg: "обязательно" },
    ]);
  });

  it("поднимает ApiError из problem+json и не нормализует errors в ApiFieldError[]", async () => {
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
    const apiError = error as ApiError;
    expect(apiError.status).toBe(422);
    expect(apiError.detail).toBe("Ошибка проверки");
    expect(apiError.errors).toEqual(payload.errors);
    expect(apiError.message).toBe("Ошибка проверки");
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
