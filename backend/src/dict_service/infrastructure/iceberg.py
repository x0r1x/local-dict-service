from __future__ import annotations

import json
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from typing import Any

import boto3
import pyarrow as pa
from botocore.client import Config
from botocore.exceptions import ClientError
from pyiceberg.catalog import load_catalog
from pyiceberg.exceptions import (
    CommitFailedException,
    NoSuchNamespaceError,
    NoSuchTableError,
    TableAlreadyExistsError,
    ValidationException,
)
from pyiceberg.expressions import AlwaysTrue, And, BooleanExpression, EqualTo, In, Or
from pyiceberg.schema import Schema
from pyiceberg.table import AssertRefSnapshotId
from pyiceberg.table.refs import MAIN_BRANCH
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
from dict_service.domain.errors import (
    CatalogConflictError,
    ConflictError,
    DuplicateKeyError,
    ForbiddenError,
    NotFoundError,
    PreconditionError,
    ValidationError,
)
from dict_service.domain.models import Dictionary, FieldSchema, FieldType, RecordPage, SnapshotDiff, SnapshotInfo
from dict_service.domain.validation import snapshot_row_key, validate_table_name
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

UNIQUE_PROP = "dict.unique-fields"

_ACCESS_DENIED_CODES = {
    "AccessDenied",
    "AccessDeniedException",
    "Forbidden",
    "UnauthorizedAccess",
    "403",
}
_ACCESS_DENIED_NAMES = {"MetaException", "ForbiddenException", "AccessDeniedException"}
_ACCESS_DENIED_TEXT = (
    "accessdenied",
    "access denied",
    "not authorized",
    "permission denied",
    "forbidden",
)


def _is_access_denied(exc: BaseException) -> bool:
    if isinstance(exc, PermissionError):
        return True
    if isinstance(exc, ClientError):
        error = exc.response.get("Error") or {}
        status = (exc.response.get("ResponseMetadata") or {}).get("HTTPStatusCode")
        if str(error.get("Code", "")) in _ACCESS_DENIED_CODES or status == 403:
            return True
    if exc.__class__.__name__ in _ACCESS_DENIED_NAMES:
        return True
    text = str(exc).lower()
    return any(token in text for token in _ACCESS_DENIED_TEXT)


def _forbidden_from(exc: BaseException, schema: str | None = None) -> ForbiddenError:
    if schema:
        return ForbiddenError(f"Схема {schema} недоступна. Выберите схему из списка разрешённых.")
    return ForbiddenError("Недостаточно прав на схему или префикс склада.")


def _ensure_bucket(settings: Settings) -> None:
    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key,
        region_name=settings.s3_region,
        config=Config(s3={"addressing_style": "path"}),
    )
    try:
        client.head_bucket(Bucket=settings.s3_bucket)
    except ClientError as exc:
        status = exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
        code = str(exc.response.get("Error", {}).get("Code", ""))
        # Prefix-scoped ListBucket denies HeadBucket even when the warehouse exists.
        if status == 403 or code in {"403", "AccessDenied", "Forbidden"}:
            return
        raise RuntimeError(f"Бакет склада {settings.s3_bucket} недоступен") from exc
    except Exception as exc:
        raise RuntimeError(f"Бакет склада {settings.s3_bucket} недоступен") from exc


def _summary_map(snapshot: Any) -> dict[str, str]:
    raw_summary = snapshot.summary
    if raw_summary is not None and hasattr(raw_summary, "model_dump"):
        summary = raw_summary.model_dump()
    else:
        summary = dict(raw_summary or {})
    additional = getattr(raw_summary, "_additional_properties", {}) if raw_summary is not None else {}
    merged = {**summary, **additional}
    return {str(key): str(value) for key, value in merged.items() if value is not None}


def _unique_names(fields: list[FieldSchema]) -> list[str]:
    return sorted(field.name for field in fields if field.unique and not field.primary_key)


def _is_service_snapshot(snapshot: Any) -> bool:
    return _summary_map(snapshot).get("dict.service") == "true"


def _visible_props(author: str, comment: str, operation: str, extra: dict[str, str] | None = None) -> dict[str, str]:
    props = {"author": author, "comment": comment, "dict.operation": operation, "dict.visible": "true"}
    if extra:
        props.update(extra)
    return props


def _or_all(predicates: list[BooleanExpression]) -> BooleanExpression:
    if len(predicates) == 1:
        return predicates[0]
    return Or(*predicates)


def _key_filter(dictionary: Dictionary, key: dict[str, Any]) -> BooleanExpression:
    predicates: list[BooleanExpression] = []
    for field in dictionary.fields:
        if not field.primary_key:
            continue
        value = key.get(field.name)
        if value is None:
            raise ValidationError(f"Не задан ключ {field.name}", code="missing_key", field=field.name)
        predicates.append(EqualTo(term=field.name, value=value))  # type: ignore[arg-type]
    if not predicates:
        raise ValidationError("У справочника нет первичного ключа", code="no_primary_key")
    if len(predicates) == 1:
        return predicates[0]
    return And(*predicates)


