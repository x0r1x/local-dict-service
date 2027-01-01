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
  if (op === "insertRecord") {
    return {};
  }
  const value = RECORD_WRITE_OPS.has(op) ? ctx.recordEtag : ctx.etag;
  return value ? { "If-Match": value } : {};
}
