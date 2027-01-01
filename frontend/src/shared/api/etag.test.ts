import { describe, expect, it } from "vitest";
import { ifMatchFor } from "@/shared/api/etag";

const DICTIONARY_ETAG = '"dict-7"';
const RECORD_ETAG = '"rec-3"';

type IfMatchOp =
  | "insertRecord"
  | "updateRecord"
  | "deleteRecord"
  | "bulkDelete"
  | "updateSchema"
  | "commitImport"
  | "rollback"
  | "deleteDictionary";

function matchValue(result: unknown): string {
  if (typeof result === "string") return result;
  if (result && typeof result === "object" && "If-Match" in result) {
    return String((result as { "If-Match": unknown })["If-Match"]);
  }
  throw new Error(`ifMatchFor вернул неожиданное значение: ${String(result)}`);
}

describe("ifMatchFor", () => {
  it("на контексте текущего main отдаёт ETag справочника для операций записи", () => {
    const ctx = { etag: DICTIONARY_ETAG };
    for (const op of [
      "insertRecord",
      "updateRecord",
      "deleteRecord",
      "bulkDelete",
    ] as const) {
      expect(matchValue(ifMatchFor(op, ctx)), op).toBe(DICTIONARY_ETAG);
    }
  });

  it("для создания записи пока отдаёт ETag справочника", () => {
    expect(
      matchValue(
        ifMatchFor("insertRecord", {
          etag: DICTIONARY_ETAG,
          recordEtag: RECORD_ETAG,
        }),
      ),
    ).toBe(DICTIONARY_ETAG);
  });

  it("в целевой ветке отдаёт ETag записи для PUT, DELETE и bulk-delete", () => {
    const ctx = { etag: DICTIONARY_ETAG, recordEtag: RECORD_ETAG };
    for (const op of ["updateRecord", "deleteRecord", "bulkDelete"] as const) {
      expect(matchValue(ifMatchFor(op, ctx)), op).toBe(RECORD_ETAG);
    }
  });

  it("в целевой ветке отдаёт ETag снимка для схемы, импорта, отката и удаления справочника", () => {
    const ctx = { etag: DICTIONARY_ETAG, recordEtag: RECORD_ETAG };
    for (const op of [
      "updateSchema",
      "commitImport",
      "rollback",
      "deleteDictionary",
    ] as const) {
      expect(matchValue(ifMatchFor(op as IfMatchOp, ctx)), op).toBe(
        DICTIONARY_ETAG,
      );
    }
  });
});
