#!/usr/bin/env bash
#
# Verificação de ambiente antes de um deploy real.
#
# Existe por causa de um achado CRÍTICO da Fase 14 do doc 10: `POST /organizations/bootstrap` é a
# única rota do produto sem guard de sessão — não pode ter, porque não existe sessão antes do
# primeiro tenant. Ela é single-shot (409 a partir da segunda organização), e
# `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true` desliga exatamente essa proteção.
#
# A flag precisa existir em desenvolvimento: a suíte e2e cria dezenas de organizações na mesma
# base. Em produção, a ausência dela é o que impede um anônimo de criar organizações
# indefinidamente e, pior, de sequestrar um usuário Keycloak já existente de OUTRO tenant
# (`ensureUser` é idempotente por design, para o retry legítimo do primeiro bootstrap).
#
# Até aqui a garantia era uma linha de checklist no doc 11 — e checklist não roda sozinho. Este
# script roda: no host, contra os arquivos REAIS, que não são versionados (`infra/dedicated/*.env`
# está no `.gitignore`, e é assim que deve ser).
#
# Uso, antes de subir a stack dedicada:
#   ./check-release-env.sh                    # verifica infra/dedicated/*.env
#   ./check-release-env.sh /caminho/api.env   # verifica arquivos específicos
#
# Sai com 0 se está tudo certo, 1 se encontrou algo que não pode ir para produção.
set -uo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Chaves que NUNCA podem estar presentes num ambiente real, com o motivo de cada uma.
declare -A PROIBIDAS=(
  [ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE]="desliga o single-shot do bootstrap: qualquer anônimo cria organizações sem limite"
  [API_DEV_HTTPS]="certificado de desenvolvimento autoassinado; produção termina TLS no proxy"
  [VITE_DEV_HTTPS]="idem, do lado do web"
)

if [ "$#" -gt 0 ]; then
  ARQUIVOS=("$@")
else
  ARQUIVOS=()
  for f in "$AQUI"/.env "$AQUI"/api.env "$AQUI"/worker.env; do
    [ -r "$f" ] && ARQUIVOS+=("$f")
  done
fi

if [ "${#ARQUIVOS[@]}" -eq 0 ]; then
  echo "ABORTADO: nenhum arquivo de ambiente encontrado em $AQUI — passe os caminhos como argumento" >&2
  exit 1
fi

echo "verificando ${#ARQUIVOS[@]} arquivo(s) de ambiente"
problemas=0
for arq in "${ARQUIVOS[@]}"; do
  if [ ! -r "$arq" ]; then
    echo "  ⚠ $arq: ilegível" >&2
    problemas=$((problemas + 1))
    continue
  fi
  for chave in "${!PROIBIDAS[@]}"; do
    # Só linha de atribuição real: comentário que MENCIONA a chave não é a chave definida.
    if grep -qE "^[[:space:]]*${chave}=" "$arq"; then
      echo "  ✗ $(basename "$arq"): ${chave} está definida — ${PROIBIDAS[$chave]}" >&2
      problemas=$((problemas + 1))
    fi
  done
  echo "  · $(basename "$arq") verificado"
done

if [ "$problemas" -gt 0 ]; then
  echo >&2
  echo "REPROVADO: $problemas problema(s). Remova as chaves acima antes do deploy." >&2
  exit 1
fi
echo "OK: nenhuma chave de desenvolvimento presente"
