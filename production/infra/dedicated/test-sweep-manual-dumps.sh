#!/usr/bin/env bash
#
# EXT-CRM-03: prova que sweep-manual-dumps.sh só apaga o que passou de 7 dias, nunca o rollback
# vigente (o `pre-*` mais novo) e nada fora do padrão. Diretório sintético em mktemp -d.
set -u
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SWEEP="$AQUI/sweep-manual-dumps.sh"
OK=0; FALHAS=0
passa() { echo "ok   - $1"; OK=$((OK + 1)); }
falha() { echo "FALHA - $1"; FALHAS=$((FALHAS + 1)); }

D="$(mktemp -d)" || exit 1
trap 'rm -rf "$D"' EXIT
mkdir "$D/db" "$D/aud5-bkp"
chmod 0755 "$D"
velho() { touch -d '10 days ago' "$1"; }
novo() { touch -d '2 days ago' "$1"; }

: > "$D/pre-publicacao-202611010000.tar.gz"; velho "$D/pre-publicacao-202611010000.tar.gz"
: > "$D/pre-publicacao-202611150000.tar.gz"; velho "$D/pre-publicacao-202611150000.tar.gz"   # vigente (mais novo pre-*), velho
: > "$D/manual.dump"; velho "$D/manual.dump"
: > "$D/recente.sql.gz"; novo "$D/recente.sql.gz"
: > "$D/notas.txt"; velho "$D/notas.txt"                                                   # fora do padrão
: > "$D/db/cmcrm-cmcrm-20261101.dump"; velho "$D/db/cmcrm-cmcrm-20261101.dump"             # subdiretório: não é tocado
: > "$D/aud5-bkp/x"; velho "$D/aud5-bkp"

# 1. ensaio não apaga nada
saida="$("$SWEEP" "$D")"; rc=$?
{ [ "$rc" -eq 0 ] && [ -e "$D/manual.dump" ] && printf '%s' "$saida" | grep -q "apagaria: $D/manual.dump"; } \
  && passa "sem --apply só lista" || falha "ensaio apagou ou não listou: $saida"

# 2. --apply: apaga só o velho do padrão
"$SWEEP" --apply "$D" > /dev/null; rc=$?
[ "$rc" -eq 0 ] && passa "--apply sai 0" || falha "--apply exit=$rc"
[ ! -e "$D/pre-publicacao-202611010000.tar.gz" ] && passa "pre-* antigo (não vigente) apagado" || falha "pre-* antigo ficou"
[ ! -e "$D/manual.dump" ] && passa "dump manual de 10 dias apagado" || falha "manual.dump ficou"
[ ! -e "$D/aud5-bkp" ] && passa "aud*-bkp de 10 dias apagado" || falha "aud5-bkp ficou"
[ -e "$D/pre-publicacao-202611150000.tar.gz" ] && passa "rollback vigente mantido mesmo velho" || falha "rollback vigente foi apagado"
[ -e "$D/recente.sql.gz" ] && passa "arquivo de 2 dias mantido" || falha "arquivo recente apagado"
[ -e "$D/notas.txt" ] && passa "fora do padrão intocado" || falha "notas.txt apagado"
[ -e "$D/db/cmcrm-cmcrm-20261101.dump" ] && passa "subdiretório db/ intocado" || falha "db/ foi tocado"
[ "$(stat -c %a "$D")" = "700" ] && passa "diretório fechado em 0700" || falha "modo do diretório: $(stat -c %a "$D")"

# 3. prazo inválido recusa
CMCRM_MANUAL_DUMP_RETENCAO_DIAS=abc "$SWEEP" "$D" > /dev/null 2>&1; rc=$?
[ "$rc" -ne 0 ] && passa "prazo inválido recusado" || falha "prazo inválido aceito"

echo "$OK ok, $FALHAS falha(s)"
[ "$FALHAS" -eq 0 ]
