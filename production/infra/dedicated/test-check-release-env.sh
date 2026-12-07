#!/usr/bin/env bash
#
# EXT-CRM-01: prova que check-release-env.sh reprova chave do livro das eliminações com dono
# não-root ou modo mais aberto que 0444, e aceita /dev/null (dev). O caso "root:root 0444 em
# diretório 0700" só roda como root (sem root não há como criar o arquivo de dono root).
set -u
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECK="$AQUI/check-release-env.sh"
OK=0; FALHAS=0
passa() { echo "ok   - $1"; OK=$((OK + 1)); }
falha() { echo "FALHA - $1"; FALHAS=$((FALHAS + 1)); }

D="$(mktemp -d)" || exit 1
trap 'rm -rf "$D"' EXIT
chmod 0700 "$D"
printf 'CMCRM_PORT=8080\n' > "$D/semchave.env"
printf 'CMCRM_ERASURE_KEY_FILE=/dev/null\n' > "$D/devnull.env"
printf 'conteudo-de-teste' > "$D/chave"
printf 'CMCRM_ERASURE_KEY_FILE=%s\n' "$D/chave" > "$D/chave.env"

roda() { "$CHECK" "$@" > "$D/saida" 2>&1; }

roda "$D/semchave.env"; [ $? -eq 0 ] && passa "sem a variável: OK" || falha "sem a variável reprovou"
roda "$D/devnull.env"; [ $? -eq 0 ] && passa "/dev/null (dev): OK" || falha "/dev/null reprovou"

# dono não-root (o próprio usuário do teste, quando não é root)
if [ "$(id -u)" -ne 0 ]; then
  chmod 0444 "$D/chave"
  roda "$D/chave.env"; rc=$?
  { [ "$rc" -ne 0 ] && grep -q "dono uid" "$D/saida"; } && passa "dono não-root reprovado" || falha "dono não-root passou (rc=$rc)"
fi

# modo mais aberto que 0444
for modo in 0644 0666; do
  chmod "$modo" "$D/chave"
  roda "$D/chave.env"; rc=$?
  { [ "$rc" -ne 0 ] && grep -q "mais aberto que 0444" "$D/saida"; } && passa "modo $modo reprovado" || falha "modo $modo passou (rc=$rc)"
done

# arquivo inexistente: falha fechada
printf 'CMCRM_ERASURE_KEY_FILE=%s\n' "$D/nao-existe" > "$D/ausente.env"
roda "$D/ausente.env"; [ $? -ne 0 ] && passa "arquivo ausente reprovado (falha fechada)" || falha "arquivo ausente passou"

# o conteúdo da chave nunca aparece na saída
chmod 0644 "$D/chave"; roda "$D/chave.env"
grep -q "conteudo-de-teste" "$D/saida" && falha "conteúdo da chave vazou na saída" || passa "conteúdo da chave não aparece"

# root:root 0444 em diretório 0700: aceito
if [ "$(id -u)" -eq 0 ]; then
  chown root:root "$D/chave"; chmod 0444 "$D/chave"
  roda "$D/chave.env"; [ $? -eq 0 ] && passa "root:root 0444 em diretório 0700: OK" || falha "caso bom reprovou: $(cat "$D/saida")"
else
  echo "pulado - caso root:root 0444 (precisa de root)"
fi

echo "$OK ok, $FALHAS falha(s)"
[ "$FALHAS" -eq 0 ]
