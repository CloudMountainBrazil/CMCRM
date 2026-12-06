#!/usr/bin/env bash
#
# Bloqueador 2 da auditoria comercial (18/09/2026): build reproduzível e rastreável das três
# imagens de produção (api, web, worker) — hoje o forge-01 constrói copiando a pasta de
# trabalho (nem tem `.git` lá dentro), então nenhuma imagem existente hoje aponta para um
# commit real. Este script clona o repositório num diretório TEMPORÁRIO e faz checkout do
# commit pedido — nunca builda a partir da árvore de trabalho local, que pode ter alteração
# não commitada.
#
# Achado real (18/09/2026, medido ao vivo neste host): o laudo da auditoria dizia "este host é
# LXC e não constrói imagem Docker" — ERRADO. O que falha é só o caminho padrão do driver
# `docker` clássico: o daemon tenta carregar o perfil `docker-default` do AppArmor e o LXC não
# tem privilégio para isso (`apparmor_parser: Access denied. You need policy admin
# privileges`). O driver `docker-container` do buildx roda o BuildKit DENTRO de um container e
# não depende daquele perfil — funciona neste host sem tocar em AppArmor, daemon ou LXC (ver
# README-build.md para o relato completo). Por isso todo `docker buildx build` abaixo é
# amarrado a um builder deste driver, nunca ao builder `default`.
#
# Uso:
#   ./build.sh [commit-ou-ref]     # padrão: HEAD do repositório de origem
#
# Sai 0 só se as TRÊS imagens (api, web, worker) construíram com sucesso. Qualquer etapa que
# falhar (clone, checkout, ou build de qualquer uma das três) faz o script sair diferente de
# zero dizendo qual etapa quebrou — nunca deixa build parcial passar por sucesso.
set -euo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILDER_NAME="${BUILDER_NAME:-cmcrm-dedicated-buildx}"
# URL de VITE_API_BASE_URL default: caminho RELATIVO `/api`, não mais uma URL absoluta.
# Achado 19/09/2026 (CSP montado em tempo de build, ver docker-compose.install.yml e
# INSTALACAO.md desta mesma pasta): a porta padrão (80) já resolvia o host, mas o valor
# absoluto `http://localhost/api` carregava um esquema fixo — achado real na demo de
# 23/09/2026, instalação aberta em HTTPS: apps/web/src/api/base-url.ts trocava só o
# hostname, preservando o `http://` do valor configurado, e o CSP bloqueava a chamada antes
# de sair (connect-src não cobria o esquema divergente). Caminho relativo elimina a classe
# inteira: o navegador resolve contra a própria página, herdando esquema, host e porta —
# funciona atrás do `proxy` do compose de instalação em HTTP ou HTTPS, sem reconstruir por
# cliente.
VITE_API_BASE_URL_DEFAULT="/api"

# F3-1b6 (06/12/2026): NÃO há chave de licença padrão. Cada imagem do worker embute a pública do
# CMSaaS do PRÓPRIO ambiente (ver ARG em Dockerfile.worker e README-build.md):
#   - CI / cliente / produção: CMSAAS_LICENSE_PUBLIC_KEY=<pública de produção (Miami)>;
#   - demo: SEMPRE CMSAAS_LICENSE_PUBLIC_KEY=<pública da demo>, nunca CMCRM_BUILD_DEV;
#   - dev (só no host cmcrm-dev-01): CMCRM_BUILD_DEV=1, que usa a pública de dev (.102) lida do
#     literal de cmsaas-client.ts DO COMMIT construído (modo explícito, não um padrão escondido).
# Sem uma das duas formas o script falha antes de clonar. CMCRM_BUILD_KEY_ONLY=1 resolve e valida a
# chave, imprime o sha256 dela e sai 0 sem construir nada (usado por test-build-key.sh).
CHAVE_LICENCA_RE='^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$'

# Repositório de origem do clone: por padrão, o próprio repositório onde este script vive
# (resolvido pela raiz do git, não pelo diretório atual — o script pode ser chamado de
# qualquer lugar). Sobrescrevível por SRC_REPO para quem quiser clonar de outro remoto.
SRC_REPO="${SRC_REPO:-$(git -C "$AQUI" rev-parse --show-toplevel)}"
REF="${1:-HEAD}"

TMPDIR=""
cleanup() {
  if [ -n "$TMPDIR" ] && [ -d "$TMPDIR" ]; then
    rm -rf "$TMPDIR"
  fi
}
trap cleanup EXIT

falhar() {
  echo "ERRO [$1]: $2" >&2
  exit "$3"
}

# --- 1. valida o commit/ref ANTES de clonar, para recusar cedo com mensagem clara ----------
if ! git -C "$SRC_REPO" rev-parse --verify --quiet "${REF}^{commit}" >/dev/null; then
  falhar "resolver-ref" "commit/ref inexistente no repositório de origem ($SRC_REPO): '$REF'" 1
fi
COMMIT_FULL="$(git -C "$SRC_REPO" rev-parse "${REF}^{commit}")"

