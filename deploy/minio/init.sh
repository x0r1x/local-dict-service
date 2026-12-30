#!/bin/sh
set -eu
ROOT_USER="${MINIO_ROOT_USER:-minioadmin}"
ROOT_PASSWORD="${MINIO_ROOT_PASSWORD:-minioadmin}"
BUCKET="${S3_BUCKET:-warehouse}"
SERVICE_USER="${DICT_SERVICE_S3_ACCESS_KEY:-dict-service}"
SERVICE_SECRET="${DICT_SERVICE_S3_SECRET_KEY:-dict-service-secret}"
POLICY_FILE="${POLICY_FILE:-/policy/dict-service-schemas.json}"

i=0
until mc alias set local http://minio:9000 "${ROOT_USER}" "${ROOT_PASSWORD}"; do
  i=$((i + 1))
  if [ "${i}" -ge 40 ]; then
    exit 1
  fi
  sleep 3
done

mc mb --ignore-existing "local/${BUCKET}"
mc admin policy create local dict-service-schemas "${POLICY_FILE}" || mc admin policy add local dict-service-schemas "${POLICY_FILE}"
mc admin user add local "${SERVICE_USER}" "${SERVICE_SECRET}" || true
mc admin policy attach local dict-service-schemas --user "${SERVICE_USER}" || mc admin policy set local dict-service-schemas user="${SERVICE_USER}"
