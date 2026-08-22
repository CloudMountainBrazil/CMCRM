#!/usr/bin/env bash
#
# Purga dos tenants efêmeros da suíte e2e, nos dois lados (Postgres e Keycloak).
#
# Envelope fino sobre `apps/api/scripts/purge-test-tenants.ts`: lê a lista de preservação de
# `preserve-tenants.txt`, junta as variáveis de ambiente que vivem em dois `.env` diferentes
# (o banco em `packages/db/.env`, o Keycloak em `apps/api/.env`) e chama o script.
#
# Uso:
#   ./purge-e2e-tenants.sh           # ensaio: mostra o que sairia, não altera nada
#   ./purge-e2e-tenants.sh --apply   # executa
#
# É o que o timer `cmcrm-purge-e2e.timer` roda toda segunda-feira às 04:00.
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LISTA="$(dirname "${BASH_SOURCE[0]}")/preserve-tenants.txt"

if [ ! -r "$LISTA" ]; then
  echo "ABORTADO: lista de preservação não encontrada em $LISTA" >&2
  exit 1
fi

# Tira comentários e espaços; só o que sobra é UUID.
PRESERVE="$(sed -E 's/#.*//; s/[[:space:]]+//g' "$LISTA" | grep -E '^[0-9a-f-]{36}$' | paste -sd, -)"
if [ -z "$PRESERVE" ]; then
  echo "ABORTADO: nenhum UUID válido em $LISTA — sem lista de preservação o complemento seria o banco inteiro" >&2
  exit 1
fi
echo "lista de preservação: $(echo "$PRESERVE" | tr ',' '\n' | wc -l) organização(ões)"

# `set -a` exporta o que vier dos arquivos; o `.env` do banco entra primeiro porque é dele que
# sai `MIGRATOR_DATABASE_URL`, e o da API depois porque é dele que saem as credenciais do
# Keycloak. Nenhum dos dois é impresso.
set -a
# shellcheck disable=SC1091
[ -r "$RAIZ/packages/db/.env" ] && . "$RAIZ/packages/db/.env"
# shellcheck disable=SC1091
[ -r "$RAIZ/apps/api/.env" ] && . "$RAIZ/apps/api/.env"
set +a

cd "$RAIZ/apps/api"
exec pnpm exec tsx scripts/purge-test-tenants.ts --preserve="$PRESERVE" "$@"
