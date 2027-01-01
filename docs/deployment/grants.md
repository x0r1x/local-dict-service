# Гранты технической учётки сервиса

Сервис справочников ходит в Hive Metastore и в S3/MinIO одной технической учёткой. Схемы он не создаёт. Администратор системы создаёт базы и выдаёт права только на разрешённые базы и префиксы их location в каталоге.

На стенде каталог HMS хранится во встроенном Derby контейнера Metastore. В проде сервис получает только `HIVE_URI` внешнего HMS заказчика.

Учётке сервиса не выдают `CREATE DATABASE`, права на `database=*`, `All` на весь каталог, `s3:*` на весь бакет и ключ root MinIO.

Новая таблица пишется в `<LOCATION базы из каталога>/<имя таблицы>`. LOCATION берите из `DESCRIBE DATABASE`, не собирайте путь как `warehouse/<schema>`. Hive без явного LOCATION кладёт не-default базу в `<warehouse>/<db>.db`. Существующая таблица читается и чистится по location, записанному в каталоге таблицы; сервис её не переносит.

На стенде `hive-init` создаёт `dicts` и `ops` и задаёт `ALTER DATABASE default SET LOCATION 's3a://warehouse/default.db'`, чтобы у `default` был свой префикс, не корень бакета. После этого LOCATION стенда: `default.db`, `dicts.db`, `ops.db`.

## Hive Metastore

Сервис вызывает:

| Вызов HMS | Зачем |
| --- | --- |
| `get_all_databases` | `list_namespaces()`, список схем |
| `get_database` | открыть схему, прочитать location базы |
| `get_all_tables` / `get_table_objects_by_name` / `get_table` | список и чтение справочников |
| `create_table` | создать справочник; клиент заранее пишет metadata в S3 и передаёт явный location |
| `alter_table` | commit Iceberg: схема, свойства, снимок, откат |
| `drop_table` | удалить метаданные таблицы; объекты склада сервис чистит сам |

Процесс Metastore ходит на склад своей учёткой и при `CREATE DATABASE` создаёт каталог базы. Это учётка администратора Metastore, не учётка сервиса.

### Apache Ranger, сервис Hive

Ресурсы: `database` = имя разрешённой базы, `table=*`, `column=*`.

Права: `select`, `update`, `create`, `drop`, `alter`.

- `select` — открыть базу и таблицу, список таблиц, чтение.
- `create` — создать таблицу справочника. Не `CREATE DATABASE`.
- `alter` — commit Iceberg, смена схемы и свойств, откат снимка.
- `update` — запись данных Hive относит к update; Iceberg-commit идёт через alter metadata, оба права нужны.
- `drop` — удалить таблицу справочника. Не `DROP DATABASE`.

`SHOW DATABASES` / `get_all_databases` показывает базу, если на неё есть любое из этих прав. Поэтому список схем UI совпадает с базами, на которые выданы права.

Не выдавать: `create` на уровне каталога / `CREATE DATABASE`, `drop` на базу, `alter` на базу, `All` на `database=*`.

Сервис передаёт явный location таблицы. Если Ranger на такой `CREATE TABLE` проверяет URL, выдайте URL Read/Write только на location разрешённой базы, не на весь склад.

### Storage-based authorization

Права берутся с каталога склада:

- чтение каталога базы — открыть базу и увидеть таблицы;
- запись в каталог базы — `CREATE TABLE` и `DROP TABLE`;
- чтение каталога таблицы — `get_table` и чтение данных;
- запись в каталог таблицы — `ALTER TABLE` и commit.

На S3/MinIO это те же префиксы, что в политике ниже. Отдельных POSIX-битов на MinIO нет: роль каталога играет IAM-политика.

### Impala, если включена

Сервис выполняет только `REFRESH db.table` и `INVALIDATE METADATA db.table`. Нужен `REFRESH` на таблицу или на разрешённую базу. `REFRESH` на `SERVER` не выдавать: без имени таблицы `INVALIDATE METADATA` тогда обновляет весь сервер.

## S3 / MinIO

Бакет стенда: `warehouse`. Префикс в политике = путь LOCATION базы внутри бакета.

Минимум на каждый разрешённый префикс:

