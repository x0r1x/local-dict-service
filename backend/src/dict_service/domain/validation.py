import re
from datetime import date, datetime
from typing import Any

from dict_service.domain.errors import ValidationError, field_error
from dict_service.domain.models import TYPE_PROMOTIONS, Dictionary, FieldSchema, FieldType

NAME_RE = re.compile(r"^[a-z][a-z0-9_]{0,62}$")
FIELD_RE = re.compile(r"^[a-z][a-z0-9_]{0,62}$")
STRING_MAX = 1000
ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
RU_DATE = re.compile(r"^\d{2}\.\d{2}\.\d{4}$")
EXCEL_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$")
TYPE_LABELS = {
    FieldType.INT: "целое число",
    FieldType.LONG: "целое число",
    FieldType.FLOAT: "число",
    FieldType.DOUBLE: "число",
    FieldType.BOOLEAN: "да или нет",
    FieldType.DATE: "дату в формате ДД.ММ.ГГГГ",
    FieldType.TIMESTAMP: "дату и время",
    FieldType.STRING: "строку",
}


def _type_error_message(field: FieldSchema) -> str:
    if field.type == FieldType.BOOLEAN:
        return f"Поле {field.name}: допустимо да или нет"
    if field.type == FieldType.DATE:
        return f"Поле {field.name}: введите дату в формате ДД.ММ.ГГГГ"
    label = TYPE_LABELS.get(field.type, "корректное значение")
    return f"Поле {field.name}: введите {label}"


def validate_table_name(name: str) -> str:
    value = name.strip().lower()
    if not NAME_RE.match(value):
        raise ValidationError(
            "Имя таблицы должно начинаться с буквы и содержать только латиницу, цифры и _",
            code="invalid_table_name",
        )
    return value


def validate_field_name(name: str) -> str:
    value = name.strip().lower()
    if not FIELD_RE.match(value):
        raise ValidationError(f"Некорректное имя поля: {name}", code="invalid_field_name", field=name)
    return value


def validate_schema(fields: list[FieldSchema]) -> list[FieldSchema]:
    if not fields:
        raise ValidationError("Схема должна содержать хотя бы одно поле", code="empty_schema")
    seen: set[str] = set()
    normalized: list[FieldSchema] = []
    pk_count = 0
    for item in fields:
        name = validate_field_name(item.name)
        if name in seen:
            raise ValidationError(f"Поле {name} указано дважды", code="duplicate_field", field=name)
        seen.add(name)
        required = item.required or item.primary_key
        if item.primary_key:
            pk_count += 1
        normalized.append(
            FieldSchema(
                name=name,
                type=item.type,
                required=required,
                primary_key=item.primary_key,
                unique=item.unique or item.primary_key,
                description=item.description.strip(),
                field_id=item.field_id,
            )
        )
    if pk_count == 0:
        raise ValidationError("Нужно указать хотя бы одно поле первичного ключа", code="missing_primary_key_field")
    return normalized


def parse_date_value(raw: object) -> date:
    if isinstance(raw, datetime):
        return raw.date()
    if isinstance(raw, date):
        return raw
    text = str(raw).strip()
    if RU_DATE.fullmatch(text):
        return datetime.strptime(text, "%d.%m.%Y").date()
    if ISO_DATE.fullmatch(text):
        return datetime.strptime(text, "%Y-%m-%d").date()
    if EXCEL_DATE.fullmatch(text):
        return datetime.strptime(text[:10], "%Y-%m-%d").date()
    raise ValueError("date")


def parse_value(field: FieldSchema, value: Any) -> Any:
    if value is None or value == "":
        if field.required:
            raise ValidationError(f"Поле {field.name} обязательно", code="required", field=field.name)
        return None
    try:
        if field.type == FieldType.STRING:
            text = str(value)
            if len(text) > STRING_MAX:
                raise ValidationError(
                    f"Поле {field.name}: длина больше {STRING_MAX} символов",
                    code="max_length",
                    field=field.name,
                )
            return text
        if field.type in {FieldType.INT, FieldType.LONG}:
            if isinstance(value, bool):
                raise ValueError("bool")
            return int(value)
        if field.type in {FieldType.FLOAT, FieldType.DOUBLE}:
            return float(value)
        if field.type == FieldType.BOOLEAN:
            if isinstance(value, bool):
                return value
            text = str(value).strip().lower()
            if text in {"true", "1", "yes", "y", "да"}:
                return True
            if text in {"false", "0", "no", "n", "нет"}:
                return False
            raise ValueError("boolean")
        if field.type == FieldType.DATE:
            return parse_date_value(value)
        if field.type == FieldType.TIMESTAMP:
            if isinstance(value, datetime):
                return value
            return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError) as exc:
        raise ValidationError(_type_error_message(field), code="invalid_type", field=field.name) from exc
    raise ValidationError(_type_error_message(field), code="unsupported_type", field=field.name)


