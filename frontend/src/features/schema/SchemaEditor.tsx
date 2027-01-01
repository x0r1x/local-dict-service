import { Controller, useFieldArray, useFormContext } from "react-hook-form";
import type { FieldSchema, FieldType } from "@/shared/api/types";
import { emptyField } from "@/entities/dictionary/model/emptyField";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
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

const TYPES: FieldType[] = [
  "string",
  "int",
  "long",
  "float",
  "double",
  "boolean",
  "date",
  "timestamp",
];

type SchemaFormValues = { fields: FieldSchema[] };

export function SchemaEditor({ readOnly = false }: { readOnly?: boolean }) {
  const { control } = useFormContext<SchemaFormValues>();
  const { fields, append, remove, update } = useFieldArray({
    control,
    name: "fields",
  });

  return (
    <div className="flex flex-col gap-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Поле</TableHead>
            <TableHead>Тип</TableHead>
            <TableHead>Обяз.</TableHead>
            <TableHead>PK</TableHead>
            <TableHead>Уник.</TableHead>
            <TableHead>Описание</TableHead>
            <TableHead></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {fields.map((field, index) => (
            <TableRow key={field.id}>
              <TableCell>
                <Controller
                  control={control}
                  name={`fields.${index}.name`}
                  render={({ field: rhf }) => (
                    <Input
                      data-testid={`schema-name-${index}`}
                      aria-label={`Имя поля ${index + 1}`}
                      className="min-w-48"
                      disabled={readOnly}
                      value={rhf.value}
                      onChange={rhf.onChange}
                      onBlur={rhf.onBlur}
                      name={rhf.name}
                      ref={rhf.ref}
                    />
                  )}
                />
              </TableCell>
              <TableCell>
                <Controller
                  control={control}
                  name={`fields.${index}.type`}
                  render={({ field: rhf }) => (
                    <FieldSelect
                      testId={`schema-type-${index}`}
                      disabled={readOnly}
                      value={rhf.value}
                      onValueChange={rhf.onChange}
                      options={TYPES.map((type) => ({
                        value: type,
                        label: type,
                      }))}
                    />
                  )}
                />
              </TableCell>
              <TableCell>
                <Controller
                  control={control}
                  name={`fields.${index}.required`}
                  render={({ field: rhf }) => (
                    <Checkbox
                      data-testid={`schema-required-${index}`}
                      aria-label={`Обязательное поле ${index + 1}`}
                      disabled={readOnly}
                      checked={rhf.value}
                      onCheckedChange={(checked) =>
                        rhf.onChange(checked === true)
                      }
                    />
                  )}
                />
              </TableCell>
              <TableCell>
                <Controller
                  control={control}
                  name={`fields.${index}.primary_key`}
                  render={({ field: rhf }) => (
                    <Checkbox
                      data-testid={`schema-pk-${index}`}
                      aria-label={`Первичный ключ ${index + 1}`}
                      disabled={readOnly}
                      checked={rhf.value}
                      onCheckedChange={(checked) => {
                        const on = checked === true;
                        const current = fields[index];
                        update(index, {
                          ...current,
                          primary_key: on,
                          unique: on || current.unique,
                          required: on || current.required,
                        });
                      }}
                    />
                  )}
                />
              </TableCell>
              <TableCell>
                <Controller
                  control={control}
                  name={`fields.${index}.unique`}
                  render={({ field: rhf }) => (
                    <Checkbox
                      data-testid={`schema-unique-${index}`}
                      aria-label={`Уникальное поле ${index + 1}`}
                      disabled={readOnly}
                      checked={rhf.value}
                      onCheckedChange={(checked) =>
                        rhf.onChange(checked === true)
                      }
                    />
                  )}
                />
              </TableCell>
              <TableCell>
                <Controller
                  control={control}
                  name={`fields.${index}.description`}
                  render={({ field: rhf }) => (
                    <Input
                      data-testid={`schema-doc-${index}`}
                      aria-label={`Описание поля ${index + 1}`}
                      disabled={readOnly}
                      value={rhf.value}
                      onChange={rhf.onChange}
                      onBlur={rhf.onBlur}
                      name={rhf.name}
                      ref={rhf.ref}
                    />
                  )}
                />
              </TableCell>
              <TableCell>
                {!readOnly && (
                  <Button
                    variant="secondary"
                    data-testid={`schema-delete-${index}`}
                    onClick={() => remove(index)}
                  >
                    Удалить
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!readOnly && (
        <Button
          variant="secondary"
          data-testid="schema-add-field"
          onClick={() => append(emptyField())}
        >
          Добавить поле
        </Button>
      )}
    </div>
  );
}
