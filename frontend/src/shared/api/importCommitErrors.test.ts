import { describe, expect, it } from "vitest";
import { importCommitErrors } from "@/shared/api/client";

const rows = [{ row: 1, message: "плохо" }];

describe("хелпер commit импорта", () => {
  it("читает строки из details.errors после контракта шага 5", () => {
    expect(
      importCommitErrors({
        detail: "Импорт содержит ошибки",
        details: { errors: rows },
        errors: [
          {
            field: null,
            code: "import_row",
            msg: "плохо",
          },
        ],
      }),
    ).toEqual(rows);
  });

  it("не возвращает строки, если в теле есть только errors.errors", () => {
    expect(
      importCommitErrors({
        detail: "Импорт содержит ошибки",
        errors: { errors: rows },
      }),
    ).toBeNull();
  });
});
