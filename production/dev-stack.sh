#!/usr/bin/env bash
# Sobe a stack de desenvolvimento do CMCRM (API, web e worker do Temporal).
#
# Existe porque o container reiniciou em 13/08/2026 e os três processos, que rodavam soltos num
# shell interativo, morreram junto. Subi-los "na mão" não reproduz o estado anterior, e as duas
# variáveis que faltavam não são adivinháveis:
#   - sem API_DEV_HTTPS=true  a API sobe em HTTP puro (main.ts:38);
#   - sem VITE_DEV_HTTPS=true o Vite sobe em HTTP e sem `host: true` (vite.config.ts:68) —
#     e o login real usa PKCE, que exige Web Crypto, que exige contexto seguro.
# A suíte e2e aponta para https://192.168.3.197:5173 e https://192.168.3.197:3000, então as duas
# precisam estar ligadas.
#
# `stop` mata por PORTA além de por padrão de comando: uma tentativa anterior deixou uma API
# órfã segurando a 3000, e a nova subia, logava "started" e só então falhava com EADDRINUSE —
# aparentando sucesso no log.
#
# Uso: ./dev-stack.sh {start|stop|status}
set -uo pipefail
ROOT="/home/sakae/projects/cmcrm/production"
LOGS="/tmp/cmcrm-logs"
mkdir -p "$LOGS"

stop() {
  # ⚠ O padrão precisa casar com o comando REAL do processo, não com o que se digita. O supervisor
  # aparece em `ps` como `node .../tsx/dist/cli.mjs watch src/main.ts` — a string "tsx watch
  # src/main.ts" NUNCA aparece nele. Com o padrão antigo, todo `start` (que chama `stop` antes)
  # deixava o supervisor anterior vivo, e eles se acumulavam: três de uma vez, em 21/08/2026,
  # brigando pela porta 3000 (EADDRINUSE no log, API respondendo pelo processo mais antigo, e uma
  # rota nova retornando 500 ou 404 sem motivo aparente). Achado A26 do doc 20.
  pkill -f "watch src/main.ts" 2>/dev/null
  pkill -f "production/apps/web/node_modules/.*vite" 2>/dev/null
  pkill -f "src/worker.ts" 2>/dev/null
  pkill -f "pnpm dev:api" 2>/dev/null
  sleep 2
  for port in 3000 5173; do
    pid=$(ss -ltnpH "sport = :$port" 2>/dev/null | grep -o "pid=[0-9]*" | head -1 | cut -d= -f2)
    [ -n "${pid:-}" ] && kill "$pid" 2>/dev/null
  done
  sleep 1
}

start() {
  stop
  ( cd "$ROOT"            && API_DEV_HTTPS=true  setsid nohup pnpm dev:api > "$LOGS/api.log"    2>&1 < /dev/null & )
  ( cd "$ROOT/apps/web"   && VITE_DEV_HTTPS=true setsid nohup npx vite --host > "$LOGS/web.log" 2>&1 < /dev/null & )
  ( cd "$ROOT/infra/temporal" &&                 setsid nohup pnpm worker  > "$LOGS/worker.log" 2>&1 < /dev/null & )
  echo "iniciando… (logs em $LOGS)"
}

status() {
  printf "API    "; curl -sk --max-time 3 -o /dev/null -w "%{http_code}\n" https://127.0.0.1:3000/api/health 2>/dev/null || echo "sem resposta"
  printf "WEB    "; curl -sk --max-time 3 -o /dev/null -w "%{http_code}\n" https://127.0.0.1:5173/ 2>/dev/null || echo "sem resposta"
  printf "WORKER "; pgrep -f "src/worker.ts" >/dev/null && echo ativo || echo parado
}

case "${1:-start}" in
  start) start ;;
  stop) stop; echo parado ;;
  status) status ;;
  *) echo "uso: $0 {start|stop|status}"; exit 1 ;;
esac
