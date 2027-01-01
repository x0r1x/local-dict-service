import json
from datetime import date, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, File, Form, Header, Query, Request, Response, UploadFile

from dict_service.api.deps import get_principal, get_service, principal_payload, require
from dict_service.api.schemas import (
    BulkUpsertIn,
    DictionaryCreate,
    DictionaryOut,
    DiffOut,
    FieldOut,
    HistoryDayEnvelope,
    ImportPreviewOut,
    ImportValidationOut,
    MeOut,
    PublicConfigOut,
    RecordPageOut,
    RecordWrite,
    RollbackIn,
    SchemaUpdate,
    SnapshotOut,
)
from dict_service.application.services import DictionaryService
from dict_service.config import Settings, get_settings
from dict_service.domain.errors import (
    CatalogConflictError,
    ConflictError,
    NotFoundError,
    PreconditionError,
    PreconditionRequiredError,
    ValidationError,
)
from dict_service.domain.models import Dictionary, FieldSchema, Principal
from dict_service.domain.permissions import Permission
from dict_service.domain.record_etag import record_etag, record_etags_keys, record_etags_map
from dict_service.domain.scd.scd2.strategy import require_zoned_moment

router = APIRouter(prefix="/api/v1")


def _dictionary_etag(item: Dictionary) -> str:
    if item.current_snapshot_id is None:
        return "0"
    return str(item.current_snapshot_id)


def _snapshot_etag(item: Dictionary) -> str:
    return f'"{_dictionary_etag(item)}"'


def _parse_if_match(if_match: str | None) -> list[str]:
    if not if_match:
        raise PreconditionRequiredError("Требуется заголовок If-Match с ETag текущего снимка")
    raw = if_match.strip()
    if raw == "*":
        raise PreconditionError()
    tags: list[str] = []
    for part in raw.split(","):
        token = part.strip()
        if not token or token.startswith("W/") or token == "*":
            raise PreconditionError()
        if len(token) < 2 or token[0] != '"' or token[-1] != '"':
            raise PreconditionError()
        tags.append(token)
    if not tags:
        raise PreconditionError()
    return tags


def _require_match(
    service: DictionaryService, principal: Principal, name: str, if_match: str | None
) -> int | Literal["absent"]:
    tags = _parse_if_match(if_match)
    current = service.get_dictionary(principal, name)
    if _snapshot_etag(current) not in tags:
        raise PreconditionError()
    if current.current_snapshot_id is None:
        return "absent"
    return current.current_snapshot_id


def _require_record_match(
    service: DictionaryService,
    principal: Principal,
    name: str,
    if_match: str | None,
    key: dict[str, Any],
) -> int | Literal["absent"] | None:
    tags = _parse_if_match(if_match)
    current = service.get_dictionary(principal, name)
    snapshot = _snapshot_etag(current)
    record = None
    try:
        record = service.get_record(principal, name, key)
    except NotFoundError:
        record = None
    allowed = {snapshot}
    if record is not None:
        allowed.add(record_etag(record, current))
    if not any(tag in allowed for tag in tags):
        raise PreconditionError()
    if record is not None and record_etag(record, current) in tags:
        return None
    if current.current_snapshot_id is None:
        return "absent"
    return current.current_snapshot_id


def _retry_record_write(action):
    last: CatalogConflictError | None = None
    for _ in range(3):
        try:
            return action()
        except CatalogConflictError as exc:
            last = exc
    raise ConflictError("Конфликт параллельной записи в таблицу Iceberg") from last


async def _read_upload(file: UploadFile, limit: int) -> bytes:
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise ValidationError("Файл превышает допустимый размер", code="file_too_large")
    return content


def _parse_mapping(raw: str) -> dict[str, str]:
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValidationError("mapping должен быть JSON-объектом", code="invalid_mapping") from exc
    if not isinstance(parsed, dict) or not all(isinstance(key, str) and isinstance(value, str) for key, value in parsed.items()):
        raise ValidationError("mapping должен быть объектом строк", code="invalid_mapping")
    return parsed


