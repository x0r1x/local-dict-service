import logging
import re

from dict_service.config import Settings
from dict_service.domain.errors import QueryEngineError, ValidationError

logger = logging.getLogger(__name__)

IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class ImpalaQueryEngine:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def refresh_table(self, namespace: str, table: str, *, invalidate: bool = False) -> None:
        if not self._settings.impala_host:
            return
        if not IDENT_RE.match(namespace) or not IDENT_RE.match(table):
            raise ValidationError("Некорректное имя таблицы для Impala", code="invalid_table_name")
        try:
            from impala.dbapi import connect
        except ImportError as exc:
            raise QueryEngineError("impyla не установлен, обновление метаданных Impala невозможно") from exc
        try:
            conn = connect(host=self._settings.impala_host, port=self._settings.impala_port)
            cursor = conn.cursor()
            qualified = f"{namespace}.{table}"
            if invalidate:
                # New or dropped tables, and schema changes, need a catalog reload.
                cursor.execute(f"INVALIDATE METADATA {qualified}")
            else:
                # Data changes on a table Impala already knows are reloaded with REFRESH.
                cursor.execute(f"REFRESH {qualified}")
            cursor.close()
            conn.close()
        except QueryEngineError:
            raise
        except Exception as exc:
            logger.exception("Failed to refresh Impala metadata")
            raise QueryEngineError("Не удалось обновить метаданные Impala") from exc


class NoOpQueryEngine:
    def refresh_table(self, namespace: str, table: str, *, invalidate: bool = False) -> None:
        return None
