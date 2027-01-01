import { describe, expect, it } from "vitest";
import { queryKeys, type RecordsParams } from "@/shared/api/queryKeys";

function slice(overrides: Partial<RecordsParams> = {}): RecordsParams {
  return {
    page: 1,
    search: "",
    filter_field: "",
    filter_value: "",
    sort_by: "",
    sort_dir: "asc",
    snapshot_id: "",
    as_of_date: "",
    as_of_dttm: "",
    schema: "dicts",
    ...overrides,
  };
}

describe("queryKeys", () => {
  it("собирает ключи справочников, записей, снимков, истории и схем", () => {
    expect(queryKeys.dictionaries()).toEqual(["dictionaries"]);
    expect(queryKeys.dictionary("countries")).toEqual([
      "dictionary",
      "countries",
    ]);
    expect(queryKeys.records("countries", slice())).toEqual([
      "records",
      "countries",
      "dicts",
      slice(),
    ]);
    expect(queryKeys.snapshots("countries")).toEqual([
      "snapshots",
      "countries",
    ]);
    expect(queryKeys.recordHistory("countries", "RU")).toEqual([
      "record-history",
      "countries",
      "RU",
    ]);
    expect(queryKeys.schemas()).toEqual(["schemas"]);
  });

  it("даёт равный ключ для одного среза, собранного дважды", () => {
    const first = queryKeys.records(
      "countries",
      slice({ page: 2, search: "ru" }),
    );
    const second = queryKeys.records(
      "countries",
      slice({ search: "ru", page: 2 }),
    );
    expect(first).toEqual(second);
  });

  it("держит пустые фильтры пустыми строками и page числом", () => {
    const params = slice();
    expect(params.page).toBe(1);
    expect(typeof params.page).toBe("number");
    expect(params.search).toBe("");
    expect(params.filter_field).toBe("");
    expect(params.filter_value).toBe("");
    expect(params.snapshot_id).toBe("");
    expect(params.as_of_date).toBe("");
    expect(params.as_of_dttm).toBe("");
    const key = queryKeys.records("countries", params);
    expect(key[2]).toBe("dicts");
    expect(key[3]).toEqual(params);
    expect(key[3]).not.toBeInstanceOf(URLSearchParams);
    expect(typeof key[3]).toBe("object");
  });

  it("не кладёт URLSearchParams и исходную строку search в ключ записей", () => {
    const key = queryKeys.records("countries", slice({ search: "москва" }));
    expect(JSON.stringify(key)).not.toContain("URLSearchParams");
    expect(key.some((part: unknown) => part instanceof URLSearchParams)).toBe(
      false,
    );
    expect(typeof key[3]).not.toBe("string");
  });

  it("различает ключ записей по схеме при одном имени таблицы", () => {
    const dicts = queryKeys.records("items", slice({ schema: "dicts" }));
    const ops = queryKeys.records("items", slice({ schema: "ops" }));
    expect(dicts).not.toEqual(ops);
    expect(dicts[1]).toBe("items");
    expect(ops[1]).toBe("items");
    expect(dicts[2]).toBe("dicts");
    expect(ops[2]).toBe("ops");
  });
});