| Действие | Зачем |
| --- | --- |
| `s3:ListBucket` с условием `s3:prefix` | удаление справочника листает `list_objects_v2` с Prefix таблицы |
| `s3:GetObject` | чтение metadata, manifest, data; time travel читает старые файлы того же префикса |
| `s3:PutObject` | создание таблицы, запись, импорт, смена схемы, откат; Create/Upload/Complete multipart закрываются этим же правом |
| `s3:DeleteObject` | очистка объектов после `drop_table`; overwrite может удалить старые файлы |
| `s3:AbortMultipartUpload` | PyArrow 19.0.1 пишет каждый объект multipart; оборванная запись должна уметь abort |
| `s3:ListMultipartUploadParts` | тот же multipart |

`s3:ListBucketMultipartUploads` сервису не нужен: код не перечисляет незавершённые upload по бакету.

Не выдавать: `s3:CreateBucket`, `s3:ListAllMyBuckets`, `s3:DeleteBucket`, запись вне префиксов разрешённых схем, запись в `hive/`.

Бакет создаёт администратор. Процесс `app` бакет не создаёт.

Если в каталоге осталась таблица на старом префиксе `dicts/<table>`, добавьте этот префикс в политику: сервис читает сохранённый location таблицы.

### Политика MinIO

Подставьте бакет и фактические LOCATION. Пример стенда после `hive-init`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListAllowedSchemaPrefixes",
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": ["arn:aws:s3:::warehouse"],
      "Condition": {
        "StringLike": {
          "s3:prefix": [
            "default.db",
            "default.db/*",
            "dicts.db",
            "dicts.db/*",
            "ops.db",
            "ops.db/*"
          ]
        }
      }
    },
    {
      "Sid": "ObjectRwOnAllowedSchemas",
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject",
        "s3:AbortMultipartUpload",
        "s3:ListMultipartUploadParts"
      ],
      "Resource": [
        "arn:aws:s3:::warehouse/default.db/*",
        "arn:aws:s3:::warehouse/dicts.db/*",
        "arn:aws:s3:::warehouse/ops.db/*"
      ]
    }
  ]
}
```

`s3:ListBucket` действует только на ARN бакета. Условие `s3:prefix` на object ARN не работает.

Политика compose стенда дополнительно разрешает префикс `dicts/` и `dicts/*`: интеграционные проверки совместимости создают таблицы на этом старом location ключом `dict-service`, а сервис читает сохранённый location таблицы.

```bash
mc alias set warehouse http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD"
mc admin policy create warehouse dict-service-schemas dict-service-schemas.json
mc admin user add warehouse dict-service "$DICT_SERVICE_S3_SECRET"
mc admin policy attach warehouse dict-service-schemas --user dict-service
```

Новый пользователь MinIO без политики не может ничего. Root MinIO остаётся у администратора, у compose-init, который создаёт бакет и пользователя `dict-service`, и у процесса Metastore, который создаёт каталоги баз. Процесс `app` ходит ключом `dict-service`.

## Что ломается без права

| Нет права | Симптом |
| --- | --- |
| Любое право на базу в Ranger | базы нет в `GET /api/v1/schemas` |
| `select` | чтение справочника, записей, снимков: отказ каталога, 403 |
| `create` | `POST /api/v1/dictionaries`: 403 |
| `alter` / `update` | запись, схема, импорт, откат: отказ commit, 403 |
| `drop` | `DELETE` справочника: 403 |
| URL Read/Write на location, если Ranger его проверяет | `create_table` с явным location: отказ каталога, 403 |
| `s3:GetObject` | чтение таблицы: 403 |
| `s3:PutObject` | создание и любая запись: 403 |
| `s3:DeleteObject` | удаление справочника оставляет объекты или падает очистка: 403/409 |
| `s3:ListBucket` | очистка префикса после drop не видит объекты: 403/409 |
| multipart abort/list | оборванная запись не откатывает upload: 403 |
| Impala `REFRESH` | мутация проходит, обновление Impala: 502 |

На стенде Metastore без Ranger права HMS только документируются. Политика MinIO проверяется отдельным пользователем `dict-service`: полный жизненный цикл проходит, запись в `warehouse/outside-allowed/probe` отвергается.
