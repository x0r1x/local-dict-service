export type FieldType =
  | "string"
  | "int"
  | "long"
  | "float"
  | "double"
  | "boolean"
  | "date"
  | "timestamp";

export interface FieldSchema {
  name: string;
  type: FieldType;
  required: boolean;
  primary_key: boolean;
  unique: boolean;
  description: string;
  field_id?: number | null;
  system?: boolean;
}

export interface Dictionary {
  name: string;
  schema?: string;
  qualified_name?: string;
  title: string;
  description: string;
  fields: FieldSchema[];
  location?: string | null;
  current_snapshot_id?: string | null;
  record_count?: number | null;
  historized?: boolean;
  valid_from_column?: string;
  valid_to_column?: string;
}

export interface RecordPage {
  items: Record<string, unknown>[];
  total: number;
  page: number;
  page_size: number;
}

export interface Snapshot {
  snapshot_id: string;
  parent_id: string | null;
  timestamp: string;
  operation: string;
  author: string;
  comment: string;
  summary: Record<string, string>;
  is_current: boolean;
}

export interface DiffResult {
  added: Record<string, unknown>[];
  removed: Record<string, unknown>[];
  changed: {
    key: Record<string, unknown>;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
  }[];
  key_fields: string[];
}

export interface Me {
  username: string;
  role: "admin" | "user" | "viewer";
  permissions: string[];
}

export interface PublicConfig {
  keycloak_url: string;
  realm: string;
  client_id: string;
  business_timezone: string;
  environment: string;
  version: string;
  build: string;
}

export interface ImportPreview {
  columns: string[];
  rows: Record<string, unknown>[];
  total_rows: number;
  suggested_mapping: Record<string, string>;
}

export interface ImportValidation {
  valid: boolean;
  errors: { row: number; message: string }[];
  accepted_rows: number;
  rejected_rows: number;
}
