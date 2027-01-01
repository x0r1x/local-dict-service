export type RecordsParams = {
  page: number;
  search: string;
  filter_field: string;
  filter_value: string;
  sort_by: string;
  sort_dir: "asc" | "desc";
  snapshot_id: string;
  as_of_date: string;
  as_of_dttm: string;
  schema: string;
};

export const queryKeys = {
  dictionaries: () => ["dictionaries"] as const,
  dictionary: (name: string) => ["dictionary", name] as const,
  records: (name: string, params: RecordsParams) =>
    ["records", name, params.schema, params] as const,
  snapshots: (name: string) => ["snapshots", name] as const,
  recordHistory: (name: string, key: string) =>
    ["record-history", name, key] as const,
  schemas: () => ["schemas"] as const,
};
