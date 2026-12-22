#!/usr/bin/env bash
# Prova, na imagem pronta, que nenhum passo de migração usa rede: roda os três comandos do
# INSTALACAO.md numa rede Docker interna (sem saída), contra um Postgres descartável, e sobe o
# pnpm do worker sem rede nenhuma. Não constrói nada e apaga o que criou.
#
# Uso: ./test-offline-migrations.sh <imagem-da-api> <imagem-do-worker>
# No LXC de desenvolvimento: DOCKER_EXTRA="--security-opt apparmor=unconfined" ./test-offline-...
set -euo pipefail
API=${1:?informe a imagem da API}
WORKER=${2:?informe a imagem do worker}
read -r -a EXTRA <<<"${DOCKER_EXTRA:-}"
NET="cmcrm-offline-$$"
PG="$NET-pg"
trap 'docker rm -f -v "$PG" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true' EXIT

POSTGRES_PASSWORD=$(openssl rand -hex 16)
export POSTGRES_PASSWORD
docker network create --internal "$NET" >/dev/null
docker run -d --name "$PG" --network "$NET" "${EXTRA[@]}" -e POSTGRES_PASSWORD \
  -e POSTGRES_USER=cmcrm_migrator -e POSTGRES_DB=cmcrm pgvector/pgvector:pg18 >/dev/null
for _ in $(seq 60); do
  docker exec "$PG" pg_isready -h 127.0.0.1 -U cmcrm_migrator -d cmcrm >/dev/null 2>&1 && break
  sleep 1
done

ENVS=()
for par in MIGRATOR:migrator APP:app BOOTSTRAP:bootstrap RETENTION:retention; do
  var="${par%:*}_DATABASE_URL"
  export "$var=postgres://cmcrm_${par#*:}:$POSTGRES_PASSWORD@$PG:5432/cmcrm"
  ENVS+=(-e "$var")
done

for passo in "bootstrap-roles.ts" "migrate.ts up" "bootstrap-roles.ts"; do
  echo "== $passo"
  docker run --rm --network "$NET" "${EXTRA[@]}" "${ENVS[@]}" "$API" \
    sh -c "cd ../../packages/db && pnpm exec tsx scripts/$passo"
done

echo "== worker"
docker run --rm --network none "${EXTRA[@]}" "$WORKER" pnpm exec tsx --version
echo "OK: migrações e worker sem rede"
