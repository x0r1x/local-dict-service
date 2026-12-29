import logging

from dict_service.config import Settings

logger = logging.getLogger(__name__)


class ImpalaQueryEngine:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def refresh_table(self, namespace: str, table: str) -> None:
        if not self._settings.impala_host:
            return
        try:
            from impala.dbapi import connect
        except ImportError:
            logger.warning("impyla is not installed; skip Impala metadata refresh")
            return
        try:
            conn = connect(host=self._settings.impala_host, port=self._settings.impala_port)
            cursor = conn.cursor()
            # REFRESH reloads one table; INVALIDATE METADATA is needed for new/dropped tables.
            cursor.execute(f"INVALIDATE METADATA {namespace}.{table}")
            cursor.execute(f"REFRESH {namespace}.{table}")
            cursor.close()
            conn.close()
        except Exception:
            logger.exception("Failed to refresh Impala metadata")


class NoOpQueryEngine:
    def refresh_table(self, namespace: str, table: str) -> None:
        return None
