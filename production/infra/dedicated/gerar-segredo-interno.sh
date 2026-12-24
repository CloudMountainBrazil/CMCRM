#!/usr/bin/env bash
# Segredo do canal interno: o processamento em segundo plano (worker) usa para falar com a API.
# Sem ele a tela não se atualiza sozinha e a ação "automática" da IA continua pedindo aprovação.
# Roda em TODA instalação, na pasta do compose, antes do primeiro `up` (e numa instalação antiga,
# seguido de `up -d` para api e worker). Repetir não troca nada; nenhum valor é impresso.
#
#   sudo ./gerar-segredo-interno.sh [api.env=./api.env] [worker.env=./worker.env]
set -euo pipefail

env_api="${1:-./api.env}"
env_worker="${2:-./worker.env}"
chave=CMCRM_WORKER_API_SECRET

recusa() { echo "erro: $1" >&2; exit 1; }

# Roda como root: não segue link.
for arq in "$env_api" "$env_worker"; do
  [[ -f "$arq" && ! -L "$arq" ]] || recusa "$arq não existe ou é link (crie o arquivo antes)"
done

# Só builtins tocam o valor: ele nunca vai para a linha de comando de outro processo.
ler() {
  local linha valor=""
  while IFS= read -r linha || [[ -n "$linha" ]]; do
    [[ "$linha" == "$chave="* ]] && valor="${linha#*=}"
  done <"$1"
  valor="${valor%$'\r'}"
  valor="${valor#[\"\']}"
  printf '%s' "${valor%[\"\']}"
}

gravar() { # arquivo, valor: regrava no lugar (dono e modo ficam como estavam)
  local linha resto=()
  while IFS= read -r linha || [[ -n "$linha" ]]; do
    [[ "$linha" == "$chave="* ]] || resto+=("$linha")
  done <"$1"
  { ((${#resto[@]} == 0)) || printf '%s\n' "${resto[@]}"; printf '%s=%s\n' "$chave" "$2"; } >"$1"
}

api="$(ler "$env_api")"
worker="$(ler "$env_worker")"
if [[ -n "$api" && -n "$worker" ]]; then
  [[ "$api" == "$worker" ]] ||
    recusa "$chave é diferente nos dois arquivos; apague a linha do que estiver errado e rode de novo"
  echo "$chave: já existe nos dois, mantido"
  exit 0
fi
segredo="${api:-$worker}"
[[ -n "$segredo" ]] || segredo="$(head -c 48 /dev/urandom | base64 | tr -d '\n')"
[[ ${#segredo} -ge 32 ]] || recusa "$chave existente tem menos de 32 caracteres; apague a linha e rode de novo"
[[ -n "$api" ]] || gravar "$env_api" "$segredo"
[[ -n "$worker" ]] || gravar "$env_worker" "$segredo"
echo "$chave: gravado em $(basename "$env_api") e $(basename "$env_worker")"
