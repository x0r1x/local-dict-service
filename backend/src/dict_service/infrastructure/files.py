from io import BytesIO
from typing import Any
from zipfile import BadZipFile, ZipFile

import pandas as pd

from dict_service.domain.errors import ValidationError
from dict_service.domain.models import FieldSchema, ImportPreview

FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def escape_spreadsheet_value(value: Any) -> Any:
    if isinstance(value, str) and value.startswith(FORMULA_PREFIXES):
        return "'" + value
    return value


class TabularFileAdapter:
    def __init__(
        self,
        *,
        max_upload_bytes: int = 5_000_000,
        max_import_rows: int = 10_000,
        max_xlsx_uncompressed_bytes: int = 20_000_000,
    ) -> None:
        self._max_upload_bytes = max_upload_bytes
        self._max_import_rows = max_import_rows
        self._max_xlsx_uncompressed_bytes = max_xlsx_uncompressed_bytes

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

    def _guard_xlsx(self, content: bytes) -> None:
        try:
            with ZipFile(BytesIO(content)) as archive:
                infos = archive.infolist()
                if len(infos) > 256:
                    raise ValidationError("XLSX содержит слишком много внутренних файлов", code="xlsx_too_many_files")
                total = 0
                for info in infos:
                    if info.file_size < 0 or info.compress_size < 0:
                        raise ValidationError("Некорректный XLSX", code="invalid_xlsx")
                    total += info.file_size
                    if info.compress_size and info.file_size / max(info.compress_size, 1) > 100:
                        raise ValidationError("XLSX отклонён: подозрительная степень сжатия", code="xlsx_zip_bomb")
                if total > self._max_xlsx_uncompressed_bytes:
                    raise ValidationError("Распакованный XLSX превышает допустимый размер", code="xlsx_unpacked_too_large")
        except BadZipFile as exc:
            raise ValidationError("Файл XLSX повреждён", code="xlsx_corrupt") from exc

    def parse_rows(self, filename: str, content: bytes) -> tuple[list[str], list[dict[str, Any]]]:
        if len(content) > self._max_upload_bytes:
            raise ValidationError("Файл превышает допустимый размер", code="file_too_large")
        lower = filename.lower()
        buffer = BytesIO(content)
        try:
            if lower.endswith(".csv"):
                frame = pd.read_csv(buffer, dtype=str, keep_default_na=False)
            elif lower.endswith(".xlsx"):
                self._guard_xlsx(content)
                frame = pd.read_excel(buffer, dtype=str, engine="openpyxl")
                frame = frame.fillna("")
            else:
                raise ValidationError("Поддерживаются только файлы CSV и XLSX", code="unsupported_file_type")
        except ValidationError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise ValidationError(f"Не удалось прочитать файл: {exc}", code="file_unreadable") from exc
        if len(frame) > self._max_import_rows:
            raise ValidationError(f"Файл содержит больше {self._max_import_rows} строк", code="too_many_import_rows")
        columns = [str(column) for column in frame.columns]
        rows = [{str(key): value for key, value in row.items()} for row in frame.to_dict(orient="records")]
        return columns, rows

    def export(self, filename: str, fields: list[FieldSchema], rows: list[dict[str, Any]], fmt: str) -> bytes:
        columns = [field.name for field in fields]
        safe_rows = [{column: escape_spreadsheet_value(row.get(column)) for column in columns} for row in rows]
        frame = pd.DataFrame(safe_rows, columns=columns)
        buffer = BytesIO()
        if fmt == "csv":
            frame.to_csv(buffer, index=False)
        elif fmt == "xlsx":
            frame.to_excel(buffer, index=False, engine="openpyxl")
        else:
            raise ValidationError("Формат экспорта должен быть csv или xlsx", code="invalid_export_format")
        return buffer.getvalue()
