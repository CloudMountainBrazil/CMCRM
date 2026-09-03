#!/usr/bin/env bash
# CloudMountain Quality Server — health check simples contra staging (Fase 6, escopo reduzido).
# Uso: STAGING_URL=https://alvo.exemplo staging_health_check.sh
# Exit 0 = 2xx/3xx dentro do timeout. Exit 1 = FAIL CLOSED (indisponível, erro, ou timeout).
set -euo pipefail

: "${STAGING_URL:?STAGING_URL não definida}"
TIMEOUT_SECONDS="${STAGING_HEALTH_TIMEOUT:-10}"

START_MS=$(date +%s%3N)
HTTP_CODE=$(curl -sS -o /dev/null -w '%{http_code}' --max-time "${TIMEOUT_SECONDS}" "${STAGING_URL}") || {
  echo "[staging-health] FAIL CLOSED: requisição a ${STAGING_URL} falhou (timeout ou erro de rede/TLS)" >&2
  exit 1
}
END_MS=$(date +%s%3N)
ELAPSED_MS=$((END_MS - START_MS))

echo "[staging-health] ${STAGING_URL} -> HTTP ${HTTP_CODE} em ${ELAPSED_MS}ms"

if [[ "${HTTP_CODE}" -lt 200 || "${HTTP_CODE}" -ge 400 ]]; then
  echo "[staging-health] FAIL CLOSED: status ${HTTP_CODE} fora do range 2xx/3xx" >&2
  exit 1
fi

echo "[staging-health] ok"
