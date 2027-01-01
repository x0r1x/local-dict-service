import type { UseFormSetError } from "react-hook-form";
import type { RecordFormValues } from "@/entities/record/model/recordFormSchema";
import type { ApiError } from "@/shared/api/apiError";
import type { FieldSchema } from "@/shared/api/types";
import { mapSaveError } from "@/features/records/recordErrors";

export function applyServerErrors(
  error: ApiError,
  fields: FieldSchema[],
  setError: UseFormSetError<RecordFormValues>,
): void {
  const mapped = mapSaveError(error, fields);
  const entries = Object.entries(mapped.fields);
  if (entries.length === 0) {
    const message = mapped.summary[0] || error.detail;
    setError("root.serverError", { type: "server", message });
    return;
  }
  for (const [name, message] of entries) {
    if (name === "effective-at") {
      setError("effectiveAt", { type: "server", message });
      continue;
    }
    setError(`values.${name}`, { type: "server", message });
  }
}
