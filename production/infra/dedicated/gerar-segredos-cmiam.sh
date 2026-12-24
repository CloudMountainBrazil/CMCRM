#!/usr/bin/env bash
# Segredos do acesso de emergência (CMIaM fora do ar): pepper do verificador e chave dos limites.
# Roda em TODA instalação, antes do primeiro `up`, na pasta do compose. Sem eles a virada para o
# login único é recusada. Repetir não troca nada: arquivo que existe fica como está, e nenhum valor
# é impresso.
#
#   sudo ./gerar-segredos-cmiam.sh [pasta=./cmiam] [api.env=./api.env]
set -euo pipefail

pasta="${1:-${CMCRM_CMIAM_DIR:-./cmiam}}"
env_api="${2:-./api.env}"
dono="${CMIAM_SECRETS_UID:-1000}" # `USER node` da imagem da API

[[ -f "$env_api" ]] || { echo "erro: $env_api não existe (crie o api.env antes)" >&2; exit 1; }

# Roda como root: não segue link nem aceita o que outro usuário plantou.
recusa() { echo "erro: $1" >&2; exit 1; }
de_confianca() {
  local d
  d="$(stat -c %u "$1")"
  [[ "$d" == 0 || "$d" == "$dono" || "$d" == "$(id -u)" ]]
}
[[ ! -L "$env_api" ]] && de_confianca "$env_api" || recusa "$env_api é link ou é de outro usuário"
[[ ! -L "$pasta" ]] || recusa "$pasta é link"
[[ ! -e "$pasta" ]] || de_confianca "$pasta" || recusa "$pasta é de outro usuário"

umask 077
install -d -m 700 "$pasta"
[[ "$(id -u)" == "$dono" ]] || chown "$dono:$dono" "$pasta"

for par in contingency-pepper:CMIAM_CONTINGENCY_PEPPER_FILE \
  contingency-limit-key:CMIAM_CONTINGENCY_LIMIT_KEY_FILE; do
  nome="${par%%:*}" variavel="${par##*:}"
  arquivo="$pasta/$nome"
  [[ ! -L "$arquivo" ]] || recusa "$arquivo é link"
  if [[ -e "$arquivo" ]]; then
    [[ -f "$arquivo" && "$(stat -c '%u %a' "$arquivo")" == "$dono 600" ]] ||
      recusa "$arquivo existe com dono ou modo diferente do exigido ($dono, 600)"
    echo "$nome: já existe, mantido"
  else
    novo="$(mktemp "$pasta/.novo.XXXXXX")"
    head -c 32 /dev/urandom >"$novo"
    [[ "$(id -u)" == "$dono" ]] || chown "$dono:$dono" "$novo"
    mv -n "$novo" "$arquivo"
    echo "$nome: criado"
  fi
  if ! grep -q "^$variavel=" "$env_api"; then
    # Última linha sem quebra não pode grudar na nova.
    [[ -z "$(tail -c 1 "$env_api")" ]] || echo >>"$env_api"
    echo "$variavel=/etc/cmcrm/cmiam/$nome" >>"$env_api"
    echo "$variavel: acrescentada ao $(basename "$env_api")"
  fi
done
