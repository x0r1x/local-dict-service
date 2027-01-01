import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { useDictionaryQuery } from "@/entities/dictionary/api/useDictionaryQuery";
import { ApiError } from "@/shared/api/apiError";
import { api } from "@/shared/api/client";
import type { IfMatchContext } from "@/shared/api/etag";
import { invalidateDictionaryQueries } from "@/shared/api/queryInvalidation";
import type {
  Dictionary,
  ImportPreview,
  ImportValidation,
} from "@/shared/api/types";
import { businessMomentToUtc } from "@/shared/lib/datetime";
import { getBusinessTimezone } from "@/shared/auth/session";
import { Button } from "@/shared/ui/button";
import { DateTimeField } from "@/shared/ui/date-time-field";
import { FieldSelect } from "@/shared/ui/field-select";
import { Input } from "@/shared/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/table";

type ImportFormValues = {
  mapping: Record<string, string>;
  mode: string;
  effectiveAt: string;
};

export function ImportPanel({
  dictionary,
  onDone,
}: {
  dictionary: Dictionary;
  onDone: () => Promise<void>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [validation, setValidation] = useState<ImportValidation | null>(null);
  const [error, setError] = useState("");
  const form = useForm<ImportFormValues>({
    defaultValues: { mapping: {}, mode: "append", effectiveAt: "" },
  });
  const mapping = useWatch({ control: form.control, name: "mapping" }) ?? {};
  const mode = useWatch({ control: form.control, name: "mode" }) ?? "append";
  const effectiveAt =
    useWatch({ control: form.control, name: "effectiveAt" }) ?? "";
  const queryClient = useQueryClient();
  const dictionaryQuery = useDictionaryQuery(dictionary.name);
  const commitMatch = useRef<IfMatchContext>({});
  const commitMutation = useMutation({
    mutationFn: (input: {
      file: File;
      mapping: Record<string, string>;
      mode: string;
      effectiveAt: string;
    }) =>
      api.commitImport(
        dictionary.name,
        input.file,
        input.mapping,
        input.mode,
        "импорт",
        input.effectiveAt,
        commitMatch.current,
      ),
    onSuccess: async () => {
      await invalidateDictionaryQueries(queryClient, dictionary.name);
      await onDone();
    },
  });
  const fieldOptions = [
    { value: "__none", label: "—" },
    ...dictionary.fields
      .filter((field) => !field.system)
      .map((field) => ({ value: field.name, label: field.name })),
  ];

  return (
    <div className="flex flex-col gap-3">
      <Input
        data-testid="import-file"
        aria-label="Файл импорта CSV или Excel"
        type="file"
        accept=".csv,.xlsx"
        onChange={(e) => setFile(e.target.files?.[0] || null)}
      />
      <Button
        variant="secondary"
        data-testid="import-preview"
        disabled={!file}
        onClick={async () => {
          if (!file) return;
          try {
            const data = await api.previewImport(dictionary.name, file);
            setPreview(data);
            form.setValue("mapping", data.suggested_mapping);
            setError("");
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        Предпросмотр
      </Button>
      {preview && (
        <>
          <div
            className="text-muted-foreground"
            data-testid="import-preview-rows"
          >
            Строк: {preview.total_rows}
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Колонка файла</TableHead>
                <TableHead>Поле справочника</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.columns.map((column) => (
                <TableRow key={column}>
                  <TableCell>{column}</TableCell>
                  <TableCell>
                    <Controller
                      control={form.control}
                      name={`mapping.${column}`}
                      render={({ field }) => (
                        <FieldSelect
                          testId={`import-map-${column}`}
                          value={field.value || mapping[column] || "__none"}
                          onValueChange={(value) =>
                            field.onChange(value === "__none" ? "" : value)
                          }
                          options={fieldOptions}
                        />
                      )}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex flex-wrap items-end gap-2">
            {dictionary.historized && (
              <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                Дата действия ({getBusinessTimezone()})
                <Controller
                  control={form.control}
                  name="effectiveAt"
                  render={({ field }) => (
                    <DateTimeField
                      testId="import-effective-at"
                      timeZone={getBusinessTimezone()}
                      value={field.value}
                      onChange={field.onChange}
                    />
                  )}
                />
              </label>
            )}
            <Controller
              control={form.control}
              name="mode"
              render={({ field }) => (
                <FieldSelect
                  testId="import-mode"
                  value={field.value}
                  onValueChange={field.onChange}
                  options={[
                    { value: "append", label: "Добавить к существующим" },
                    { value: "replace", label: "Полная замена" },
                  ]}
                />
              )}
            />
            <Button
              variant="secondary"
              data-testid="import-validate"
              onClick={async () => {
                if (!file) return;
                try {
                  const result = await api.validateImport(
                    dictionary.name,
                    file,
                    mapping,
                    mode,
                  );
                  setValidation(result);
                  if (result.valid) {
                    const snapshot =
                      dictionaryQuery.data ??
                      (await dictionaryQuery.refetch()).data;
                    commitMatch.current = { etag: snapshot?.etag };
                  }
                  setError("");
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            >
              Проверить
            </Button>
            <Button
              data-testid="import-commit"
              onClick={async () => {
                if (!file) return;
                const effective = effectiveAt
                  ? businessMomentToUtc(effectiveAt, getBusinessTimezone())
                  : "";
                if (effectiveAt && !effective) {
                  setError("Некорректная дата действия");
                  return;
                }
                try {
                  if (!commitMatch.current.etag) {
                    commitMatch.current = {
                      etag: dictionaryQuery.data?.etag,
                    };
                  }
                  await commitMutation.mutateAsync({
                    file,
                    mapping,
                    mode,
                    effectiveAt: effective || "",
                  });
                  toast.success("Импорт выполнен");
                } catch (err) {
                  const rows = (
                    err as Error & {
                      importErrors?: { row: number; message: string }[];
                    }
                  ).importErrors;
                  if (rows?.length) {
                    setError("");
                    setValidation({
                      valid: false,
                      accepted_rows: 0,
                      rejected_rows: rows.length,
                      errors: rows,
                    });
                  } else {
                    if (err instanceof ApiError && err.status === 412) {
                      const refreshed = await dictionaryQuery.refetch();
                      commitMatch.current = { etag: refreshed.data?.etag };
                    }
                    setError((err as Error).message);
                  }
                }
              }}
            >
              Загрузить
            </Button>
            <Button
              variant="secondary"
              data-testid="import-cancel"
              onClick={() => {
                setPreview(null);
                setValidation(null);
                setFile(null);
                setError("");
              }}
            >
              Отменить
            </Button>
          </div>
        </>
      )}
      {validation && (
        <div>
          <div
            data-testid="import-validation"
            className={validation.valid ? "text-primary" : "text-destructive"}
          >
            Принято: {validation.accepted_rows}, ошибок:{" "}
            {validation.rejected_rows}
          </div>
          {validation.errors.map((item) => (
            <div key={String(item.row)} className="text-destructive">
              Строка {String(item.row)}: {String(item.message)}
            </div>
          ))}
        </div>
      )}
      {error && (
        <div className="text-destructive" data-testid="import-error">
          {error}
        </div>
      )}
    </div>
  );
}
