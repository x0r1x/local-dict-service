"""Compatibility shim for Hive Metastore 4.0.1+.

PyIceberg 0.12.0 still calls deprecated Thrift methods ``get_table`` and
``get_table_objects_by_name``. Hive 4.0.1 removed those methods in favour of
``get_table_req`` and ``get_table_objects_by_name_req``.
"""

from hive_metastore.ThriftHiveMetastore import Client
from hive_metastore.ttypes import GetTableRequest, GetTablesRequest, NoSuchObjectException
from thrift.Thrift import TApplicationException

_PATCHED = False


def patch_hive_client() -> None:
    global _PATCHED
    if _PATCHED:
        return

    original_get_table = Client.get_table
    original_get_tables = Client.get_table_objects_by_name

    def get_table(self: Client, dbname: str, tbl_name: str) -> object:
        try:
            return self.get_table_req(GetTableRequest(dbName=dbname, tblName=tbl_name)).table
        except NoSuchObjectException:
            raise
        except TApplicationException:
            return original_get_table(self, dbname, tbl_name)

    def get_table_objects_by_name(self: Client, dbname: str, tbl_names: list[str]) -> object:
        try:
            return self.get_table_objects_by_name_req(
                GetTablesRequest(dbName=dbname, tblNames=tbl_names)
            ).tables
        except TApplicationException:
            return original_get_tables(self, dbname, tbl_names)

    Client.get_table = get_table
    Client.get_table_objects_by_name = get_table_objects_by_name
    _PATCHED = True
