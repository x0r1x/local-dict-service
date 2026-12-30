from enum import Enum


class AppRole(str, Enum):
    ADMIN = "admin"
    USER = "user"
    VIEWER = "viewer"


ROLE_RANK = {
    AppRole.VIEWER: 1,
    AppRole.USER: 2,
    AppRole.ADMIN: 3,
}


class Permission(str, Enum):
    DICT_LIST = "dict.list"
    DICT_READ = "dict.read"
    DICT_EXPORT = "dict.export"
    DICT_HISTORY = "dict.history"
    DICT_WRITE_RECORDS = "dict.write_records"
    DICT_IMPORT = "dict.import"
    DICT_CREATE = "dict.create"
    DICT_DELETE = "dict.delete"
    DICT_SCHEMA = "dict.schema"
    DICT_ROLLBACK = "dict.rollback"


ROLE_PERMISSIONS: dict[AppRole, frozenset[Permission]] = {
    AppRole.VIEWER: frozenset(
        {
            Permission.DICT_LIST,
            Permission.DICT_READ,
            Permission.DICT_EXPORT,
            Permission.DICT_HISTORY,
        }
    ),
    AppRole.USER: frozenset(
        {
            Permission.DICT_LIST,
            Permission.DICT_READ,
            Permission.DICT_EXPORT,
            Permission.DICT_HISTORY,
            Permission.DICT_WRITE_RECORDS,
            Permission.DICT_IMPORT,
        }
    ),
    AppRole.ADMIN: frozenset(Permission),
}


def has_permission(role: AppRole, permission: Permission) -> bool:
    return permission in ROLE_PERMISSIONS[role]


def permissions_for(role: AppRole) -> list[str]:
    return sorted(item.value for item in ROLE_PERMISSIONS[role])
