from io import BytesIO
from zipfile import ZipFile

from dict_service.domain.errors import ValidationError
from dict_service.domain.models import FieldSchema, FieldType
from dict_service.infrastructure.files import TabularFileAdapter, escape_spreadsheet_value


def test_export_escapes_formula_prefixes() -> None:
    adapter = TabularFileAdapter()
    content = adapter.export(
        "countries.csv",
        [FieldSchema("code", FieldType.STRING, primary_key=True)],
        [{"code": "=CMD()"}, {"code": "+1"}, {"code": "-1"}, {"code": "@x"}],
        "csv",
    ).decode()
    assert "'=CMD()" in content
    assert "'+1" in content
    assert "'-1" in content
    assert "'@x" in content
    assert escape_spreadsheet_value("RU") == "RU"


def test_rejects_oversized_and_zip_bomb_like_xlsx() -> None:
    adapter = TabularFileAdapter(max_upload_bytes=10, max_xlsx_uncompressed_bytes=100)
    try:
        adapter.parse_rows("a.csv", b"code,name\nRU,Russia\n")
        raise AssertionError("size limit")
    except ValidationError:
        pass

    buffer = BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr("xl/workbook.xml", "x" * 1000)
    adapter = TabularFileAdapter(max_xlsx_uncompressed_bytes=100)
    try:
        adapter.parse_rows("a.xlsx", buffer.getvalue())
        raise AssertionError("xlsx limit")
    except ValidationError:
        pass
