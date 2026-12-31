import { describe, expect, it } from "vitest";
import { emptyField } from "@/entities/dictionary/model/emptyField";

describe("emptyField", () => {
  it("возвращает пустое поле схемы с текущими значениями", () => {
    expect(emptyField()).toEqual({
      name: "",
      type: "string",
      required: false,
      primary_key: false,
      unique: false,
      description: "",
      system: false,
    });
  });
});