def _fields(items) -> list[FieldSchema]:
    return [
        FieldSchema(
            name=item.name,
            type=item.type,
            required=item.required,
            primary_key=item.primary_key,
            unique=item.unique,
            description=item.description,
            field_id=item.field_id,
            system=item.system,
        )
        for item in items
    ]


def _dict_out(item: Dictionary) -> DictionaryOut:
    return DictionaryOut.model_validate(
        {
            "name": item.name,
            "schema": item.schema,
            "qualified_name": item.qualified_name or (f"{item.schema}.{item.name}" if item.schema else item.name),
            "title": item.title,
            "description": item.description,
            "fields": [
                FieldOut(
                    name=field.name,
                    type=field.type,
                    required=field.required,
                    primary_key=field.primary_key,
                    unique=field.unique,
                    description=field.description,
                    field_id=field.field_id,
                    system=field.system,
                )
                for field in item.fields
            ],
            "historized": item.historized,
            "valid_from_column": item.valid_from_column,
            "valid_to_column": item.valid_to_column,
            "location": item.location,
            "current_snapshot_id": str(item.current_snapshot_id) if item.current_snapshot_id is not None else None,
            "record_count": item.record_count,
        }
    )


@router.get("/health", summary="Liveness probe", tags=["system"])
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/ready", summary="Readiness probe", tags=["system"])
def ready(service: Annotated[DictionaryService, Depends(get_service)]) -> dict[str, str]:
    service.ping()
    return {"status": "ready"}


@router.get("/config", response_model=PublicConfigOut)
def public_config(settings: Annotated[Settings, Depends(get_settings)]) -> PublicConfigOut:
    return PublicConfigOut(
        keycloak_url=settings.keycloak_public_url,
        realm=settings.keycloak_realm,
        client_id=settings.keycloak_client_id,
        business_timezone=settings.business_timezone,
        environment=settings.app_environment,
        version="1.0.0",
        build=settings.app_build,
    )


@router.get("/me", response_model=MeOut)
def me(principal: Annotated[Principal, Depends(get_principal)]) -> dict[str, Any]:
    return principal_payload(principal)


@router.get("/schemas")
def list_schemas(
    principal: Annotated[Principal, Depends(require(Permission.DICT_CREATE))],
    service: Annotated[DictionaryService, Depends(get_service)],
) -> dict[str, list[dict[str, str]]]:
    return {"items": [{"name": name} for name in service.list_schemas(principal)]}


@router.get("/dictionaries", response_model=list[DictionaryOut])
def list_dictionaries(
    principal: Annotated[Principal, Depends(require(Permission.DICT_LIST))],
    service: Annotated[DictionaryService, Depends(get_service)],
) -> list[DictionaryOut]:
    return [_dict_out(item) for item in service.list_dictionaries(principal)]


@router.post("/dictionaries", response_model=DictionaryOut, status_code=201)
def create_dictionary(
    payload: DictionaryCreate,
    principal: Annotated[Principal, Depends(require(Permission.DICT_CREATE))],
    service: Annotated[DictionaryService, Depends(get_service)],
) -> DictionaryOut:
    created = service.create_dictionary(
        principal,
        name=payload.name,
        title=payload.title,
        description=payload.description,
        fields=_fields(payload.fields),
        comment=payload.comment,
        historized=payload.historized,
        validity_preset=payload.validity_preset,
        valid_from_column=payload.valid_from_column,
        valid_to_column=payload.valid_to_column,
        schema=payload.schema_name,
    )
    return _dict_out(created)


@router.get("/dictionaries/{name}", response_model=DictionaryOut)
def get_dictionary(
    name: str,
    principal: Annotated[Principal, Depends(require(Permission.DICT_READ))],
    service: Annotated[DictionaryService, Depends(get_service)],
    response: Response,
) -> DictionaryOut:
    item = service.get_dictionary(principal, name)
    response.headers["ETag"] = _snapshot_etag(item)
    return _dict_out(item)


