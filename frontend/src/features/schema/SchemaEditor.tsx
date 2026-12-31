import type { FieldSchema, FieldType } from "../../shared/api/types";
import { emptyField } from "../../pages/WorkspacePage";
import { Button } from "../../shared/ui/button";
import { Checkbox } from "../../shared/ui/checkbox";
import { FieldSelect } from "../../shared/ui/field-select";
import { Input } from "../../shared/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../shared/ui/table";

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

export function SchemaEditor({
  fields,
  onChange,
  readOnly = false,
}: {
  fields: FieldSchema[];
  onChange: (fields: FieldSchema[]) => void;
  readOnly?: boolean;
}) {
  function update(index: number, patch: Partial<FieldSchema>) {
    onChange(
      fields.map((field, i) => (i === index ? { ...field, ...patch } : field)),
    );
  }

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
            <TableRow key={`${field.field_id ?? "new"}-${index}`}>
              <TableCell>
                <Input
                  data-testid={`schema-name-${index}`}
                  aria-label={`Имя поля ${index + 1}`}
                  className="min-w-48"
                  disabled={readOnly}
                  value={field.name}
                  onChange={(e) => update(index, { name: e.target.value })}
                />
              </TableCell>
              <TableCell>
                <FieldSelect
                  testId={`schema-type-${index}`}
                  disabled={readOnly}
                  value={field.type}
                  onValueChange={(value) =>
                    update(index, { type: value as FieldType })
                  }
                  options={TYPES.map((type) => ({ value: type, label: type }))}
                />
              </TableCell>
              <TableCell>
                <Checkbox
                  data-testid={`schema-required-${index}`}
                  aria-label={`Обязательное поле ${index + 1}`}
                  disabled={readOnly}
                  checked={field.required}
                  onCheckedChange={(checked) =>
                    update(index, { required: checked === true })
                  }
                />
              </TableCell>
              <TableCell>
                <Checkbox
                  data-testid={`schema-pk-${index}`}
                  aria-label={`Первичный ключ ${index + 1}`}
                  disabled={readOnly}
                  checked={field.primary_key}
                  onCheckedChange={(checked) =>
                    update(index, {
                      primary_key: checked === true,
                      unique: checked === true || field.unique,
                      required: checked === true || field.required,
                    })
                  }
                />
              </TableCell>
              <TableCell>
                <Checkbox
                  data-testid={`schema-unique-${index}`}
                  aria-label={`Уникальное поле ${index + 1}`}
                  disabled={readOnly}
                  checked={field.unique}
                  onCheckedChange={(checked) =>
                    update(index, { unique: checked === true })
                  }
                />
              </TableCell>
              <TableCell>
                <Input
                  data-testid={`schema-doc-${index}`}
                  aria-label={`Описание поля ${index + 1}`}
                  disabled={readOnly}
                  value={field.description}
                  onChange={(e) =>
                    update(index, { description: e.target.value })
                  }
                />
              </TableCell>
              <TableCell>
                {!readOnly && (
                  <Button
                    variant="secondary"
                    data-testid={`schema-delete-${index}`}
                    onClick={() =>
                      onChange(fields.filter((_, i) => i !== index))
                    }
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
          onClick={() => onChange([...fields, emptyField()])}
        >
          Добавить поле
        </Button>
      )}
    </div>
  );
}
