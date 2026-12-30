import type { FieldSchema, FieldType } from "../../shared/api/types";
import { emptyField } from "../../pages/WorkspacePage";

const TYPES: FieldType[] = ["string", "int", "long", "float", "double", "boolean", "date", "timestamp"];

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
    onChange(fields.map((field, i) => (i === index ? { ...field, ...patch } : field)));
  }

  return (
    <div className="stack">
      <table>
        <thead>
          <tr>
            <th>Поле</th><th>Тип</th><th>Обяз.</th><th>PK</th><th>Уник.</th><th>Описание</th><th></th>
          </tr>
        </thead>
        <tbody>
          {fields.map((field, index) => (
            <tr key={`${field.field_id ?? "new"}-${index}`}>
              <td><input disabled={readOnly} value={field.name} onChange={(e) => update(index, { name: e.target.value })} /></td>
              <td>
                <select disabled={readOnly} value={field.type} onChange={(e) => update(index, { type: e.target.value as FieldType })}>
                  {TYPES.map((type) => <option key={type}>{type}</option>)}
                </select>
              </td>
              <td><input disabled={readOnly} type="checkbox" checked={field.required} onChange={(e) => update(index, { required: e.target.checked })} /></td>
              <td><input disabled={readOnly} type="checkbox" checked={field.primary_key} onChange={(e) => update(index, { primary_key: e.target.checked, unique: e.target.checked || field.unique, required: e.target.checked || field.required })} /></td>
              <td><input disabled={readOnly} type="checkbox" checked={field.unique} onChange={(e) => update(index, { unique: e.target.checked })} /></td>
              <td><input disabled={readOnly} value={field.description} onChange={(e) => update(index, { description: e.target.value })} /></td>
              <td>{!readOnly && <button className="btn secondary" onClick={() => onChange(fields.filter((_, i) => i !== index))}>Удалить</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!readOnly && <button className="btn secondary" onClick={() => onChange([...fields, emptyField()])}>Добавить поле</button>}
    </div>
  );
}