def _aware(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


class IcebergDictionaryStore:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._local = threading.local()
        patch_hive_client()
        _ensure_bucket(settings)
        self._open_catalog()

    @property
    def _catalog(self):
        # HiveCatalog keeps one Thrift socket and is not thread-safe. FastAPI runs
        # sync routes in a thread pool, so each thread gets its own catalog client.
        catalog = getattr(self._local, "catalog", None)
        if catalog is None:
            self._open_catalog()
            catalog = self._local.catalog
        return catalog

    def _open_catalog(self) -> None:
        settings = self._settings
        self._local.catalog = load_catalog(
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

    def _retry_catalog(self, action):
        last_error: Exception | None = None
        for attempt in range(3):
            try:
                return action()
            except Exception as exc:
                last_error = exc
                broken = (
                    "Transport not open" in str(exc)
                    or exc.__class__.__name__ == "TTransportException"
                    or (isinstance(exc, AttributeError) and ("recv" in str(exc) or "settimeout" in str(exc)))
                )
                if not broken:
                    raise
                self._open_catalog()
                if attempt == 2:
                    raise
        if last_error is not None:
            raise last_error
        raise RuntimeError("catalog retry failed")

    @contextmanager
    def _lock(self, name: str) -> Iterator[None]:
        del name
        yield

    @contextmanager
    def exclusive_write(self, name: str, expected_snapshot_id: int | None | str) -> Iterator[None]:
        if expected_snapshot_id == "absent":
            if self.get_dictionary(name).current_snapshot_id is not None:
                raise PreconditionError()
        elif expected_snapshot_id is not None:
            current = self.get_dictionary(name).current_snapshot_id
            if current != expected_snapshot_id:
                raise PreconditionError()
        yield

    def _disable_commit_retries(self, table: Any) -> None:
        # Верно, пока pyiceberg==0.12.0 хранит properties обычным dict.
        if type(table.metadata.properties) is not dict:
            raise RuntimeError("metadata.properties должен быть обычным dict")
        table.metadata.properties["commit.retry.num-retries"] = "0"

    def _assert_base_snapshot(self, txn: Any, table: Any) -> None:
        current = table.current_snapshot()
        snapshot_id = current.snapshot_id if current is not None else None
        txn._stage((), (AssertRefSnapshotId.model_validate({"ref": MAIN_BRANCH, "snapshot-id": snapshot_id}),))

    def _business_key_taken(self, name: str, dictionary: Dictionary, key: dict[str, Any]) -> bool:
        rows = self._rows(name, row_filter=_key_filter(dictionary, key))
        if dictionary.historized:
            return any(row.get("is_current") for row in rows)
        return bool(rows)

    def list_allowed_schemas(self) -> list[str]:
        names: list[str] = []
        try:
            idents = self._retry_catalog(lambda: self._catalog.list_namespaces())
        except Exception:
            return []
        for ident in idents:
            name = ident[0] if isinstance(ident, tuple) else str(ident)
            if name not in names:
                names.append(name)
        return sorted(names)

    def require_schema(self, schema: str) -> str:
        schema = validate_table_name(schema)
        allowed = self.list_allowed_schemas()
        if not allowed:
            raise ForbiddenError("Нет разрешённых схем. Обратитесь к администратору системы.")
        if schema not in allowed:
            raise ForbiddenError(f"Схема {schema} недоступна. Выберите схему из списка разрешённых.")
        try:
            self._catalog.load_namespace_properties(schema)
        except Exception as exc:
            raise ForbiddenError(f"Схема {schema} недоступна. Выберите схему из списка разрешённых.") from exc
        return schema

    def _ident(self, name: str, schema: str | None = None) -> str:
        if schema:
            return f"{schema}.{name}"
        found_schema, _table = self._find_table(name)
        return f"{found_schema}.{name}"

    def _is_dictionary_table(self, table) -> bool:
        return any(str(key).startswith("dict.") for key in table.metadata.properties)

    def _schema_of(self, table) -> str:
        props = table.metadata.properties
        stored = props.get("dict.schema")
        if stored:
            return stored
        ident = table.name()
        if isinstance(ident, tuple) and len(ident) >= 2:
            return str(ident[-2])
        return ""

    def _find_table(self, name: str):
        matches: list[tuple[str, object]] = []
        for schema in self.list_allowed_schemas():
            try:
                table = self._retry_catalog(lambda schema=schema: self._catalog.load_table(f"{schema}.{name}"))
            except (NoSuchTableError, NoSuchNamespaceError):
                continue
            except Exception as exc:
                if _is_access_denied(exc):
                    raise _forbidden_from(exc, schema) from exc
                raise
            if not self._is_dictionary_table(table):
                continue
            matches.append((self._schema_of(table) or schema, table))
        if not matches:
            raise NotFoundError(f"Справочник {name} не найден")
        if len(matches) > 1:
            raise ConflictError(f"Справочник {name} уже существует")
        return matches[0]

    def _load(self, name: str):
        _schema, table = self._find_table(name)
        return table

    def _write(self, action, *, catalog_conflict: bool = False):
        try:
            return self._retry_catalog(action)
        except (CommitFailedException, ValidationException) as exc:
            if catalog_conflict:
                raise CatalogConflictError("Конфликт параллельной записи в таблицу Iceberg") from exc
            raise ConflictError("Конфликт параллельной записи в таблицу Iceberg") from exc
        except ForbiddenError:
            raise
        except Exception as exc:
            if _is_access_denied(exc):
                raise _forbidden_from(exc) from exc
            raise

    def _unique_from_props(self, table) -> set[str]:
        raw = table.metadata.properties.get(UNIQUE_PROP, "[]")
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            return set()
        if not isinstance(parsed, list):
            return set()
        return {str(item) for item in parsed}

    def _record_count(self, table, *, historized: bool = False) -> int | None:
        current = table.current_snapshot()
        if current is None:
            return 0
        if historized:
            try:
                rows = table.scan().to_arrow().to_pylist()
            except Exception as exc:
                if _is_access_denied(exc):
                    raise _forbidden_from(exc) from exc
                raise
            return sum(1 for row in rows if row.get("is_current") and not row.get("deleted_flg"))
        summary = _summary_map(current)
        raw = summary.get("total-records") or summary.get("total_records")
        if raw is None:
            return None
        try:
            return int(raw)
        except ValueError:
            return None

    def _to_dictionary(self, name: str, table) -> Dictionary:
        identifier_ids = set(table.schema().identifier_field_ids or [])
        unique_names = self._unique_from_props(table)
        props = table.metadata.properties
        historized = props.get("dict.historized") == "true"
        valid_from = props.get("dict.valid-from", "valid_from_dttm")
        valid_to = props.get("dict.valid-to", "valid_to_dttm")
        business_keys = set(json.loads(props.get("dict.business-key", "[]")))
        system_names = {valid_from, valid_to, "is_current", "deleted_flg", "changed_by", "change_comment"}
        fields = []
        for field in table.schema().fields:
            business_pk = field.name in business_keys if business_keys else field.field_id in identifier_ids
            fields.append(
                FieldSchema(
                    name=field.name,
                    type=REVERSE_TYPE.get(type(field.field_type).__name__, FieldType.STRING),
                    required=field.required,
                    primary_key=business_pk,
                    unique=business_pk or field.name in unique_names,
                    description=field.doc or "",
                    field_id=field.field_id,
                    system=historized and field.name in system_names,
                )
            )
        current = table.current_snapshot()
        schema = self._schema_of(table)
        return Dictionary(
            name=name,
            title=props.get("dict.title", name),
            description=props.get("dict.description", ""),
            fields=fields,
            location=table.location(),
            current_snapshot_id=current.snapshot_id if current else None,
            record_count=self._record_count(table, historized=historized),
            historized=historized,
            valid_from_column=valid_from,
            valid_to_column=valid_to,
            schema=schema,
            qualified_name=f"{schema}.{name}" if schema else name,
        )

    def _schema(self, fields: list[FieldSchema], valid_from_column: str | None = None) -> Schema:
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
            if field.primary_key or (valid_from_column is not None and field.name == valid_from_column):
                identifier_ids.append(field_id)
        return Schema(*nested, identifier_field_ids=identifier_ids)

    def _arrow(self, dictionary: Dictionary, rows: list[dict[str, Any]]) -> pa.Table:
        arrays = {}
        schema_fields = []
        for field in dictionary.fields:
            schema_fields.append(pa.field(field.name, ARROW_MAP[field.type], nullable=not field.required))
            values = []
            for row in rows:
                value = row.get(field.name)
                if field.type == FieldType.TIMESTAMP and isinstance(value, str):
                    value = datetime.fromisoformat(value)
                elif field.type == FieldType.DATE and isinstance(value, str):
                    value = datetime.fromisoformat(value).date()
                values.append(value)
            arrays[field.name] = values
        return pa.Table.from_pydict(arrays, schema=pa.schema(schema_fields))

    def _props(self, author: str, comment: str, operation: str) -> dict[str, str]:
        return {"author": author, "comment": comment, "dict.operation": operation}

    def _table_properties(self, dictionary: Dictionary) -> dict[str, str]:
        return {
            "dict.title": dictionary.title,
            "dict.description": dictionary.description,
            UNIQUE_PROP: json.dumps(_unique_names(dictionary.fields)),
            "dict.historized": "true" if dictionary.historized else "false",
            "dict.valid-from": dictionary.valid_from_column,
            "dict.valid-to": dictionary.valid_to_column,
            "dict.business-key": json.dumps([field.name for field in dictionary.fields if field.primary_key]),
            "dict.schema": dictionary.schema,
            "format-version": "2",
        }

    def list_dictionaries(self) -> list[Dictionary]:
        result = []
        seen: set[str] = set()
        for schema in self.list_allowed_schemas():
            try:
                tables = self._retry_catalog(lambda schema=schema: self._catalog.list_tables(schema))
            except Exception as exc:
                if _is_access_denied(exc):
                    raise _forbidden_from(exc, schema) from exc
                raise
            for ident in tables:
                name = ident[-1] if isinstance(ident, tuple) else str(ident).split(".")[-1]
                if name in seen:
                    continue
                try:
                    table = self._retry_catalog(lambda schema=schema, name=name: self._catalog.load_table(f"{schema}.{name}"))
                except NoSuchTableError:
                    continue
                except Exception as exc:
                    if _is_access_denied(exc):
                        raise _forbidden_from(exc, schema) from exc
                    raise
                if not self._is_dictionary_table(table):
                    continue
                seen.add(name)
                dictionary = self._to_dictionary(name, table)
                if not dictionary.schema:
                    dictionary.schema = schema
                    dictionary.qualified_name = f"{schema}.{name}"
                result.append(dictionary)
        return sorted(result, key=lambda item: item.name)

    def get_dictionary(self, name: str) -> Dictionary:
        schema, table = self._find_table(name)
        dictionary = self._to_dictionary(name, table)
        if not dictionary.schema:
            dictionary.schema = schema
            dictionary.qualified_name = f"{schema}.{name}"
        return dictionary

    def create_dictionary(self, dictionary: Dictionary, *, author: str, comment: str) -> Dictionary:
        schema = self.require_schema(dictionary.schema)
        dictionary.schema = schema
        dictionary.qualified_name = f"{schema}.{dictionary.name}"
        try:
            self.get_dictionary(dictionary.name)
        except NotFoundError:
            pass
        else:
            raise ConflictError(f"Справочник {dictionary.name} уже существует")
        props = self._catalog.load_namespace_properties(schema)
        database_location = str(props.get("location") or props.get("LOCATION") or "").rstrip("/")
        if not database_location:
            raise ForbiddenError(f"Схема {schema} недоступна. Выберите схему из списка разрешённых.")
        location = f"{database_location}/{dictionary.name}"
        ident = f"{schema}.{dictionary.name}"
        valid_from = dictionary.valid_from_column if dictionary.historized else None

        def create() -> None:
            try:
                table = self._catalog.create_table(
                    ident,
                    schema=self._schema(dictionary.fields, valid_from),
                    location=location,
                    properties=self._table_properties(dictionary),
                )
            except TableAlreadyExistsError:
                table = self._catalog.load_table(ident)
                if table.current_snapshot() is not None:
                    raise
            except ForbiddenError:
                raise
            except Exception as exc:
                if "Transport not open" in str(exc) or exc.__class__.__name__ == "TTransportException":
                    raise
                refused = isinstance(exc, PermissionError) or exc.__class__.__name__ in {
                    "MetaException",
                    "NoSuchNamespaceError",
                }
                text = str(exc).lower()
                if refused or "denied" in text or "permission" in text or "not authorized" in text or "forbidden" in text:
                    raise ForbiddenError(f"Схема {schema} недоступна. Выберите схему из списка разрешённых.") from exc
                raise
            if table.current_snapshot() is None:
                empty = self._arrow(dictionary, [])
                try:
                    table.append(empty, snapshot_properties=self._props(author, comment, "create"))
                except CommitFailedException as exc:
                    raise ConflictError("Конфликт параллельной записи в таблицу Iceberg") from exc
                except Exception as exc:
                    if _is_access_denied(exc):
                        raise _forbidden_from(exc, schema) from exc
                    raise

        try:
            self._retry_catalog(create)
        except TableAlreadyExistsError as exc:
            raise ConflictError(f"Справочник {dictionary.name} уже существует") from exc
        except ForbiddenError:
            raise
        except Exception as exc:
            if "Transport not open" not in str(exc) and exc.__class__.__name__ != "TTransportException":
                raise
            self._open_catalog()
            try:
                recovered = self.get_dictionary(dictionary.name)
            except NotFoundError:
                raise exc from None
            if recovered.current_snapshot_id is None:
                raise exc
            return recovered
        return self.get_dictionary(dictionary.name)

    def _purge_location(self, name: str, location: str) -> None:
        # PyIceberg 0.12.0 HiveCatalog.purge_table is not implemented, so drop metadata and delete the table prefix.
        without_scheme = location.split("://", 1)[-1]
        bucket, _, prefix = without_scheme.partition("/")
        normalized = prefix.strip("/")
        if bucket != self._settings.s3_bucket or not normalized or ".." in normalized.split("/"):
            raise ValidationError(
                "Отказ очищать объекты вне префикса таблицы",
                details={"location": location, "name": name},
                code="purge_prefix",
            )
        client = boto3.client(
            "s3",
            endpoint_url=self._settings.s3_endpoint,
            aws_access_key_id=self._settings.s3_access_key,
            aws_secret_access_key=self._settings.s3_secret_key,
            region_name=self._settings.s3_region,
            config=Config(s3={"addressing_style": "path"}),
        )
        paginator = client.get_paginator("list_objects_v2")
        object_prefix = normalized + "/"
        for page in paginator.paginate(Bucket=bucket, Prefix=object_prefix):
            objects = [{"Key": item["Key"]} for item in page.get("Contents", [])]
            if not objects:
                continue
            result = client.delete_objects(Bucket=bucket, Delete={"Objects": objects})
            errors = result.get("Errors") or []
            if errors:
                raise ConflictError(
                    "Не удалось удалить объекты таблицы в MinIO",
                    details={"errors": errors},
                    errors=[
                        {
                            "field": None,
                            "code": "storage_delete_failed",
                            "msg": "Не удалось удалить объекты таблицы в MinIO",
                        }
                    ],
                )
        leftover = client.list_objects_v2(Bucket=bucket, Prefix=object_prefix, MaxKeys=1)
        if leftover.get("KeyCount"):
            raise ConflictError("После удаления в MinIO остались объекты таблицы")

    def delete_dictionary(self, name: str) -> None:
        with self._lock(name):
            schema, table = self._find_table(name)
            location = table.location()
            try:
                self._retry_catalog(lambda: self._catalog.drop_table(f"{schema}.{name}"))
            except Exception as exc:
                if _is_access_denied(exc):
                    raise _forbidden_from(exc, schema) from exc
                raise
            try:
                self._purge_location(name, location)
            except ConflictError:
                raise
            except Exception as exc:
                if _is_access_denied(exc):
                    raise ConflictError("Не удалось очистить объекты таблицы в MinIO") from exc
                raise

    def _schema_matches(self, actual: list[FieldSchema], expected: list[FieldSchema]) -> bool:
        if len(actual) != len(expected):
            return False
        actual_by_name = {field.name: field for field in actual}
        for field in expected:
            current = actual_by_name.get(field.name)
            if current is None:
                return False
            if (
                current.type != field.type
                or current.required != field.required
                or current.primary_key != field.primary_key
                or current.unique != field.unique
                or current.description != field.description
            ):
                return False
        return True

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
        with self._lock(name):
            table = self._load(name)
            current_fields = list(table.schema().fields)
            current_by_id = {field.field_id: field for field in current_fields}
            current_by_name = {field.name: field for field in current_fields}

            def previous_field(field: FieldSchema):
                if field.field_id is not None and field.field_id in current_by_id:
                    return current_by_id[field.field_id]
                return current_by_name.get(field.name)

            matched_ids: set[int] = set()
            for field in fields:
                previous = previous_field(field)
                if previous is not None:
                    matched_ids.add(previous.field_id)
            requested_pk = [field.name for field in fields if field.primary_key]
            current_pk_ids = set(table.schema().identifier_field_ids or [])
            dropping_identifier = any(
                field.field_id in current_pk_ids and field.field_id not in matched_ids for field in current_fields
            )
            dictionary = self._to_dictionary(name, table)
            current_pk = [field.name for field in dictionary.fields if field.primary_key]
            if dropping_identifier or current_pk != requested_pk:
                rows = self._rows(name)
                keys = [tuple(row.get(field_name) for field_name in requested_pk) for row in rows]
                if any(any(part is None for part in key) for key in keys) or len(keys) != len(set(keys)):
                    raise ValidationError(
                        "Новый первичный ключ должен быть заполнен и уникален в текущих данных",
                        code="invalid_new_primary_key",
                    )
            for field in fields:
                previous = previous_field(field)
                if previous is not None and field.required and not previous.required:
                    try:
                        scanned = table.scan(selected_fields=(previous.name,)).to_arrow()
                    except Exception as exc:
                        if _is_access_denied(exc):
                            raise _forbidden_from(exc) from exc
                        raise
                    if scanned[previous.name].null_count:
                        raise ValidationError(
                            f"Поле {field.name} содержит пустые значения",
                            code="schema_required",
                            field=field.name,
                        )

            identifier_fields = list(requested_pk)
            if dictionary.historized and dictionary.valid_from_column not in identifier_fields:
                identifier_fields.append(dictionary.valid_from_column)
            props = {
                UNIQUE_PROP: json.dumps(_unique_names(fields)),
                "dict.business-key": json.dumps(requested_pk),
            }
            if title is not None:
                props["dict.title"] = title
            if description is not None:
                props["dict.description"] = description

            def apply_schema(update) -> None:
                for field in fields:
                    previous = previous_field(field)
                    if previous is None:
                        update.add_column(field.name, TYPE_MAP[field.type](), field.description or None)
                        continue
                    # Updates address the current schema name; rename happens after them.
                    if (previous.doc or "") != (field.description or ""):
                        update.update_column(previous.name, doc=field.description or "")
                    previous_type = REVERSE_TYPE.get(type(previous.field_type).__name__)
                    if previous_type and previous_type != field.type:
                        update.update_column(previous.name, field_type=TYPE_MAP[field.type]())
                    if previous.required and not field.required:
                        update.make_column_optional(previous.name)
                    if not previous.required and field.required:
                        update.update_column(previous.name, required=True)
                    if previous.name != field.name:
                        update.rename_column(previous.name, field.name)
                update.set_identifier_fields(*identifier_fields)
                for field in current_fields:
                    if field.field_id not in matched_ids:
                        update.delete_column(field.name)

            def commit() -> None:
                with table.transaction() as txn:
                    with txn.update_schema(allow_incompatible_changes=True) as update:
                        apply_schema(update)
                    txn.set_properties(props)
                    staged = self._to_dictionary(name, table)
                    staged.fields = fields
                    txn.append(
                        self._arrow(staged, []),
                        snapshot_properties=_visible_props(author, comment, "schema"),
                    )

            self._write(commit)
            committed = self.get_dictionary(name)
            if not self._schema_matches(committed.fields, fields):
                raise ValidationError(
                    "Схема после commit не совпала с запрошенной",
                    details={
                        "requested": [field.name for field in fields],
                        "actual": [field.name for field in committed.fields],
                    },
                    code="schema_commit_mismatch",
                )
            return committed

    def _rows(
        self,
        name: str,
        snapshot_id: int | None = None,
        as_of: datetime | None = None,
        row_filter: BooleanExpression | None = None,
        stringify: bool = True,
    ) -> list[dict[str, Any]]:
        table = self._load(name)
        resolved = snapshot_id
        if resolved is not None:
            try:
                snapshot = table.snapshot_by_id(resolved)
            except Exception as exc:
                if _is_access_denied(exc):
                    raise _forbidden_from(exc) from exc
                raise
            if snapshot is None or _is_service_snapshot(snapshot):
                raise NotFoundError("Снимок не найден")
        if as_of is not None and resolved is None:
            try:
                snapshot = table.snapshot_as_of_timestamp(int(_aware(as_of).timestamp() * 1000))
            except Exception as exc:
                if _is_access_denied(exc):
                    raise _forbidden_from(exc) from exc
                raise
            if snapshot is None:
                return []
            if _is_service_snapshot(snapshot):
                resolved = self._user_snapshot_as_of(table, as_of)
                if resolved is None:
                    raise NotFoundError("Снимок не найден")
            else:
                resolved = snapshot.snapshot_id
        scan_kwargs: dict[str, Any] = {}
        if resolved:
            scan_kwargs["snapshot_id"] = resolved
        if row_filter is not None:
            scan_kwargs["row_filter"] = row_filter
        try:
            arrow = table.scan(**scan_kwargs).to_arrow()
        except Exception as exc:
            if _is_access_denied(exc):
                raise _forbidden_from(exc) from exc
            raise
        cleaned = []
        for row in arrow.to_pylist():
            item = {}
            for key, value in row.items():
                if stringify and isinstance(value, datetime):
                    item[key] = value.isoformat()
                elif stringify and hasattr(value, "isoformat") and not isinstance(value, str):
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
        # String filters stay in apply_query so matching remains case-insensitive.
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

    def find_records_for_write(
        self,
        name: str,
        *,
        keys: list[dict[str, Any]],
        unique_fields: list[str],
        candidates: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        dictionary = self.get_dictionary(name)
        predicates: list[BooleanExpression] = [_key_filter(dictionary, key) for key in keys]
        for field in unique_fields:
            values = [candidate.get(field) for candidate in candidates if candidate.get(field) is not None]
            if not values:
                continue
            unique_values = list(dict.fromkeys(values))
            if len(unique_values) == 1:
                predicates.append(EqualTo(term=field, value=unique_values[0]))  # type: ignore[arg-type]
            else:
                predicates.append(In(term=field, values=unique_values))  # type: ignore[arg-type]
        if not predicates:
            return []
        return self._rows(name, row_filter=_or_all(predicates))

    def current_records(self, name: str) -> list[dict[str, Any]]:
        dictionary = self.get_dictionary(name)
        if dictionary.historized:
            return self._rows(name, row_filter=EqualTo(term="is_current", value=True))  # type: ignore[arg-type]
        return self._rows(name)

    def get_record(self, name: str, key: dict[str, Any]) -> dict[str, Any]:
        dictionary = self.get_dictionary(name)
        rows = self._rows(name, row_filter=_key_filter(dictionary, key))
        if not rows:
            raise NotFoundError("Запись не найдена")
        return rows[0]

    def _assert_single_key(self, name: str, dictionary: Dictionary, key: dict[str, Any]) -> None:
        rows = self._rows(name, row_filter=_key_filter(dictionary, key))
        if len(rows) != 1:
            raise ConflictError("Первичный ключ перестал быть уникальным после записи")

    def insert_record(self, name: str, record: dict[str, Any], *, author: str, comment: str) -> dict[str, Any]:
        with self._lock(name):
            table = self._load(name)
            dictionary = self._to_dictionary(name, table)
            key = {field.name: record.get(field.name) for field in dictionary.fields if field.primary_key}
            if self._business_key_taken(name, dictionary, key):
                raise DuplicateKeyError("Запись с таким первичным ключом уже существует")
            visible = _visible_props(author, comment, "append")

            def commit() -> None:
                with table.transaction() as txn:
                    txn.append(self._arrow(dictionary, [record]), snapshot_properties=visible)

            self._write(commit)
            self._assert_single_key(name, dictionary, key)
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
        with self._lock(name):
            table = self._load(name)
            dictionary = self._to_dictionary(name, table)
            predicate = _key_filter(dictionary, key)
            if not self._rows(name, row_filter=predicate):
                raise NotFoundError("Запись не найдена")
            visible = _visible_props(author, comment, "overwrite")

            def commit() -> None:
                with table.transaction() as txn:
                    txn.delete(predicate, snapshot_properties={"dict.service": "true"})
                    txn.append(self._arrow(dictionary, [record]), snapshot_properties=visible)

            self._write(commit, catalog_conflict=True)
            return record

    def delete_record(self, name: str, key: dict[str, Any], *, author: str, comment: str) -> None:
        with self._lock(name):
            table = self._load(name)
            dictionary = self._to_dictionary(name, table)
            predicate = _key_filter(dictionary, key)
            if not self._rows(name, row_filter=predicate):
                raise NotFoundError("Запись не найдена")
            self._write(
                lambda: table.delete(predicate, snapshot_properties=_visible_props(author, comment, "delete")),
                catalog_conflict=True,
            )
            if self._rows(name, row_filter=predicate):
                raise ConflictError("Запись не была удалена")

    def apply_changeset(self, name: str, change_set: object, *, author: str, comment: str) -> int:
        from dict_service.domain.scd.base import ChangeSet

        if not isinstance(change_set, ChangeSet):
            raise ValidationError("Некорректный план изменения", code="invalid_change_plan")
        with self._lock(name):
            dictionary = self.get_dictionary(name)
            table = self._load(name)
            steps = self._changeset_steps(dictionary, change_set)
            if not steps:
                return 0
            visible = _visible_props(author, comment, "overwrite")

            def commit() -> None:
                with table.transaction() as txn:
                    last = len(steps) - 1
                    for index, (kind, payload) in enumerate(steps):
                        props = visible if index == last else {"dict.service": "true"}
                        if kind == "delete":
                            txn.delete(payload, snapshot_properties=props)
                        else:
                            txn.append(self._arrow(dictionary, payload), snapshot_properties=props)  # type: ignore[arg-type]

            insert_only = (
                change_set.replace_all is None
                and not change_set.updates
                and not change_set.deletes
                and bool(change_set.inserts)
            )
            if insert_only:
                self._commit_insert(name, dictionary, change_set.inserts, author, comment)
            else:
                self._write(commit, catalog_conflict=True)
            return len(change_set.inserts) + len(change_set.updates) + len(change_set.deletes)

    def _commit_insert(
        self,
        name: str,
        dictionary: Dictionary,
        records: list[dict[str, Any]],
        author: str,
        comment: str,
    ) -> None:
        visible = _visible_props(author, comment, "overwrite")
        last_error: Exception | None = None
        for _ in range(3):
            table = self._load(name)
            self._disable_commit_retries(table)
            for record in records:
                key = {field.name: record.get(field.name) for field in dictionary.fields if field.primary_key}
                if self._business_key_taken(name, dictionary, key):
                    raise DuplicateKeyError("Запись с таким первичным ключом уже существует")

            def commit(table=table) -> None:
                with table.transaction() as txn:
                    self._assert_base_snapshot(txn, table)
                    txn.append(self._arrow(dictionary, records), snapshot_properties=visible)

            try:
                self._write(commit, catalog_conflict=True)
                return
            except CatalogConflictError as exc:
                last_error = exc
                for record in records:
                    key = {field.name: record.get(field.name) for field in dictionary.fields if field.primary_key}
                    if self._business_key_taken(name, dictionary, key):
                        raise DuplicateKeyError("Запись с таким первичным ключом уже существует") from exc
        raise ConflictError("Конфликт параллельной записи в таблицу Iceberg") from last_error

    def _changeset_steps(
        self, dictionary: Dictionary, change_set: object
    ) -> list[tuple[str, BooleanExpression | list[dict[str, Any]]]]:
        from dict_service.domain.scd.base import ChangeSet

        assert isinstance(change_set, ChangeSet)
        steps: list[tuple[str, BooleanExpression | list[dict[str, Any]]]] = []
        if change_set.replace_all is not None:
            steps.append(("delete", AlwaysTrue()))
            steps.append(("append", list(change_set.replace_all)))
            return steps
        delete_rows = [*change_set.deletes, *change_set.updates]
        if delete_rows:
            steps.append(("delete", _or_all([self._row_delete_filter(dictionary, row) for row in delete_rows])))
        if dictionary.historized:
            appended = [*change_set.updates, *change_set.inserts]
            if appended:
                steps.append(("append", appended))
        else:
            if change_set.updates:
                steps.append(("append", list(change_set.updates)))
            if change_set.inserts:
                steps.append(("append", list(change_set.inserts)))
        return steps

    def _row_delete_filter(self, dictionary: Dictionary, row: dict[str, Any]) -> BooleanExpression:
        predicate = _key_filter(dictionary, row)
        if not dictionary.historized:
            return predicate
        stamp = row.get(dictionary.valid_from_column)
        if isinstance(stamp, str):
            stamp = datetime.fromisoformat(stamp)
        return And(predicate, EqualTo(term=dictionary.valid_from_column, value=stamp))  # type: ignore[arg-type]

    def _physical_key(self, dictionary: Dictionary, row: dict[str, Any]) -> tuple[Any, ...]:
        key = tuple(row.get(field.name) for field in dictionary.fields if field.primary_key)
        if dictionary.historized:
            stamp = row.get(dictionary.valid_from_column)
            if isinstance(stamp, str):
                stamp = datetime.fromisoformat(stamp)
            if isinstance(stamp, datetime):
                stamp = stamp.isoformat(timespec="microseconds")
            return (*key, str(stamp))
        return key

    def replace_records(self, name: str, records: list[dict[str, Any]], *, author: str, comment: str) -> int:
        with self._lock(name):
            table = self._load(name)
            dictionary = self._to_dictionary(name, table)
            visible = _visible_props(author, comment, "overwrite")

            def commit() -> None:
                with table.transaction() as txn:
                    txn.delete(AlwaysTrue(), snapshot_properties={"dict.service": "true"})
                    txn.append(self._arrow(dictionary, records), snapshot_properties=visible)

            self._write(commit)
            return len(records)

    def append_records(self, name: str, records: list[dict[str, Any]], *, author: str, comment: str) -> int:
        with self._lock(name):
            table = self._load(name)
            dictionary = self._to_dictionary(name, table)
            self._write(
                lambda: table.append(
                    self._arrow(dictionary, records),
                    snapshot_properties=_visible_props(author, comment, "append"),
                )
            )
            return len(records)

    def list_snapshots(self, name: str) -> list[SnapshotInfo]:
        table = self._load(name)
        try:
            current = table.current_snapshot()
            snapshots = list(table.snapshots())
        except Exception as exc:
            if _is_access_denied(exc):
                raise _forbidden_from(exc) from exc
            raise
        current_id = current.snapshot_id if current else None
        result = []
        for snapshot in reversed(snapshots):
            summary = _summary_map(snapshot)
            if summary.get("dict.service") == "true":
                continue
            operation = summary.get("dict.operation") or summary.get("operation") or ""
            result.append(
                SnapshotInfo(
                    snapshot_id=snapshot.snapshot_id,
                    parent_id=snapshot.parent_snapshot_id,
                    timestamp=datetime.fromtimestamp(snapshot.timestamp_ms / 1000, tz=UTC),
                    operation=str(operation),
                    author=str(summary.get("author") or ""),
                    comment=str(summary.get("comment") or ""),
                    summary=summary,
                    is_current=snapshot.snapshot_id == current_id,
                )
            )
        return result

    def diff(self, name: str, left_id: int, right_id: int) -> SnapshotDiff:
        dictionary = self.get_dictionary(name)
        left_rows = self._rows(name, snapshot_id=left_id)
        right_rows = self._rows(name, snapshot_id=right_id)
        left = {snapshot_row_key(dictionary, row): row for row in left_rows}
        right = {snapshot_row_key(dictionary, row): row for row in right_rows}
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

    def _user_snapshot_as_of(self, table, as_of: datetime) -> int | None:
        limit = int(_aware(as_of).timestamp() * 1000)
        chosen = None
        for entry in table.metadata.snapshot_log:
            if entry.timestamp_ms > limit:
                continue
            try:
                snapshot = table.snapshot_by_id(entry.snapshot_id)
            except Exception as exc:
                if _is_access_denied(exc):
                    raise _forbidden_from(exc) from exc
                raise
            if snapshot is not None and not _is_service_snapshot(snapshot):
                chosen = snapshot.snapshot_id
        return chosen

    def _target_schema(self, table, snapshot) -> Schema:
        schema_id = snapshot.schema_id
        if schema_id is None:
            return table.schema()
        schemas = table.schemas()
        target = schemas.get(schema_id)
        if target is None:
            raise ConflictError("Схему целевого снимка нельзя восстановить")
        return target

    def _align_schema(self, update, current: Schema, target: Schema) -> None:
        current_by_id = {field.field_id: field for field in current.fields}
        target_by_id = {field.field_id: field for field in target.fields}
        for field in target.fields:
            if field.field_id not in current_by_id:
                update.add_column(field.name, field.field_type, field.doc, required=field.required)
        for field_id, wanted in target_by_id.items():
            previous = current_by_id.get(field_id)
            if previous is None:
                continue
            if (previous.doc or "") != (wanted.doc or ""):
                update.update_column(previous.name, doc=wanted.doc or "")
            if previous.field_type != wanted.field_type:
                update.update_column(previous.name, field_type=wanted.field_type)
            if previous.required and not wanted.required:
                update.make_column_optional(previous.name)
            if not previous.required and wanted.required:
                update.update_column(previous.name, required=True)
            if previous.name != wanted.name:
                update.rename_column(previous.name, wanted.name)
        for field in current.fields:
            if field.field_id not in target_by_id:
                update.delete_column(field.name)
        identifier_names = [field.name for field in target.fields if field.field_id in set(target.identifier_field_ids or [])]
        if identifier_names:
            update.set_identifier_fields(*identifier_names)

    def _arrow_schema(self, schema: Schema, rows: list[dict[str, Any]]) -> pa.Table:
        arrays = {}
        schema_fields = []
        for field in schema.fields:
            iceberg_type = type(field.field_type).__name__
            field_type = REVERSE_TYPE.get(iceberg_type, FieldType.STRING)
            schema_fields.append(pa.field(field.name, ARROW_MAP[field_type], nullable=not field.required))
            values = []
            for row in rows:
                value = row.get(field.name)
                if field_type == FieldType.TIMESTAMP and isinstance(value, str):
                    value = datetime.fromisoformat(value)
                elif field_type == FieldType.DATE and isinstance(value, str):
                    value = datetime.fromisoformat(value).date()
                values.append(value)
            arrays[field.name] = values
        return pa.Table.from_pydict(arrays, schema=pa.schema(schema_fields))

    def rollback(self, name: str, snapshot_id: int, *, author: str, comment: str) -> SnapshotInfo:
        with self._lock(name):
            table = self._load(name)
            try:
                snapshot = table.snapshot_by_id(snapshot_id)
            except Exception as exc:
                if _is_access_denied(exc):
                    raise _forbidden_from(exc) from exc
                raise
            if snapshot is None or _is_service_snapshot(snapshot):
                raise NotFoundError("Снимок не найден")
            current = table.current_snapshot()
            if current is not None and current.snapshot_id == snapshot_id:
                raise ConflictError("Нельзя откатиться к текущему снимку")
            try:
                target_schema = self._target_schema(table, snapshot)
                restored = self._rows(name, snapshot_id=snapshot_id, stringify=False)
            except (NotFoundError, ConflictError, ForbiddenError):
                raise
            except Exception as exc:
                if _is_access_denied(exc):
                    raise _forbidden_from(exc) from exc
                raise ConflictError("Схему целевого снимка нельзя восстановить") from exc
            dictionary = self._to_dictionary(name, table)
            validity = {dictionary.valid_from_column, dictionary.valid_to_column}
            business_key = [
                field.name
                for field in target_schema.fields
                if field.field_id in set(target_schema.identifier_field_ids or []) and field.name not in validity
            ]
            if not business_key:
                business_key = [field.name for field in dictionary.fields if field.primary_key]
            visible = {
                "author": author,
                "comment": comment or f"rollback to {snapshot_id}",
                "dict.operation": "rollback",
                "dict.visible": "true",
                "target_snapshot_id": str(snapshot_id),
            }
            def commit() -> None:
                with table.transaction() as txn:
                    try:
                        with txn.update_schema(allow_incompatible_changes=True) as update:
                            self._align_schema(update, table.schema(), target_schema)
                        txn.set_properties({"dict.business-key": json.dumps(business_key)})
                    except CommitFailedException:
                        raise
                    except Exception as exc:
                        if _is_access_denied(exc):
                            raise
                        broken = (
                            "Transport not open" in str(exc)
                            or exc.__class__.__name__ == "TTransportException"
                            or (isinstance(exc, AttributeError) and ("recv" in str(exc) or "settimeout" in str(exc)))
                        )
                        if broken:
                            raise
                        raise ConflictError("Схему целевого снимка нельзя восстановить") from exc
                    txn.delete(AlwaysTrue(), snapshot_properties={"dict.service": "true"})
                    txn.append(self._arrow_schema(target_schema, restored), snapshot_properties=visible)

            self._write(commit)
            table = self._load(name)
            current = table.current_snapshot()
            if current is None:
                raise ConflictError("Откат не создал снимок")
            summary = _summary_map(current)
            return SnapshotInfo(
                snapshot_id=current.snapshot_id,
                parent_id=current.parent_snapshot_id,
                timestamp=datetime.fromtimestamp(current.timestamp_ms / 1000, tz=UTC),
                operation=str(summary.get("dict.operation") or summary.get("operation") or "rollback"),
                author=str(summary.get("author") or author),
                comment=str(summary.get("comment") or comment),
                summary=summary,
                is_current=True,
            )
