from dict_service.application.querying import apply_query
from dict_service.domain.models import Dictionary, FieldSchema, FieldType

DICTIONARY = Dictionary(
    name="items",
    title="Items",
    description="",
    fields=[
        FieldSchema("code", FieldType.STRING, primary_key=True),
        FieldSchema("qty", FieldType.INT),
        FieldSchema("released", FieldType.DATE),
    ],
)


def test_numeric_sort_is_not_lexicographic_and_nulls_come_first() -> None:
    rows = [
        {"code": "b", "qty": 10, "released": "2024-02-01"},
        {"code": "a", "qty": 2, "released": "2024-01-01"},
        {"code": "c", "qty": None, "released": None},
    ]
    page = apply_query(
        DICTIONARY, rows, search=None, filters={}, sort_by="qty", sort_dir="asc", page=1, page_size=10
    )
    assert [row["code"] for row in page.items] == ["c", "a", "b"]


def test_date_sort_and_cyrillic_order() -> None:
    rows = [
        {"code": "Россия", "qty": 1, "released": "2024-06-10"},
        {"code": "Армения", "qty": 1, "released": "2024-01-01"},
        {"code": "Беларусь", "qty": 1, "released": "2024-03-01"},
    ]
    by_date = apply_query(
        DICTIONARY, rows, search=None, filters={}, sort_by="released", sort_dir="asc", page=1, page_size=10
    )
    assert [row["released"] for row in by_date.items] == ["2024-01-01", "2024-03-01", "2024-06-10"]
    by_name = apply_query(
        DICTIONARY, rows, search=None, filters={}, sort_by="code", sort_dir="asc", page=1, page_size=10
    )
    assert [row["code"] for row in by_name.items] == ["Армения", "Беларусь", "Россия"]