# --- 1b. resolve a pública do CMSaaS do ambiente de destino (sem padrão; falha cedo) --------
if [ "${CMCRM_BUILD_DEV:-}" = "1" ]; then
  if [ -n "${CMSAAS_LICENSE_PUBLIC_KEY:-}" ]; then
    falhar "chave-licenca" "CMCRM_BUILD_DEV=1 e CMSAAS_LICENSE_PUBLIC_KEY definidas juntas: escolha uma só" 6
  fi
  if [ "$(hostname)" != "cmcrm-dev-01" ]; then
    falhar "chave-licenca" "CMCRM_BUILD_DEV=1 só vale no host cmcrm-dev-01 (este é '$(hostname)'); demo/cliente/produção usam CMSAAS_LICENSE_PUBLIC_KEY" 6
  fi
  CHAVE_LICENCA="$(git -C "$SRC_REPO" show "$COMMIT_FULL:production/infra/temporal/src/platform/cmsaas-client.ts" \
    | sed -n 's/^const CMSAAS_LICENSE_PUBLIC_KEY = "\(.*\)";$/\1/p')"
  CHAVE_ORIGEM="dev(.102) via CMCRM_BUILD_DEV=1"
else
  CHAVE_LICENCA="${CMSAAS_LICENSE_PUBLIC_KEY:-}"
  CHAVE_ORIGEM="variável CMSAAS_LICENSE_PUBLIC_KEY"
  if [ -z "$CHAVE_LICENCA" ]; then
    falhar "chave-licenca" "CMSAAS_LICENSE_PUBLIC_KEY ausente. Não existe chave padrão: informe a pública do CMSaaS do ambiente de destino (demo, cliente ou produção) ou, só no cmcrm-dev-01, use CMCRM_BUILD_DEV=1" 6
  fi
fi
if ! printf '%s' "$CHAVE_LICENCA" | grep -Eq "$CHAVE_LICENCA_RE"; then
  falhar "chave-licenca" "a chave de licença ($CHAVE_ORIGEM) não é uma pública Ed25519 SPKI base64" 6
fi
CHAVE_LICENCA_SHA="$(printf "%s" "$CHAVE_LICENCA" | base64 -d | sha256sum | cut -d' ' -f1)"
echo "Chave de licença do CMSaaS: sha256=$CHAVE_LICENCA_SHA ($CHAVE_ORIGEM)"
if [ "${CMCRM_BUILD_KEY_ONLY:-}" = "1" ]; then
  exit 0
fi

# --- 2. clona para diretório temporário limpo (nunca copia a pasta de trabalho) -------------
# AUD11: o clone mora no HOME (ou em CMCRM_BUILD_DIR), nunca em /tmp. Desde 03/12/2026 o /tmp do host
# é isolado por sessão ssh e some quando a sessão fecha: um build disparado em segundo plano
# (nohup/&) perdia o clone no meio. Clone e build seguem na MESMA execução do script.
BUILD_BASE="${CMCRM_BUILD_DIR:-$HOME/.cache/cmcrm-build}"
mkdir -p "$BUILD_BASE"
TMPDIR="$(mktemp -d "$BUILD_BASE/clone.XXXXXX")"
if ! git clone --quiet "$SRC_REPO" "$TMPDIR"; then
  falhar "clone" "git clone de '$SRC_REPO' para '$TMPDIR' falhou" 2
fi

# --- 3. checkout do commit exato, desanexado (não builda a ponta de nenhuma branch) ---------
if ! git -C "$TMPDIR" checkout --quiet --detach "$COMMIT_FULL"; then
  falhar "checkout" "git checkout de '$COMMIT_FULL' em '$TMPDIR' falhou" 3
fi

COMMIT_SHORT="$(git -C "$TMPDIR" rev-parse --short "$COMMIT_FULL")"
IMAGE_SOURCE="$(git -C "$SRC_REPO" config --get remote.origin.url || echo "$SRC_REPO")"
IMAGE_CREATED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

echo "Commit:  $COMMIT_FULL ($COMMIT_SHORT)"
echo "Origem:  $IMAGE_SOURCE"
echo "Criado:  $IMAGE_CREATED"
echo "Clone:   $TMPDIR"

# --- 4. garante um builder com driver docker-container (nunca o `default`, ver cabeçalho) ---
if ! docker buildx inspect "$BUILDER_NAME" >/dev/null 2>&1; then
  echo "Builder '$BUILDER_NAME' não existe — criando (driver docker-container)."
  if ! docker buildx create --name "$BUILDER_NAME" --driver docker-container >/dev/null; then
    falhar "buildx-create" "não consegui criar o builder '$BUILDER_NAME'" 4
  fi
fi

# --- 5. builda as três imagens, cada uma com as duas tags e o carimbo OCI ------------------
construir() {
  local nome="$1" dockerfile="$2"
  shift 2
  echo "--- construindo $nome ($dockerfile) ---"
  if ! docker buildx build \
    --builder "$BUILDER_NAME" \
    --load \
    -f "$TMPDIR/production/infra/dedicated/$dockerfile" \
    -t "$nome:$COMMIT_SHORT" \
    -t "$nome:latest" \
    --build-arg "IMAGE_REVISION=$COMMIT_FULL" \
    --build-arg "IMAGE_SOURCE=$IMAGE_SOURCE" \
    --build-arg "IMAGE_CREATED=$IMAGE_CREATED" \
    "$@" \
    "$TMPDIR"; then
    falhar "build-$nome" "docker buildx build de '$nome' ($dockerfile) falhou" 5
  fi
}

construir cmcrm-api Dockerfile.api
construir cmcrm-worker Dockerfile.worker --build-arg "CMSAAS_LICENSE_PUBLIC_KEY=$CHAVE_LICENCA"
construir cmcrm-web Dockerfile.web \
  --build-arg "VITE_API_BASE_URL=${VITE_API_BASE_URL:-$VITE_API_BASE_URL_DEFAULT}" \
  --build-arg "VITE_GIT_COMMIT_SHA=$COMMIT_FULL"

echo "As três imagens (api, web, worker) construíram com sucesso, tags '$COMMIT_SHORT' e 'latest'."