@router.delete("/dictionaries/{name}", status_code=204)
def delete_dictionary(
    name: str,
    principal: Annotated[Principal, Depends(require(Permission.DICT_DELETE))],
    service: Annotated[DictionaryService, Depends(get_service)],
    if_match: Annotated[str | None, Header()] = None,
) -> None:
    expected = _require_match(service, principal, name, if_match)
    service.delete_dictionary(principal, name, expected)


@router.put("/dictionaries/{name}/schema", response_model=DictionaryOut)
def update_schema(
    name: str,
    payload: SchemaUpdate,
    principal: Annotated[Principal, Depends(require(Permission.DICT_SCHEMA))],
    service: Annotated[DictionaryService, Depends(get_service)],
    response: Response,
    if_match: Annotated[str | None, Header()] = None,
) -> DictionaryOut:
    expected = _require_match(service, principal, name, if_match)
    updated = service.update_schema(
        principal,
        name,
        fields=_fields(payload.fields),
        title=payload.title,
        description=payload.description,
        comment=payload.comment,
        expected_snapshot_id=expected,
    )
    response.headers["ETag"] = _snapshot_etag(updated)
    return _dict_out(updated)


@router.get("/dictionaries/{name}/records", response_model=RecordPageOut)
def list_records(
    name: str,
    principal: Annotated[Principal, Depends(require(Permission.DICT_READ))],
    service: Annotated[DictionaryService, Depends(get_service)],
    response: Response,
    search: str | None = None,
    sort_by: str | None = None,
    sort_dir: str = "asc",
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=500),
    snapshot_id: int | None = None,
    as_of: datetime | None = None,
    as_of_date: date | None = None,
    as_of_dttm: datetime | None = None,
    filter_field: str | None = None,
    filter_value: str | None = None,
) -> RecordPageOut:
    if snapshot_id is not None or as_of is not None:
        # History permission is enforced again in the service for time travel.
        service.list_snapshots(principal, name)
    filters = {filter_field: filter_value} if filter_field and filter_value is not None else {}
    page_data = service.list_records(
        principal,
        name,
        search=search,
        filters=filters,
        sort_by=sort_by,
        sort_dir=sort_dir,
        page=page,
        page_size=page_size,
        snapshot_id=snapshot_id,
        as_of=require_zoned_moment(as_of),
        as_of_date=as_of_date,
        as_of_dttm=require_zoned_moment(as_of_dttm),
    )
    dictionary = service.get_dictionary(principal, name)
    response.headers["ETag"] = _snapshot_etag(dictionary)
    return RecordPageOut(
        items=page_data.items,
        total=page_data.total,
        page=page_data.page,
        page_size=page_data.page_size,
        record_keys=record_etags_keys(dictionary, page_data.items),
        record_etags=record_etags_map(dictionary, page_data.items),
    )


@router.get(
    "/dictionaries/{name}/records/history",
    responses={
        200: {
            "description": (
                "При granularity=version или без параметра — массив плоских строк записи; "
                'при granularity=day — массив конвертов {"day","record"}.'
            ),
            "content": {
                "application/json": {
                    "schema": {
                        "oneOf": [
                            {
                                "type": "array",
                                "items": {"type": "object", "additionalProperties": True},
                            },
                            {
                                "type": "array",
                                "items": HistoryDayEnvelope.model_json_schema(),
                            },
                        ]
                    }
                }
            },
        }
    },
)
def record_history(
    name: str,
    request: Request,
    principal: Annotated[Principal, Depends(require(Permission.DICT_HISTORY))],
    service: Annotated[DictionaryService, Depends(get_service)],
    granularity: str = "version",
) -> list[dict[str, Any]]:
    key = {key: value for key, value in request.query_params.items() if key != "granularity"}
    return service.record_history(principal, name, key, granularity)


@router.delete("/dictionaries/{name}/records/purge", status_code=204)
def purge_record(
    name: str,
    payload: RecordWrite,
    principal: Annotated[Principal, Depends(require(Permission.DICT_DELETE))],
    service: Annotated[DictionaryService, Depends(get_service)],
    if_match: Annotated[str | None, Header()] = None,
) -> None:
    expected = _require_match(service, principal, name, if_match)
    service.purge_record(principal, name, payload.values, expected)


