import type { FieldSchema } from "@/shared/api/types";

export const emptyField = (): FieldSchema => ({
  name: "",
  type: "string",
  required: false,
  primary_key: false,
  unique: false,
  description: "",
  system: false,
});
