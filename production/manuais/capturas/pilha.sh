#!/usr/bin/env bash
# Pilha descartável só para as capturas do manual: banco novo, semente fictícia do produto
# (seed-demo --criar-org-local), API e web a partir de imagens prontas. Nada toca outro banco.
# uso: pilha.sh subir <pasta-de-trabalho> | pilha.sh descer <pasta-de-trabalho>
set -euo pipefail
API_IMG=${API_IMG:-cmcrm-api:latest}
WORKER_IMG=${WORKER_IMG:-cmcrm-worker:latest}
WEB_IMG=${WEB_IMG:-cmcrm-web:latest}
PORTA=${PORTA:-4391}
D=$2
P=manual-capturas
descer() {
  docker rm -f -v $P-web $P-api $P-worker $P-temporal $P-pg >/dev/null 2>&1 || true
  docker network rm $P >/dev/null 2>&1 || true
}
[ "$1" = descer ] && { descer; exit 0; }
descer
umask 077
s() { openssl rand -hex 24; }
ADM=$(s); APP=$(s); BOOT=$(s); RET=$(s); IAM=$(s)
cat > "$D/env" <<ENV
POSTGRES_USER=cmcrm_admin
POSTGRES_PASSWORD=$ADM
POSTGRES_DB=cmcrm
MIGRATOR_DATABASE_URL=postgres://cmcrm_admin:$ADM@$P-pg:5432/cmcrm
APP_DATABASE_URL=postgres://cmcrm_app:$APP@$P-pg:5432/cmcrm
BOOTSTRAP_DATABASE_URL=postgres://cmcrm_bootstrap:$BOOT@$P-pg:5432/cmcrm
RETENTION_DATABASE_URL=postgres://cmcrm_retention:$RET@$P-pg:5432/cmcrm
IAM_ADMIN_DATABASE_URL=postgres://cmcrm_iam_admin:$IAM@$P-pg:5432/cmcrm
AUTH_JWT_SECRET=$(s)
SIGNED_URL_HMAC_SECRET=$(s)
INTEGRATIONS_TOKEN_ENCRYPTION_KEY=$(openssl rand -base64 32)
MESSAGE_ENCRYPTION_KEYS=v1:$(openssl rand -base64 32)
CMCRM_WORKER_API_SECRET=$(s)
WEB_ORIGIN=http://localhost:$PORTA
API_PUBLIC_URL=http://localhost:$PORTA/api
FILESYSTEM_STORAGE_ROOT=/tmp/arquivos
TEMPORAL_ADDRESS=$P-temporal:7233
TEMPORAL_NAMESPACE=default
TEMPORAL_TASK_QUEUE=cmcrm
CLAMAV_HOST=127.0.0.1
CLAMAV_PORT=1
OTEL_SDK_DISABLED=true
NODE_ENV=production
UV_THREADPOOL_SIZE=8
ENV
docker network create $P >/dev/null
docker run -d --name $P-pg --network $P --cpus 2 --env-file "$D/env" pgvector/pgvector:pg18 >/dev/null
for i in $(seq 60); do docker exec $P-pg pg_isready -q -h 127.0.0.1 -U cmcrm_admin -d cmcrm && break; sleep 1; done
mkdir -m 777 "$D/saida"
docker run --rm --network $P --cpus 2 --env-file "$D/env" -v "$D/saida:/saida" \
  -w /workspace/production --entrypoint sh "$API_IMG" -c '
  set -e
  pnpm --filter db run bootstrap:roles >/dev/null
  pnpm --filter db run migrate:up >/dev/null
  pnpm --filter db run bootstrap:roles >/dev/null
  cd apps/api && timeout 600 pnpm exec tsx scripts/seed-demo.ts --criar-org-local --arquivo-de-senhas=/saida/senhas'
# Temporal e worker reais: sem eles, automação, esquecimento (LGPD) e prazos não rodam.
docker run -d --name $P-temporal --network $P --cpus 2 --entrypoint temporal temporalio/auto-setup:1.28.1 server start-dev --ip 0.0.0.0 --headless >/dev/null
for i in $(seq 60); do docker exec $P-temporal temporal operator cluster health >/dev/null 2>&1 && break; sleep 2; done
docker run -d --name $P-worker --network $P --cpus 2 --env-file "$D/env" -e CMCRM_INTERNAL_API_URL=http://api:3000 -e TEMPORAL_TASK_QUEUE=cmcrm "$WORKER_IMG" >/dev/null
docker run -d --name $P-api --network $P --network-alias api --cpus 2 --env-file "$D/env" "$API_IMG" >/dev/null
# WEB_DIST: web compilado localmente, montado sobre a imagem (evita reconstruir a imagem).
docker run -d --name $P-web --network $P -p 127.0.0.1:$PORTA:4173 ${WEB_DIST:+-v "$WEB_DIST:/usr/share/nginx/html:ro"} -e VITE_DEV_API_TARGET=http://api:3000 "$WEB_IMG" >/dev/null
for i in $(seq 90); do curl -fsS -o /dev/null "http://localhost:$PORTA/api/health" 2>/dev/null && break; sleep 2; done
docker exec $P-worker sh -c 'timeout 60 pnpm exec tsx scripts/ensure-automation-sweep-schedule.ts' >/dev/null
curl -s -o /dev/null -w "saude %{http_code}\n" "http://localhost:$PORTA/api/health"
