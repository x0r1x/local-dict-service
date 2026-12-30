#!/bin/bash
set -euo pipefail
# Hive 4 CLI talks to HiveServer2; this stand only runs Metastore, so the admin
# init uses the Metastore Thrift client.
# Equivalent admin SQL, kept for the stand contract:
# CREATE DATABASE IF NOT EXISTS dicts;
# CREATE DATABASE IF NOT EXISTS ops;
# ALTER DATABASE default SET LOCATION 's3a://warehouse/default.db';
METASTORE_URIS="${HIVE_METASTORE_URIS:-thrift://hive-metastore:9083}"
S3_BUCKET="${S3_BUCKET:-warehouse}"
DEFAULT_LOCATION="s3a://${S3_BUCKET}/default.db"
WORKDIR=/tmp/hive-init
mkdir -p "${WORKDIR}"
cat > "${WORKDIR}/CreateStandSchemas.java" <<'EOF'
import java.util.List;
import org.apache.hadoop.hive.conf.HiveConf;
import org.apache.hadoop.hive.metastore.HiveMetaStoreClient;
import org.apache.hadoop.hive.metastore.api.Database;

public class CreateStandSchemas {
  public static void main(String[] args) throws Exception {
    String uris = args.length > 0 ? args[0] : "thrift://hive-metastore:9083";
    String defaultLocation = args.length > 1 ? args[1] : "s3a://warehouse/default.db";
    HiveConf conf = new HiveConf();
    conf.set("hive.metastore.uris", uris);
    HiveMetaStoreClient client = new HiveMetaStoreClient(conf);
    try {
      String warehouse = defaultLocation.endsWith("/default.db")
          ? defaultLocation.substring(0, defaultLocation.length() - "/default.db".length())
          : "s3a://warehouse";
      List<String> existing = client.getAllDatabases();
      for (String name : new String[] {"dicts", "ops"}) {
        String location = warehouse + "/" + name + ".db";
        if (existing.contains(name)) {
          Database current = client.getDatabase(name);
          current.setLocationUri(location);
          client.alterDatabase(name, current);
          continue;
        }
        Database database = new Database();
        database.setName(name);
        database.setLocationUri(location);
        client.createDatabase(database);
      }
      Database defaults = client.getDatabase("default");
      defaults.setLocationUri(defaultLocation);
      client.alterDatabase("default", defaults);
    } finally {
      client.close();
    }
  }
}
EOF
HADOOP_CP="$(/opt/hadoop/bin/hadoop classpath)"
CP="${WORKDIR}:/opt/hive/lib/*:${HADOOP_CP}"
javac -proc:none -cp "${CP}" "${WORKDIR}/CreateStandSchemas.java"
java -cp "${CP}" CreateStandSchemas "${METASTORE_URIS}" "${DEFAULT_LOCATION}"
