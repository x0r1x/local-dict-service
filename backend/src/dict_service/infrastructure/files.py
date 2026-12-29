from io import BytesIO
from typing import Any

import pandas as pd

from dict_service.domain.errors import ValidationError
from dict_service.domain.models import FieldSchema, ImportPreview


class TabularFileAdapter:
    def preview(self, filename: str, content: bytes, fields: list[FieldSchema]) -> ImportPreview:
        columns, rows = self.parse_rows(filename, content)
        field_names = {field.name for field in fields}
        suggested = {}
        for column in columns:
            normalized = column.strip().lower().replace(" ", "_")
            if normalized in field_names:
                suggested[column] = normalized
        return ImportPreview(
            columns=columns,
            rows=rows[:20],
            total_rows=len(rows),
            suggested_mapping=suggested,
        )

    def parse_rows(self, filename: str, content: bytes) -> tuple[list[str], list[dict[str, Any]]]:
        lower = filename.lower()
        buffer = BytesIO(content)
        try:
            if lower.endswith(".csv"):
                frame = pd.read_csv(buffer, dtype=str, keep_default_na=False)
            elif lower.endswith(".xlsx"):
                frame = pd.read_excel(buffer, dtype=str, engine="openpyxl")
                frame = frame.fillna("")
            else:
                raise ValidationError("Поддерживаются только файлы CSV и XLSX")
        except ValidationError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise ValidationError(f"Не удалось прочитать файл: {exc}") from exc
        columns = [str(column) for column in frame.columns]
        rows = [{str(key): value for key, value in row.items()} for row in frame.to_dict(orient="records")]
        return columns, rows

    def export(self, filename: str, fields: list[FieldSchema], rows: list[dict[str, Any]], fmt: str) -> bytes:
        columns = [field.name for field in fields]
        frame = pd.DataFrame(rows, columns=columns)
        buffer = BytesIO()
        if fmt == "csv":
            frame.to_csv(buffer, index=False)
        elif fmt == "xlsx":
            frame.to_excel(buffer, index=False, engine="openpyxl")
        else:
            raise ValidationError("Формат экспорта должен быть csv или xlsx")
        return buffer.getvalue()