@router.get("/dictionaries/{name}/records/lookup")
def lookup_record(
    name: str,
    request: Request,
    principal: Annotated[Principal, Depends(require(Permission.DICT_READ))],
    service: Annotated[DictionaryService, Depends(get_service)],
    response: Response,
) -> dict[str, Any]:
    key = {key: value for key, value in request.query_params.items()}
    row = service.get_record(principal, name, key)
    response.headers["ETag"] = record_etag(row, service.get_dictionary(principal, name))
    return row


@router.post("/dictionaries/{name}/records/bulk", summary="Bulk upsert records")
def bulk_records(
    name: str,
    payload: BulkUpsertIn,
    principal: Annotated[Principal, Depends(require(Permission.DICT_WRITE_RECORDS))],
    service: Annotated[DictionaryService, Depends(get_service)],
    if_match: Annotated[str | None, Header()] = None,
) -> dict[str, int]:
    expected = _require_match(service, principal, name, if_match)
    count = service.bulk_upsert(principal, name, payload.items, payload.comment, expected)
    return {"upserted": count}


@router.post("/dictionaries/{name}/records", status_code=201)
def insert_record(
    name: str,
    payload: RecordWrite,
    principal: Annotated[Principal, Depends(require(Permission.DICT_WRITE_RECORDS))],
    service: Annotated[DictionaryService, Depends(get_service)],
    response: Response,
    if_match: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    del if_match
    saved = service.insert_record(
        principal, name, payload.values, payload.comment, None, require_zoned_moment(payload.effective_at)
    )
    current = service.get_record(principal, name, payload.values)
    response.headers["ETag"] = record_etag(current, service.get_dictionary(principal, name))
    return saved


@router.put("/dictionaries/{name}/records")
def update_record(
    name: str,
    payload: RecordWrite,
    principal: Annotated[Principal, Depends(require(Permission.DICT_WRITE_RECORDS))],
    service: Annotated[DictionaryService, Depends(get_service)],
    response: Response,
    if_match: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    def write() -> dict[str, Any]:
        expected = _require_record_match(service, principal, name, if_match, payload.values)
        return service.update_record(
            principal,
            name,
            payload.values,
            payload.values,
            payload.comment,
            expected,
            require_zoned_moment(payload.effective_at),
        )

    saved = _retry_record_write(write)
    current = service.get_record(principal, name, payload.values)
    response.headers["ETag"] = record_etag(current, service.get_dictionary(principal, name))
    return saved


@router.delete("/dictionaries/{name}/records", status_code=204)
def delete_record(
    name: str,
    payload: RecordWrite,
    principal: Annotated[Principal, Depends(require(Permission.DICT_WRITE_RECORDS))],
    service: Annotated[DictionaryService, Depends(get_service)],
    if_match: Annotated[str | None, Header()] = None,
) -> None:
    def write() -> None:
        expected = _require_record_match(service, principal, name, if_match, payload.values)
        service.delete_record(
            principal, name, payload.values, payload.comment, expected, require_zoned_moment(payload.effective_at)
        )

    _retry_record_write(write)


@router.post("/dictionaries/{name}/import/preview", response_model=ImportPreviewOut)
async def preview_import(
    name: str,
    principal: Annotated[Principal, Depends(require(Permission.DICT_IMPORT))],
    service: Annotated[DictionaryService, Depends(get_service)],
    settings: Annotated[Settings, Depends(get_settings)],
    file: UploadFile = File(...),
) -> ImportPreviewOut:
    content = await _read_upload(file, settings.max_upload_bytes)
    preview = service.preview_import(principal, name, file.filename or "upload.csv", content)
    return ImportPreviewOut(
        columns=preview.columns,
        rows=preview.rows,
        total_rows=preview.total_rows,
        suggested_mapping=preview.suggested_mapping,
    )


@router.post("/dictionaries/{name}/import/validate", response_model=ImportValidationOut)
async def validate_import(
    name: str,
    principal: Annotated[Principal, Depends(require(Permission.DICT_IMPORT))],
    service: Annotated[DictionaryService, Depends(get_service)],
    settings: Annotated[Settings, Depends(get_settings)],
    file: UploadFile = File(...),
    mapping: str = Form(...),
    mode: str = Form("append"),
) -> ImportValidationOut:
    content = await _read_upload(file, settings.max_upload_bytes)
    result = service.validate_import(
        principal, name, file.filename or "upload.csv", content, _parse_mapping(mapping), mode
    )
    return ImportValidationOut(
        valid=result.valid,
        errors=result.errors,
        accepted_rows=result.accepted_rows,
        rejected_rows=result.rejected_rows,
    )


@router.post("/dictionaries/{name}/import/commit", response_model=ImportValidationOut)
async def commit_import(
    name: str,
    principal: Annotated[Principal, Depends(require(Permission.DICT_IMPORT))],
    service: Annotated[DictionaryService, Depends(get_service)],
    settings: Annotated[Settings, Depends(get_settings)],
    file: UploadFile = File(...),
    mapping: str = Form(...),
    mode: str = Form("append"),
    comment: str = Form(""),
    effective_at: str = Form(""),
    if_match: Annotated[str | None, Header()] = None,
) -> ImportValidationOut:
    expected = _require_match(service, principal, name, if_match)
    content = await _read_upload(file, settings.max_upload_bytes)
    result = service.commit_import(
        principal,
        name,
        file.filename or "upload.csv",
        content,
        _parse_mapping(mapping),
        mode,
        comment,
        expected,
        require_zoned_moment(effective_at or None),
    )
    return ImportValidationOut(
        valid=result.valid,
        errors=result.errors,
        accepted_rows=result.accepted_rows,
        rejected_rows=result.rejected_rows,
    )


@router.get("/dictionaries/{name}/export")
def export_records(
    name: str,
    principal: Annotated[Principal, Depends(require(Permission.DICT_EXPORT))],
    service: Annotated[DictionaryService, Depends(get_service)],
    fmt: str = "csv",
) -> Response:
    filename, content = service.export_records(principal, name, fmt)
    media = "text/csv" if fmt == "csv" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return Response(
        content=content,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/dictionaries/{name}/snapshots", response_model=list[SnapshotOut])
def list_snapshots(
    name: str,
    principal: Annotated[Principal, Depends(require(Permission.DICT_HISTORY))],
    service: Annotated[DictionaryService, Depends(get_service)],
) -> list[SnapshotOut]:
    return [
        SnapshotOut(
            snapshot_id=str(item.snapshot_id),
            parent_id=str(item.parent_id) if item.parent_id is not None else None,
            timestamp=item.timestamp,
            operation=item.operation,
            author=item.author,
            comment=item.comment,
            summary=item.summary,
            is_current=item.is_current,
        )
        for item in service.list_snapshots(principal, name)
    ]


@router.get("/dictionaries/{name}/diff", response_model=DiffOut)
def diff_snapshots(
    name: str,
    principal: Annotated[Principal, Depends(require(Permission.DICT_HISTORY))],
    service: Annotated[DictionaryService, Depends(get_service)],
    left: int,
    right: int,
) -> DiffOut:
    diff = service.diff_snapshots(principal, name, left, right)
    return DiffOut(added=diff.added, removed=diff.removed, changed=diff.changed, key_fields=diff.key_fields)


@router.post("/dictionaries/{name}/rollback", response_model=SnapshotOut)
def rollback(
    name: str,
    payload: RollbackIn,
    principal: Annotated[Principal, Depends(require(Permission.DICT_ROLLBACK))],
    service: Annotated[DictionaryService, Depends(get_service)],
    if_match: Annotated[str | None, Header()] = None,
) -> SnapshotOut:
    expected = _require_match(service, principal, name, if_match)
    item = service.rollback(principal, name, payload.snapshot_id, payload.comment, expected)
    return SnapshotOut(
        snapshot_id=str(item.snapshot_id),
        parent_id=str(item.parent_id) if item.parent_id is not None else None,
        timestamp=item.timestamp,
        operation=item.operation,
        author=item.author,
        comment=item.comment,
        summary=item.summary,
        is_current=item.is_current,
    )
