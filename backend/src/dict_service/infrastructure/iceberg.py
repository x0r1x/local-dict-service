from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import boto3
import pyarrow as pa
from botocore.client import Config
from pyiceberg.catalog import Catalog, load_catalog
from pyiceberg.exceptions import NamespaceAlreadyExistsError, NoSuchTableError, TableAlreadyExistsError
from pyiceberg.schema import Schema
from pyiceberg.types import (
    BooleanType,
    DateType,
    DoubleType,
    FloatType,
    IntegerType,
    LongType,
    NestedField,
    StringType,
    TimestampType,
)

from dict_service.application.querying import apply_query
from dict_service.config import Settings
from dict_service.domain.errors import ConflictError, NotFoundError, ValidationError
from dict_service.domain.models import Dictionary, FieldSchema, FieldType, RecordPage, SnapshotDiff, SnapshotInfo
from dict_service.domain.validation import record_key
from dict_service.infrastructure.hive_compat import patch_hive_client

TYPE_MAP = {
    FieldType.STRING: StringType,
    FieldType.INT: IntegerType,
    FieldType.LONG: LongType,
    FieldType.FLOAT: FloatType,
    FieldType.DOUBLE: DoubleType,
    FieldType.BOOLEAN: BooleanType,
    FieldType.DATE: DateType,
    FieldType.TIMESTAMP: TimestampType,
}

ARROW_MAP = {
    FieldType.STRING: pa.string(),
    FieldType.INT: pa.int32(),
    FieldType.LONG: pa.int64(),
    FieldType.FLOAT: pa.float32(),
    FieldType.DOUBLE: pa.float64(),
    FieldType.BOOLEAN: pa.bool_(),
    FieldType.DATE: pa.date32(),
    FieldType.TIMESTAMP: pa.timestamp("us"),
}

REVERSE_TYPE = {
    "StringType": FieldType.STRING,
    "IntegerType": FieldType.INT,
    "LongType": FieldType.LONG,
    "FloatType": FieldType.FLOAT,
    "DoubleType": FieldType.DOUBLE,
    "BooleanType": FieldType.BOOLEAN,
    "DateType": FieldType.DATE,
    "TimestampType": FieldType.TIMESTAMP,
}


def _ensure_bucket(settings: Settings) -> None:
    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key,
        region_name=settings.s3_region,
        config=Config(s3={"addressing_style": "path"}),
    )
    names = [bucket["Name"] for bucket in client.list_buckets().get("Buckets", [])]
    if settings.s3_bucket not in names:
        client.create_bucket(Bucket=settings.s3_bucket)


