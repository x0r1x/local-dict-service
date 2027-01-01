export type IfMatchOp =
  | "insertRecord"
  | "updateRecord"
  | "deleteRecord"
  | "bulkDelete"
  | "updateSchema"
  | "commitImport"
  | "rollback"
  | "deleteDictionary";

export type IfMatchContext = {
  etag?: string | null;
  recordEtag?: string | null;
};

const RECORD_WRITE_OPS = new Set<IfMatchOp>([
  "updateRecord",
  "deleteRecord",
  "bulkDelete",
]);

export function ifMatchFor(
  op: IfMatchOp,
  ctx: IfMatchContext,
): Record<string, string> {
  // Пока записи возвращают ETag справочника, insert/update/delete без recordEtag
  // берут ctx.etag. Целевой контракт 015: PUT/DELETE/bulk-delete — ETag записи.
  const value =
    RECORD_WRITE_OPS.has(op) && ctx.recordEtag ? ctx.recordEtag : ctx.etag;
  return value ? { "If-Match": value } : {};
}
