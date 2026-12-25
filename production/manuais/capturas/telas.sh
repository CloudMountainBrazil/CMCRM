#!/usr/bin/env bash
# Captura de telas da comparação de 24/12, em 1850 e 390, num comando só: sobe a pilha descartável
# (pilha.sh: banco novo e semente fictícia), fotografa e derruba. Precisa das imagens da junção.
# uso: API_IMG=... WEB_IMG=... SAIDA=/pasta/das/fotos ./telas.sh
set -euo pipefail
AQUI=$(cd "$(dirname "$0")" && pwd)
: "${SAIDA:?informe SAIDA=/pasta/das/fotos}"
D=$(mktemp -d)
trap 'bash "$AQUI/pilha.sh" descer "$D"; rm -rf "$D"' EXIT
bash "$AQUI/pilha.sh" subir "$D"
SENHAS="$D/saida/senhas" SAIDA="$SAIDA" node "$AQUI/telas.mjs"