class IcebergDictionaryStore:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        patch_hive_client()
        _ensure_bucket(settings)
        self._catalog: Catalog = load_catalog(
            "hive",
            **{
                "type": "hive",
                "uri": settings.hive_uri,
                "warehouse": settings.warehouse_uri,
                "s3.endpoint": settings.s3_endpoint,
                "s3.access-key-id": settings.s3_access_key,
                "s3.secret-access-key": settings.s3_secret_key,
                "s3.region": settings.s3_region,
            },
        )
        try:
            self._catalog.create_namespace(settings.dict_namespace)
        except NamespaceAlreadyExistsError:
            pass

    def _ident(self, name: str) -> str:
        return f"{self._settings.dict_namespace}.{name}"

    def _load(self, name: str):
        try:
            return self._catalog.load_table(self._ident(name))
        except NoSuchTableError as exc:
            raise NotFoundError(f"Справочник {name} не найден") from exc

    def _to_dictionary(self, name: str, table) -> Dictionary:
        identifier_ids = set(table.schema().identifier_field_ids or [])
        fields = [
            FieldSchema(
                name=field.name,
                type=REVERSE_TYPE.get(type(field.field_type).__name__, FieldType.STRING),
                required=field.required,
                primary_key=field.field_id in identifier_ids,
                unique=field.field_id in identifier_ids,
                description=field.doc or "",
                field_id=field.field_id,
            )
            for field in table.schema().fields
        ]
        props = table.metadata.properties
        current = table.current_snapshot()
        count = None
        try:
            count = table.scan().to_arrow().num_rows
        except Exception:
            count = None
        return Dictionary(
            name=name,
            title=props.get("dict.title", name),
            description=props.get("dict.description", ""),
            fields=fields,
            location=table.location(),
            current_snapshot_id=current.snapshot_id if current else None,
            record_count=count,
        )

    def _schema(self, fields: list[FieldSchema]) -> Schema:
        nested = []
        identifier_ids = []
        for index, field in enumerate(fields, start=1):
            field_id = field.field_id or index
            nested.append(
                NestedField(
                    field_id,
                    field.name,
                    TYPE_MAP[field.type](),
                    required=field.required,
                    doc=field.description or None,
                )
            )
            if field.primary_key:
                identifier_ids.append(field_id)
        return Schema(*nested, identifier_field_ids=identifier_ids)

    def _arrow(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> pa.Table:
        arrays = {}
        schema_fields = []
        for field in dictionary.fields:
            schema_fields.append(pa.field(field.name, ARROW_MAP[field.type], nullable=not field.required))
            arrays[field.name] = [row.get(field.name) for row in rows]
        return pa.Table.from_pydict(arrays, schema=pa.schema(schema_fields))

    def _props(self, author: str, comment: str, operation: str) -> dict[str, str]:
        return {"author": author, "comment": comment, "dict.operation": operation}

    def list_dictionaries(self) -> list[Dictionary]:
        result = []
        for ident in self._catalog.list_tables(self._settings.dict_namespace):
            name = ident[-1] if isinstance(ident, tuple) else str(ident).split(".")[-1]
            result.append(self.get_dictionary(name))
        return sorted(result, key=lambda item: item.name)

    def get_dictionary(self, name: str) -> Dictionary:
        return self._to_dictionary(name, self._load(name))

    def create_dictionary(self, dictionary: Dictionary, *, author: str, comment: str) -> Dictionary:
        location = f"{self._settings.warehouse_uri.rstrip('/')}/{self._settings.dict_namespace}/{dictionary.name}"
        try:
            table = self._catalog.create_table(
                self._ident(dictionary.name),
                schema=self._schema(dictionary.fields),
                location=location,
                properties={
                    "dict.title": dictionary.title,
                    "dict.description": dictionary.description,
                    "format-version": "2",
                },
            )
        except TableAlreadyExistsError as exc:
            raise ConflictError(f"Справочник {dictionary.name} уже существует") from exc
        empty = self._arrow(dictionary, [])
        table.append(empty, snapshot_properties=self._props(author, comment, "create"))
        return self.get_dictionary(dictionary.name)

    def delete_dictionary(self, name: str) -> None:
        self._load(name)
        self._catalog.drop_table(self._ident(name))

    def update_schema(
        self,
        name: str,
        fields: list[FieldSchema],
        *,
        title: str | None,
        description: str | None,
        author: str,
        comment: str,
    ) -> Dictionary:
        table = self._load(name)
        current = {field.field_id: field for field in table.schema().fields}
        current_by_name = {field.name: field for field in table.schema().fields}
        with table.update_schema() as update:
            for field in fields:
                previous = current.get(field.field_id) if field.field_id else current_by_name.get(field.name)
                if previous is None:
                    update.add_column(field.name, TYPE_MAP[field.type](), field.description or None)
                    continue
                if previous.name != field.name:
                    update.rename_column(previous.name, field.name)
                if (previous.doc or "") != (field.description or ""):
                    update.update_column(field.name, doc=field.description or "")
                previous_type = REVERSE_TYPE.get(type(previous.field_type).__name__)
                if previous_type and previous_type != field.type:
                    update.update_column(field.name, field_type=TYPE_MAP[field.type]())
        table = self._load(name)
        with table.transaction() as txn:
            if title is not None:
                txn.set_properties({"dict.title": title})
            if description is not None:
                txn.set_properties({"dict.description": description})
        # Schema commits do not always create a data snapshot; record an empty append for audit.
        table = self._load(name)
        dictionary = self._to_dictionary(name, table)
        table.append(self._arrow(dictionary, []), snapshot_properties=self._props(author, comment, "schema"))
        return self.get_dictionary(name)

    def _rows(self, name: str, snapshot_id: int | None = None, as_of: datetime | None = None) -> list[dict[str, Any]]:
        table = self._load(name)
        resolved = snapshot_id
        if as_of is not None and resolved is None:
            snapshot = table.snapshot_as_of_timestamp(int(as_of.timestamp() * 1000))
            if snapshot is None:
                return []
            resolved = snapshot.snapshot_id
        arrow = table.scan(snapshot_id=resolved).to_arrow() if resolved else table.scan().to_arrow()
        rows = arrow.to_pylist()
        cleaned = []
        for row in rows:
            item = {}
            for key, value in row.items():
                if isinstance(value, datetime):
                    item[key] = value.isoformat()
                else:
                    item[key] = value
            cleaned.append(item)
        return cleaned

    def list_records(
        self,
        name: str,
        *,
        search: str | None,
        filters: dict[str, str],
        sort_by: str | None,
        sort_dir: str,
        page: int,
        page_size: int,
        snapshot_id: int | None = None,
        as_of: datetime | None = None,
    ) -> RecordPage:
        dictionary = self.get_dictionary(name)
        rows = self._rows(name, snapshot_id=snapshot_id, as_of=as_of)
        return apply_query(
            dictionary,
            rows,
            search=search,
            filters=filters,
            sort_by=sort_by,
            sort_dir=sort_dir,
            page=page,
            page_size=page_size,
        )

    def get_all_records(
        self,
        name: str,
        *,
        snapshot_id: int | None = None,
        as_of: datetime | None = None,
    ) -> list[dict[str, Any]]:
        self._load(name)
        return self._rows(name, snapshot_id=snapshot_id, as_of=as_of)

    def insert_record(self, name: str, record: dict[str, Any], *, author: str, comment: str) -> dict[str, Any]:
        table = self._load(name)
        dictionary = self._to_dictionary(name, table)
        table.append(self._arrow(dictionary, [record]), snapshot_properties=self._props(author, comment, "append"))
        return record

    def update_record(
        self,
        name: str,
        key: dict[str, Any],
        record: dict[str, Any],
        *,
        author: str,
        comment: str,
    ) -> dict[str, Any]:
        table = self._load(name)
        dictionary = self._to_dictionary(name, table)
        table.upsert(
            self._arrow(dictionary, [record]),
            snapshot_properties=self._props(author, comment, "overwrite"),
        )
        return record

    def delete_record(self, name: str, key: dict[str, Any], *, author: str, comment: str) -> None:
        table = self._load(name)
        dictionary = self._to_dictionary(name, table)
        clauses = []
        for field in dictionary.fields:
            if field.primary_key:
                value = key.get(field.name)
                if value is None:
                    raise ValidationError(f"Не задан ключ {field.name}")
                if field.type == FieldType.STRING:
                    clauses.append(f"{field.name} == '{value}'")
                else:
                    clauses.append(f"{field.name} == {value}")
        table.delete(" and ".join(clauses), snapshot_properties=self._props(author, comment, "delete"))

    def replace_records(self, name: str, records: list[dict[str, Any]], *, author: str, comment: str) -> int:
        table = self._load(name)
        dictionary = self._to_dictionary(name, table)
        table.overwrite(self._arrow(dictionary, records), snapshot_properties=self._props(author, comment, "overwrite"))
        return len(records)

    def append_records(self, name: str, records: list[dict[str, Any]], *, author: str, comment: str) -> int:
        table = self._load(name)
        dictionary = self._to_dictionary(name, table)
        table.append(self._arrow(dictionary, records), snapshot_properties=self._props(author, comment, "append"))
        return len(records)

    def list_snapshots(self, name: str) -> list[SnapshotInfo]:
        table = self._load(name)
        current = table.current_snapshot()
        current_id = current.snapshot_id if current else None
        result = []
        for snapshot in reversed(table.snapshots()):
            raw_summary = snapshot.summary
            if raw_summary is not None and hasattr(raw_summary, "model_dump"):
                summary = raw_summary.model_dump()
            else:
                summary = dict(raw_summary or {})
            additional = getattr(raw_summary, "_additional_properties", {}) if raw_summary is not None else {}
            result.append(
                SnapshotInfo(
                    snapshot_id=snapshot.snapshot_id,
                    parent_id=snapshot.parent_snapshot_id,
                    timestamp=datetime.fromtimestamp(snapshot.timestamp_ms / 1000, tz=UTC),
                    operation=str(getattr(raw_summary, "operation", "") or additional.get("dict.operation") or ""),
                    author=str(additional.get("author") or summary.get("author") or ""),
                    comment=str(additional.get("comment") or summary.get("comment") or ""),
                    summary={str(k): str(v) for k, v in {**summary, **additional}.items()},
                    is_current=snapshot.snapshot_id == current_id,
                )
            )
        return result

    def diff(self, name: str, left_id: int, right_id: int) -> SnapshotDiff:
        dictionary = self.get_dictionary(name)
        left_rows = self._rows(name, snapshot_id=left_id)
        right_rows = self._rows(name, snapshot_id=right_id)
        left = {record_key(dictionary, row): row for row in left_rows}
        right = {record_key(dictionary, row): row for row in right_rows}
        key_fields = [field.name for field in dictionary.fields if field.primary_key]
        changed = []
        for key in left.keys() & right.keys():
            if left[key] != right[key]:
                changed.append(
                    {
                        "key": {field: value for field, value in zip(key_fields, key, strict=False)},
                        "before": left[key],
                        "after": right[key],
                    }
                )
        return SnapshotDiff(
            added=[right[key] for key in right.keys() - left.keys()],
            removed=[left[key] for key in left.keys() - right.keys()],
            changed=changed,
            key_fields=key_fields,
        )

    def rollback(self, name: str, snapshot_id: int, *, author: str, comment: str) -> SnapshotInfo:
        table = self._load(name)
        table.manage_snapshots().rollback_to_snapshot(snapshot_id).commit()
        snapshots = self.list_snapshots(name)
        current = next(item for item in snapshots if item.is_current)
        current.author = author
        current.comment = comment
        return current
