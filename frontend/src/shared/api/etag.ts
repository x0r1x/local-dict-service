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

export const RECORD_WRITE_OPS = new Set<IfMatchOp>([
  "updateRecord",
  "deleteRecord",
  "bulkDelete",
]);

export const MISSING_RECORD_ETAG =
  "Не удалось получить ETag записи. Обновите список и повторите действие.";

export function ifMatchFor(
  op: IfMatchOp,
  ctx: IfMatchContext,
): Record<string, string> {
  if (op === "insertRecord") {
    return {};
  }
  const value = RECORD_WRITE_OPS.has(op) ? ctx.recordEtag : ctx.etag;
  return value ? { "If-Match": value } : {};
}
