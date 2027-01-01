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

function matchHeader(result: unknown): string | null {
  if (!result || typeof result !== "object") {
    throw new Error(
      `ifMatchFor вернул неожиданное значение: ${String(result)}`,
    );
  }
  if (!("If-Match" in result)) return null;
  return String((result as { "If-Match": unknown })["If-Match"]);
}

describe("ifMatchFor", () => {
  it("для создания записи не ставит If-Match", () => {
    expect(
      matchHeader(
        ifMatchFor("insertRecord", {
          etag: DICTIONARY_ETAG,
          recordEtag: RECORD_ETAG,
        }),
      ),
    ).toBeNull();
    expect(ifMatchFor("insertRecord", { etag: DICTIONARY_ETAG })).toEqual({});
  });

  it("для PUT, DELETE и bulk-delete отдаёт ETag записи", () => {
    const ctx = { etag: DICTIONARY_ETAG, recordEtag: RECORD_ETAG };
    for (const op of ["updateRecord", "deleteRecord", "bulkDelete"] as const) {
      expect(matchHeader(ifMatchFor(op, ctx)), op).toBe(RECORD_ETAG);
    }
  });

  it("для PUT, DELETE и bulk-delete не подставляет ETag снимка вместо ETag записи", () => {
    const ctx = { etag: DICTIONARY_ETAG };
    for (const op of ["updateRecord", "deleteRecord", "bulkDelete"] as const) {
      expect(matchHeader(ifMatchFor(op, ctx)), op).toBeNull();
    }
  });

  it("отдаёт ETag снимка для схемы, импорта, отката и удаления справочника", () => {
    const ctx = { etag: DICTIONARY_ETAG, recordEtag: RECORD_ETAG };
    for (const op of [
      "updateSchema",
      "commitImport",
      "rollback",
      "deleteDictionary",
    ] as const) {
      expect(matchHeader(ifMatchFor(op as IfMatchOp, ctx)), op).toBe(
        DICTIONARY_ETAG,
      );
    }
  });
});
