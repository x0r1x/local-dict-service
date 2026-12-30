#!/bin/bash
set -euo pipefail

CONF_DIR="${HIVE_CUSTOM_CONF_DIR:-/opt/hive/custom-conf}"
mkdir -p "${CONF_DIR}"

S3_ENDPOINT="${S3_ENDPOINT:-http://minio:9000}"
S3_ACCESS_KEY="${S3_ACCESS_KEY:-minioadmin}"
S3_SECRET_KEY="${S3_SECRET_KEY:-minioadmin}"
S3_BUCKET="${S3_BUCKET:-warehouse}"

sed \
  -e "s|s3a://warehouse/hive|s3a://${S3_BUCKET}/hive|g" \
  -e "s|S3_ENDPOINT_PLACEHOLDER|${S3_ENDPOINT}|g" \
  -e "s|S3_ACCESS_PLACEHOLDER|${S3_ACCESS_KEY}|g" \
  -e "s|S3_SECRET_PLACEHOLDER|${S3_SECRET_KEY}|g" \
  /opt/hive/core-site.xml.template > "${CONF_DIR}/core-site.xml"

exec /entrypoint.sh "$@"
