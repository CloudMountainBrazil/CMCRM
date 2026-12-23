#!/usr/bin/env bash
# Prova do gerar-segredos-cmiam.sh em pasta temporária.
set -euo pipefail
aqui="$(cd "$(dirname "$0")" && pwd)"
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT
export CMIAM_SECRETS_UID="$(id -u)"
printf 'A=1' >"$D/api.env" # sem quebra no fim
"$aqui/gerar-segredos-cmiam.sh" "$D/cmiam" "$D/api.env"
for f in contingency-pepper contingency-limit-key; do
  [[ "$(stat -c '%a %s' "$D/cmiam/$f")" == "600 32" ]]
done
! cmp -s "$D/cmiam/contingency-pepper" "$D/cmiam/contingency-limit-key"
antes="$(sha256sum "$D"/cmiam/* "$D/api.env")"
"$aqui/gerar-segredos-cmiam.sh" "$D/cmiam" "$D/api.env"
[[ "$antes" == "$(sha256sum "$D"/cmiam/* "$D/api.env")" ]]
[[ "$(grep -c '^A=1$' "$D/api.env")" == 1 && "$(grep -c '^CMIAM_CONTINGENCY_' "$D/api.env")" == 2 ]]
# Link plantado e arquivo aberto demais são recusados.
mkdir "$D/alvo" && ln -s "$D/alvo" "$D/atalho"
! "$aqui/gerar-segredos-cmiam.sh" "$D/atalho" "$D/api.env" 2>/dev/null
chmod 644 "$D/cmiam/contingency-pepper"
! "$aqui/gerar-segredos-cmiam.sh" "$D/cmiam" "$D/api.env" 2>/dev/null
echo "OK: gerar-segredos-cmiam"
