import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Controller, FormProvider, useForm, useWatch } from "react-hook-form";
import { api } from "@/shared/api/client";
import { queryKeys } from "@/shared/api/queryKeys";
import type { FieldSchema } from "@/shared/api/types";
import { emptyField } from "@/entities/dictionary/model/emptyField";
import { fetchSchemas } from "@/entities/dictionary/api";
import { SchemaEditor } from "@/features/schema/SchemaEditor";
import { Button } from "@/shared/ui/button";
import { FieldCombobox } from "@/shared/ui/combobox";
import { FieldSelect } from "@/shared/ui/field-select";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";

const SCHEMA_HINT =
  "Схему создаёт администратор системы. Сервис схему не создаёт. В списке схемы, которые каталог показывает учётке сервиса. Начните вводить имя, чтобы отфильтровать список.";

type CreateDictionaryValues = {
  schema: string;
  name: string;
  title: string;
  description: string;
  historized: boolean;
  preset: string;
  validFrom: string;
  validTo: string;
  fields: FieldSchema[];
};

function defaultSchema(names: string[]) {
  if (names.length === 1) {
    return names[0];
  }
  if (names.includes("dicts")) {
    return "dicts";
  }
  return names[0] || "";
}

function schemaFields(fields: FieldSchema[]) {
  return fields.map((field) => ({
    name: field.name,
    type: field.type,
    required: field.required,
    primary_key: field.primary_key,
    unique: field.unique,
    description: field.description,
    system: field.system,
    field_id: field.field_id,
  }));
}

export function CreateDictionaryForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (name: string) => Promise<void>;
}) {
  const form = useForm<CreateDictionaryValues>({
    defaultValues: {
      schema: "",
      name: "",
      title: "",
      description: "",
      historized: true,
      preset: "valid",
      validFrom: "valid_from_dttm",
      validTo: "valid_to_dttm",
      fields: [
        { ...emptyField(), name: "code", primary_key: true, required: true },
        { ...emptyField(), name: "name", required: true },
      ],
    },
  });
  const [schemaInvalid, setSchemaInvalid] = useState(false);
  const [error, setError] = useState("");
  const schemasQuery = useQuery({
    queryKey: queryKeys.schemas(),
    queryFn: fetchSchemas,
  });
  const schemas = (schemasQuery.data?.items ?? []).map((item) => item.name);
  const schema = useWatch({ control: form.control, name: "schema" }) ?? "";
  const historized = useWatch({ control: form.control, name: "historized" });
  const preset = useWatch({ control: form.control, name: "preset" }) ?? "valid";
  const selectedSchema =
    schema && schemas.includes(schema) ? schema : defaultSchema(schemas);

  const noSchemas = schemas.length === 0;

  return (
    <FormProvider {...form}>
      <div className="flex flex-col gap-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
        <h2 className="text-2xl font-semibold">Новый справочник</h2>
        {noSchemas && (
          <div role="alert" className="text-destructive">
            Нет разрешённых схем. Обратитесь к администратору системы.
          </div>
        )}
        <label className="flex flex-col gap-1 text-sm text-muted-foreground">
          Схема
          <Controller
            control={form.control}
            name="schema"
            render={() => (
              <FieldCombobox
                testId="dict-schema"
                items={schemas}
                value={selectedSchema}
                onValueChange={(value) => form.setValue("schema", value)}
                onInvalidChange={setSchemaInvalid}
                disabled={noSchemas}
                required
              />
            )}
          />
          <span>{SCHEMA_HINT}</span>
        </label>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm text-muted-foreground">
            Имя таблицы
            <Input data-testid="dict-name" {...form.register("name")} />
          </label>
          <label className="flex flex-col gap-1 text-sm text-muted-foreground">
            Заголовок
            <Input data-testid="dict-title" {...form.register("title")} />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-sm text-muted-foreground">
          Описание
          <Textarea {...form.register("description")} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-muted-foreground">
          Тип историзации
          <Controller
            control={form.control}
            name="historized"
            render={({ field }) => (
              <FieldSelect
                testId="dict-historized"
                value={field.value ? "scd2" : "scd1"}
                onValueChange={(value) => field.onChange(value === "scd2")}
                options={[
                  { value: "scd2", label: "SCD2 — интервалы действия" },
                  { value: "scd1", label: "SCD1 — перезапись без истории" },
                ]}
              />
            )}
          />
        </label>
        {historized && (
          <>
            <label className="flex flex-col gap-1 text-sm text-muted-foreground">
              Колонки интервала
              <Controller
                control={form.control}
                name="preset"
                render={({ field }) => (
                  <FieldSelect
                    testId="validity-preset"
                    value={field.value}
                    onValueChange={(next) => {
                      field.onChange(next);
                      if (next === "valid") {
                        form.setValue("validFrom", "valid_from_dttm");
                        form.setValue("validTo", "valid_to_dttm");
                      }
                      if (next === "start_end") {
                        form.setValue("validFrom", "start_dttm");
                        form.setValue("validTo", "end_dttm");
                      }
                    }}
                    options={[
                      {
                        value: "valid",
                        label: "valid_from_dttm / valid_to_dttm",
                      },
                      { value: "start_end", label: "start_dttm / end_dttm" },
                      { value: "custom", label: "Свои имена колонок" },
                    ]}
                  />
                )}
              />
            </label>
            {preset === "custom" && (
              <div className="grid gap-3 md:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                  Колонка начала
                  <Input
                    data-testid="valid-from"
                    {...form.register("validFrom")}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                  Колонка окончания
                  <Input data-testid="valid-to" {...form.register("validTo")} />
                </label>
              </div>
            )}
          </>
        )}
        <SchemaEditor />
        {error && (
          <div className="text-destructive" data-testid="create-error">
            {error}
          </div>
        )}
        <div className="flex gap-2">
          <Button
            data-testid="create-submit"
            disabled={noSchemas}
            onClick={async () => {
              if (
                schemaInvalid ||
                !selectedSchema ||
                !schemas.includes(selectedSchema)
              ) {
                setError("Выберите схему из списка.");
                return;
              }
              const values = form.getValues();
              try {
                const created = await api.createDictionary({
                  name: values.name,
                  schema: selectedSchema,
                  title: values.title,
                  description: values.description,
                  fields: schemaFields(values.fields),
                  comment: "создание таблицы",
                  historized: values.historized,
                  validity_preset: values.preset,
                  valid_from_column: values.historized
                    ? values.validFrom
                    : undefined,
                  valid_to_column: values.historized
                    ? values.validTo
                    : undefined,
                });
                await onCreated(created.name);
              } catch (err) {
                setError((err as Error).message);
                await schemasQuery.refetch().catch(() => undefined);
              }
            }}
          >
            Создать справочник
          </Button>
          <Button
            variant="secondary"
            data-testid="create-cancel"
            onClick={onCancel}
          >
            Отмена
          </Button>
        </div>
      </div>
    </FormProvider>
  );
}
