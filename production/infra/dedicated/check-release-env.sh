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
# EXT-CRM-01 (07/12/2026): se algum arquivo definir CMCRM_ERASURE_KEY_FILE (chave HMAC do livro das
# eliminações, montada só no worker), o ARQUIVO da chave precisa ser de root e com modo no máximo
# 0444, dentro de diretório de root sem acesso a grupo/outros (0700). O container (uid 1000) lê o
# arquivo montado; um usuário de login do host (na demo, `sakae` é o uid 1000) não atravessa o
# diretório. O script nunca lê o CONTEÚDO da chave, só dono e modo. Rode como root: sem poder
# atravessar o diretório não há como provar o dono, e a conferência reprova (falha fechada).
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
  # Chave do livro das eliminações: só dono e modo, nunca o conteúdo.
  chave_arq="$(sed -n 's/^[[:space:]]*CMCRM_ERASURE_KEY_FILE=//p' "$arq" | tail -n 1 | tr -d '"'"'"' \r')"
  if [ -n "$chave_arq" ] && [ "$chave_arq" != "/dev/null" ]; then
    if ! info="$(stat -c '%u %a' -- "$chave_arq" 2>/dev/null)"; then
      echo "  ✗ $(basename "$arq"): não consegui conferir o arquivo da chave do livro (CMCRM_ERASURE_KEY_FILE); rode como root" >&2
      problemas=$((problemas + 1))
    else
      dono="${info% *}"; modo="${info#* }"
      if [ "$dono" != "0" ]; then
        echo "  ✗ $(basename "$arq"): arquivo da chave do livro tem dono uid ${dono}; deve ser root:root (0444)" >&2
        problemas=$((problemas + 1))
      fi
      if [ $(( 8#$modo & ~8#444 )) -ne 0 ]; then
        echo "  ✗ $(basename "$arq"): arquivo da chave do livro com modo ${modo}, mais aberto que 0444" >&2
        problemas=$((problemas + 1))
      fi
      if dinfo="$(stat -c '%u %a' -- "$(dirname "$chave_arq")" 2>/dev/null)"; then
        if [ "${dinfo% *}" != "0" ] || [ $(( 8#${dinfo#* } & 8#077 )) -ne 0 ]; then
          echo "  ✗ $(basename "$arq"): diretório da chave do livro deve ser de root e 0700 (hoje uid ${dinfo% *}, modo ${dinfo#* })" >&2
          problemas=$((problemas + 1))
        fi
      fi
    fi
  fi
  echo "  · $(basename "$arq") verificado"
done

# Canal interno worker→API: só quando a conferência recebe os dois arquivos da instalação.
api_env=""; worker_env=""
for arq in "${ARQUIVOS[@]}"; do
  case "$(basename "$arq")" in api.env) api_env="$arq" ;; worker.env) worker_env="$arq" ;; esac
done
if [ -r "$api_env" ] && [ -r "$worker_env" ]; then
  a="$(sed -n 's/^CMCRM_WORKER_API_SECRET=//p' "$api_env" | tail -n 1)"
  w="$(sed -n 's/^CMCRM_WORKER_API_SECRET=//p' "$worker_env" | tail -n 1)"
  if [ -z "$a" ] || [ "$a" != "$w" ]; then
    echo "  ✗ canal interno: CMCRM_WORKER_API_SECRET ausente ou diferente entre api.env e worker.env; rode ./gerar-segredo-interno.sh" >&2
    problemas=$((problemas + 1))
  fi
  unset a w
fi

if [ "$problemas" -gt 0 ]; then
  echo >&2
  echo "REPROVADO: $problemas problema(s). Remova as chaves acima antes do deploy." >&2
  exit 1
fi
echo "OK: nenhuma chave de desenvolvimento presente"
