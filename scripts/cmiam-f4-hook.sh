#!/usr/bin/env bash
# Gancho do roteiro ponta a ponta da F4 (CMIaM) — só DEV. Uso: hookCmd = este script.
# Ver production/apps/api/scripts/cmiam-f4-hook.ts. Sem credencial no argv; stdin ignorado.
#
# A credencial do app vem do container `cmcrm-dedicated-api` (a que vale hoje), pelo AMBIENTE deste
# processo: o .env do host pode estar defasado. Só o host/porta mudam (rede do compose -> porta
# publicada em 127.0.0.1). Nada é gravado em arquivo nem impresso.
set -euo pipefail
raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$raiz/production/apps/api"
url="$(docker exec cmcrm-dedicated-api printenv APP_DATABASE_URL < /dev/null)"
export APP_DATABASE_URL="${url/@postgres:5432/@127.0.0.1:5648}"
unset url
exec node_modules/.bin/tsx scripts/cmiam-f4-hook.ts "$@" < /dev/null
