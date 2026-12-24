#!/usr/bin/env bash
# Teste do gerar-segredo-interno.sh. Valores só são comparados, nunca impressos.
set -euo pipefail
aqui="$(cd "$(dirname "$0")" && pwd)"
d="$(mktemp -d)"
trap 'rm -rf "$d"' EXIT
falha() { echo "FALHOU: $1" >&2; exit 1; }
valor() { sed -n 's/^CMCRM_WORKER_API_SECRET=//p' "$1"; }
gerar() { "$aqui/gerar-segredo-interno.sh" "$d/api.env" "$d/worker.env" >"$d/saida"; }

printf 'PORT=3000\nCMCRM_WORKER_API_SECRET=' >"$d/api.env" # vazio e sem quebra no fim
printf 'TEMPORAL_ADDRESS=temporal:7233' >"$d/worker.env"
chmod 600 "$d/api.env" "$d/worker.env"
gerar
[[ -n "$(valor "$d/api.env")" && "$(valor "$d/api.env")" == "$(valor "$d/worker.env")" ]] || falha "não gravou o mesmo valor"
[[ ${#d} -gt 0 && "$(valor "$d/api.env" | wc -c)" -ge 33 ]] || falha "segredo curto"
grep -qxF 'PORT=3000' "$d/api.env" && grep -qxF 'TEMPORAL_ADDRESS=temporal:7233' "$d/worker.env" || falha "perdeu linha"
[[ "$(stat -c %a "$d/api.env")" == 600 ]] || falha "mudou o modo"
grep -qF "$(valor "$d/api.env")" "$d/saida" && falha "imprimiu o segredo"
antes="$(sha256sum "$d/api.env" "$d/worker.env")"
gerar
[[ "$antes" == "$(sha256sum "$d/api.env" "$d/worker.env")" ]] || falha "repetir trocou o arquivo"
printf 'CMCRM_WORKER_API_SECRET=%040d\n' 1 >"$d/worker.env"
gerar 2>/dev/null && falha "aceitou valores diferentes"
echo "OK: gerar-segredo-interno"
