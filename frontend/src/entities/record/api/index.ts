import { api } from "@/shared/api/client";
import type { RecordsParams } from "@/shared/api/queryKeys";
import type { RecordPage } from "@/shared/api/types";

export function recordsSearchParams(params: RecordsParams): URLSearchParams {
  const search = new URLSearchParams({
    page: String(params.page),
    page_size: "10",
    sort_dir: params.sort_dir,
  });
  if (params.search) search.set("search", params.search);
  if (params.sort_by) search.set("sort_by", params.sort_by);
  if (params.filter_field && params.filter_value) {
    search.set("filter_field", params.filter_field);
    search.set("filter_value", params.filter_value);
  }
  if (params.snapshot_id) search.set("snapshot_id", params.snapshot_id);
  if (params.as_of_date) search.set("as_of_date", params.as_of_date);
  if (params.as_of_dttm) search.set("as_of_dttm", params.as_of_dttm);
  return search;
}

export async function fetchRecords(
  name: string,
  params: RecordsParams,
  signal?: AbortSignal,
): Promise<RecordPage> {
  return api.listRecords(name, recordsSearchParams(params), signal);
}

export async function fetchRecordHistory(
  name: string,
  key: Record<string, string>,
  granularity: "version" | "day" = "version",
) {
  if (granularity === "day") {
    return api.recordHistory(name, key, "day");
  }
  return api.recordHistory(name, key);
}
