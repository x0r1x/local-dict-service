import { useEffect, useState } from "react";
import { api } from "../../shared/api/client";
import type { FieldSchema } from "../../shared/api/types";
import { emptyField } from "../../pages/WorkspacePage";
import { SchemaEditor } from "./SchemaEditor";
import { Button } from "../../shared/ui/button";
import { FieldCombobox } from "../../shared/ui/field-combobox";
import { FieldSelect } from "../../shared/ui/field-select";
import { Input } from "../../shared/ui/input";
import { Textarea } from "../../shared/ui/textarea";

const SCHEMA_HINT =
  "Схему создаёт администратор системы. Сервис схему не создаёт. В списке схемы, которые каталог показывает учётке сервиса. Начните вводить имя, чтобы отфильтровать список.";

function defaultSchema(names: string[]) {
  if (names.length === 1) {
    return names[0];
  }
  if (names.includes("dicts")) {
    return "dicts";
  }
  return names[0] || "";
}

export function CreateDictionaryForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [schema, setSchema] = useState("");
  const [schemaInvalid, setSchemaInvalid] = useState(false);
  const [schemas, setSchemas] = useState<string[]>([]);
  const [fields, setFields] = useState<FieldSchema[]>([
    { ...emptyField(), name: "code", primary_key: true, required: true },
    { ...emptyField(), name: "name", required: true },
  ]);
  const [error, setError] = useState("");
  const [historized, setHistorized] = useState(true);
  const [preset, setPreset] = useState("valid");
  const [validFrom, setValidFrom] = useState("valid_from_dttm");
  const [validTo, setValidTo] = useState("valid_to_dttm");

  async function loadSchemas() {
    const listed = await api.listSchemas();
    const names = listed.items.map((item) => item.name);
    setSchemas(names);
    setSchema((current) =>
      current && names.includes(current) ? current : defaultSchema(names),
    );
    setSchemaInvalid(false);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load allowed schemas on mount
    loadSchemas().catch((err: Error) => setError(err.message));
  }, []);

  const noSchemas = schemas.length === 0;

  return (
    <div className="flex flex-col gap-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <h2 className="text-2xl font-semibold">Новый справочник</h2>
      {noSchemas && (
        <div role="alert" className="text-destructive">
          Нет разрешённых схем. Обратитесь к администратору системы.
        </div>
      )}
      <label className="flex flex-col gap-1 text-sm text-muted-foreground">
        Схема
        <FieldCombobox
          testId="dict-schema"
          items={schemas}
          value={schema}
          onValueChange={setSchema}
          onInvalidChange={setSchemaInvalid}
          disabled={noSchemas}
          required
        />
        <span>{SCHEMA_HINT}</span>
      </label>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm text-muted-foreground">
          Имя таблицы
          <Input
            data-testid="dict-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm text-muted-foreground">
          Заголовок
          <Input
            data-testid="dict-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm text-muted-foreground">
        Описание
        <Textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-muted-foreground">
        Тип историзации
        <FieldSelect
          testId="dict-historized"
          value={historized ? "scd2" : "scd1"}
          onValueChange={(value) => setHistorized(value === "scd2")}
          options={[
            { value: "scd2", label: "SCD2 — интервалы действия" },
            { value: "scd1", label: "SCD1 — перезапись без истории" },
          ]}
        />
      </label>
      {historized && (
        <>
          <label className="flex flex-col gap-1 text-sm text-muted-foreground">
            Колонки интервала
            <FieldSelect
              testId="validity-preset"
              value={preset}
              onValueChange={(next) => {
                setPreset(next);
                if (next === "valid") {
                  setValidFrom("valid_from_dttm");
                  setValidTo("valid_to_dttm");
                }
                if (next === "start_end") {
                  setValidFrom("start_dttm");
                  setValidTo("end_dttm");
                }
              }}
              options={[
                { value: "valid", label: "valid_from_dttm / valid_to_dttm" },
                { value: "start_end", label: "start_dttm / end_dttm" },
                { value: "custom", label: "Свои имена колонок" },
              ]}
            />
          </label>
          {preset === "custom" && (
            <div className="grid gap-3 md:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                Колонка начала
                <Input
                  data-testid="valid-from"
                  value={validFrom}
                  onChange={(e) => setValidFrom(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm text-muted-foreground">
                Колонка окончания
                <Input
                  data-testid="valid-to"
                  value={validTo}
                  onChange={(e) => setValidTo(e.target.value)}
                />
              </label>
            </div>
          )}
        </>
      )}
      <SchemaEditor fields={fields} onChange={setFields} />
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
            if (schemaInvalid || !schema || !schemas.includes(schema)) {
              setError("Выберите схему из списка.");
              return;
            }
            try {
              const created = await api.createDictionary({
                name,
                schema,
                title,
                description,
                fields,
                comment: "создание таблицы",
                historized,
                validity_preset: preset,
                valid_from_column: historized ? validFrom : undefined,
                valid_to_column: historized ? validTo : undefined,
              });
              await onCreated(created.name);
            } catch (err) {
              setError((err as Error).message);
              await loadSchemas().catch(() => undefined);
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
  );
}
