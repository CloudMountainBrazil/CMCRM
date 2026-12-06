#!/usr/bin/env bash
#
# F3-1b6 (06/12/2026): prova que o build.sh NÃO tem chave de licença padrão e que, com a variável,
# embute EXATAMENTE a chave informada (comparação por sha256). Não constrói imagem: usa
# CMCRM_BUILD_KEY_ONLY=1, que resolve/valida a chave e sai. Rode da pasta do build.sh, num repositório git.
set -u
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILD="$AQUI/build.sh"
OK=0
FALHAS=0
CHAVE_TESTE="MCowBQYDK2VwAyEAn4xVPf13iNLjMU5wNJzIySQwFDZYZG23R73hwkUt8SU="  # pública (não é segredo); prod/Miami

passa() { echo "ok   - $1"; OK=$((OK + 1)); }
falha() { echo "FALHA - $1"; FALHAS=$((FALHAS + 1)); }
roda() { env -u CMSAAS_LICENSE_PUBLIC_KEY -u CMCRM_BUILD_DEV "$@" CMCRM_BUILD_KEY_ONLY=1 "$BUILD" HEAD 2>&1; }

# 1. sem variável: sai ≠ 0 e diz por quê
saida="$(roda)"; rc=$?
{ [ "$rc" -ne 0 ] && printf '%s' "$saida" | grep -q "CMSAAS_LICENSE_PUBLIC_KEY ausente"; } \
  && passa "sem variável: exit=$rc com mensagem clara" || falha "sem variável deveria falhar (exit=$rc)"

# 2. com variável: embute exatamente ela (sha256)
esperado="$(printf '%s' "$CHAVE_TESTE" | base64 -d | sha256sum | cut -d' ' -f1)"
saida="$(roda CMSAAS_LICENSE_PUBLIC_KEY="$CHAVE_TESTE")"; rc=$?
{ [ "$rc" -eq 0 ] && printf '%s' "$saida" | grep -q "sha256=$esperado"; } \
  && passa "com variável: exit 0 e sha256=$esperado" || falha "com variável (exit=$rc): $saida"

# 3. variável malformada: recusa
saida="$(roda CMSAAS_LICENSE_PUBLIC_KEY="lixo")"; rc=$?
[ "$rc" -ne 0 ] && passa "variável malformada: exit=$rc" || falha "variável malformada deveria falhar"

# 4. CMCRM_BUILD_DEV junto com a variável: recusa
saida="$(roda CMCRM_BUILD_DEV=1 CMSAAS_LICENSE_PUBLIC_KEY="$CHAVE_TESTE")"; rc=$?
[ "$rc" -ne 0 ] && passa "DEV + variável juntas: exit=$rc" || falha "DEV + variável deveria falhar"

# 5. CMCRM_BUILD_DEV=1: só no cmcrm-dev-01, e usa o literal de dev do cmsaas-client.ts do commit
saida="$(roda CMCRM_BUILD_DEV=1)"; rc=$?
if [ "$(hostname)" = "cmcrm-dev-01" ]; then
  dev="$(git -C "$AQUI" show "HEAD:production/infra/temporal/src/platform/cmsaas-client.ts" \
    | sed -n 's/^const CMSAAS_LICENSE_PUBLIC_KEY = "\(.*\)";$/\1/p' | tr -d '\n' | base64 -d | sha256sum | cut -d' ' -f1)"
  { [ "$rc" -eq 0 ] && printf '%s' "$saida" | grep -q "sha256=$dev"; } \
    && passa "DEV no cmcrm-dev-01: sha256 do literal de dev ($dev)" || falha "DEV no dev (exit=$rc)"
else
  [ "$rc" -ne 0 ] && passa "DEV fora do cmcrm-dev-01 recusado: exit=$rc" || falha "DEV deveria ser recusado fora do dev"
fi

echo "resultado: $OK ok, $FALHAS falha(s)"
[ "$FALHAS" -eq 0 ]
