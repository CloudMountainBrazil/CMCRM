#!/usr/bin/env bash
#
# Desativa os tenants efêmeros que a suíte e2e deixa no Postgres (nada é apagado).
#
# Envelope fino sobre `apps/api/scripts/purge-test-tenants.ts`: lê a lista de preservação de
# `preserve-tenants.txt`, exporta o `.env` de onde sai `MIGRATOR_DATABASE_URL` e chama o script.
#
# F5 do doc 17 (01/09/2026): eram dois lados. O Keycloak saiu da pilha e a metade dele saiu do
# script; o `.env` da API, que só entrava aqui pelas credenciais do realm, saiu junto.
#
# Uso:
#   ./purge-e2e-tenants.sh           # ensaio: mostra o que sairia, não altera nada
#   ./purge-e2e-tenants.sh --apply   # executa
#
# Execução manual: o timer semanal foi retirado do repositório (22/12/2026). Nada é apagado.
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

# `set -a` exporta o que vier do arquivo; é dele que sai `MIGRATOR_DATABASE_URL`. Não é impresso.
set -a
# shellcheck disable=SC1091
[ -r "$RAIZ/packages/db/.env" ] && . "$RAIZ/packages/db/.env"
set +a

cd "$RAIZ/apps/api"
exec pnpm exec tsx scripts/purge-test-tenants.ts --preserve="$PRESERVE" "$@"