def validate_record(dictionary: Dictionary, payload: dict[str, Any], *, partial: bool = False) -> dict[str, Any]:
    known = {item.name: item for item in dictionary.fields}
    unknown = [key for key in payload if key not in known]
    if unknown:
        raise ValidationError(
            "Неизвестные поля",
            details={"fields": unknown},
            errors=[field_error("unknown_field", "Неизвестные поля", name) for name in unknown],
        )
    result: dict[str, Any] = {}
    for field in dictionary.fields:
        if field.name not in payload:
            if partial:
                continue
            if field.required:
                raise ValidationError(f"Поле {field.name} обязательно", code="required", field=field.name)
            result[field.name] = None
            continue
        result[field.name] = parse_value(field, payload[field.name])
    return result


def record_key(dictionary: Dictionary, record: dict[str, Any]) -> tuple[Any, ...]:
    keys = [field.name for field in dictionary.fields if field.primary_key]
    return tuple(record.get(name) for name in keys)


def snapshot_row_key(dictionary: Dictionary, record: dict[str, Any]) -> tuple[Any, ...]:
    key = record_key(dictionary, record)
    if not dictionary.historized:
        return key
    stamp = record.get(dictionary.valid_from_column)
    if isinstance(stamp, str):
        try:
            stamp = datetime.fromisoformat(stamp)
        except ValueError:
            return (*key, stamp)
    if isinstance(stamp, datetime):
        stamp = stamp.isoformat(timespec="microseconds")
    return (*key, str(stamp))


def assert_unique(
    dictionary: Dictionary,
    records: list[dict[str, Any]],
    candidate: dict[str, Any],
    *,
    ignore_key: tuple[Any, ...] | None = None,
) -> None:
    unique_fields = [field for field in dictionary.fields if field.is_unique]
    candidate_key = record_key(dictionary, candidate)
    for existing in records:
        existing_key = record_key(dictionary, existing)
        if ignore_key is not None and existing_key == ignore_key:
            continue
        for field in unique_fields:
            value = candidate.get(field.name)
            if value is not None and existing.get(field.name) == value:
                raise ValidationError(
                    f"Значение поля {field.name} должно быть уникальным",
                    code="unique",
                    field=field.name,
                )
        if existing_key == candidate_key:
            raise ValidationError("Запись с таким первичным ключом уже существует", code="duplicate_key")


def validate_key(dictionary: Dictionary, payload: dict[str, Any]) -> dict[str, Any]:
    key_fields = [field for field in dictionary.fields if field.primary_key]
    if not key_fields:
        raise ValidationError("У справочника нет первичного ключа", code="no_primary_key")
    result: dict[str, Any] = {}
    for field in key_fields:
        if field.name not in payload or payload[field.name] in (None, ""):
            raise ValidationError(f"Не задан ключ {field.name}", code="missing_key", field=field.name)
        result[field.name] = parse_value(field, payload[field.name])
    return result


def validate_schema_evolution(current: list[FieldSchema], updated: list[FieldSchema]) -> None:
    current_by_id = {field.field_id: field for field in current if field.field_id is not None}
    current_by_name = {field.name: field for field in current}
    matched_ids: set[int] = set()
    for field in updated:
        previous = None
        if field.field_id is not None:
            previous = current_by_id.get(field.field_id)
        if previous is None:
            previous = current_by_name.get(field.name)
        if previous is None:
            if field.required or field.primary_key:
                raise ValidationError(
                    f"Новое поле {field.name} должно быть необязательным и не может сразу стать первичным ключом",
                    code="schema_new_field",
                    field=field.name,
                )
            continue
        if previous.field_id is not None:
            matched_ids.add(previous.field_id)
        if previous.type != field.type and (previous.type, field.type) not in TYPE_PROMOTIONS:
            raise ValidationError(
                f"Нельзя изменить тип поля {previous.name} с {previous.type.value} на {field.type.value}",
                code="schema_type_change",
                field=previous.name,
            )
        if field.primary_key and not field.required:
            raise ValidationError(
                f"Поле первичного ключа {field.name} должно быть обязательным",
                code="schema_pk_required",
                field=field.name,
            )
    if not any(field.primary_key for field in updated):
        raise ValidationError("Нужно указать хотя бы одно поле первичного ключа", code="missing_primary_key_field")
    dropped = [field.name for field in current if field.field_id not in matched_ids and field.name not in {item.name for item in updated}]
    if dropped and len(updated) == 0:
        raise ValidationError("Схема должна содержать хотя бы одно поле", code="empty_schema")
