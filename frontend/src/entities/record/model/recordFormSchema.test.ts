import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { FieldSchema } from "@/shared/api/types";
import { businessMomentToUtc } from "@/shared/lib/datetime";
import {
  recordFormResolver,
  recordFormSchema,
} from "@/entities/record/model/recordFormSchema";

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
    name: "released",
    type: "date",
    required: true,
    primary_key: false,
    unique: false,
    description: "Дата выпуска",
    system: false,
  },
];

const typeField: FieldSchema = {
  name: "type",
  type: "string",
  required: true,
  primary_key: false,
  unique: false,
  description: "Тип",
  system: false,
};

describe("recordFormSchema", () => {
  it("отклоняет пустое обязательное поле", () => {
    const parsed = recordFormSchema(fields).safeParse({
      values: { code: "", released: "2024-06-10" },
      effectiveAt: "",
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(
      parsed.error.issues.some(
        (issue) => issue.path.join(".") === "values.code",
      ),
    ).toBe(true);
    expect(
      parsed.error.issues.some((issue) =>
        issue.message.includes("обязательно"),
      ),
    ).toBe(true);
  });

  it("принимает ISO 2024-06-10 в values.released", () => {
    const parsed = recordFormSchema(fields).safeParse({
      values: { code: "A1", released: "2024-06-10" },
      effectiveAt: "",
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.values.released).toBe("2024-06-10");
  });

  it("не вызывает isBusinessDate к значению формы", () => {
    const source = readFileSync(
      path.join(import.meta.dirname, "recordFormSchema.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/isBusinessDate/);
    const parsed = recordFormSchema(fields).safeParse({
      values: { code: "A1", released: "2024-06-10" },
      effectiveAt: "",
    });
    expect(parsed.success).toBe(true);
  });

  it('считает businessMomentToUtc("not-a-date", "Europe/Moscow") ложным и отклоняет такой момент', () => {
    expect(businessMomentToUtc("not-a-date", "Europe/Moscow")).toBeNull();
    const parsed = recordFormSchema(fields).safeParse({
      values: { code: "A1", released: "2024-06-10" },
      effectiveAt: "not-a-date",
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(
      parsed.error.issues.some((issue) =>
        issue.message.includes("Некорректная дата действия"),
      ),
    ).toBe(true);
  });

  it("принимает пустой effectiveAt и момент 10.06.2024 08:00", () => {
    const empty = recordFormSchema(fields).safeParse({
      values: { code: "A1", released: "2024-06-10" },
      effectiveAt: "",
    });
    expect(empty.success).toBe(true);
    expect(
      businessMomentToUtc("10.06.2024 08:00", "Europe/Moscow"),
    ).toBeTruthy();
    const moment = recordFormSchema(fields).safeParse({
      values: { code: "A1", released: "2024-06-10" },
      effectiveAt: "10.06.2024 08:00",
    });
    expect(moment.success).toBe(true);
  });

  it("хранит поле справочника type в values.type", () => {
    const parsed = recordFormSchema([...fields, typeField]).safeParse({
      values: { code: "A1", released: "2024-06-10", type: "" },
      effectiveAt: "",
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(
      parsed.error.issues.some(
        (issue) => issue.path.join(".") === "values.type",
      ),
    ).toBe(true);
    const filled = recordFormSchema([...fields, typeField]).safeParse({
      values: { code: "A1", released: "2024-06-10", type: "книга" },
      effectiveAt: "",
    });
    expect(filled.success).toBe(true);
    if (!filled.success) return;
    expect(filled.data.values.type).toBe("книга");
  });
});

describe("recordFormResolver", () => {
  it("ставит invalidDateMessage по флагу битой даты и не подменяет текстом обязательно", async () => {
    const resolver = recordFormResolver(fields, { released: true });
    const result = await resolver(
      { values: { code: "A1", released: "" }, effectiveAt: "" },
      undefined,
      { fields: {}, shouldUseNativeValidation: false },
    );
    expect(result.errors.values?.released?.message).toContain("ДД.ММ.ГГГГ");
    expect(result.errors.values?.released?.message).not.toContain(
      "обязательно",
    );
  });
});
