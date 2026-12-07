#!/usr/bin/env bash
#
# Varredura de dumps MANUAIS com dado pessoal — EXT-CRM-03 (decisão do dono, 06/12/2026:
# retenção máxima de 7 dias depois da publicação).
#
# `backup.sh` já apaga os dumps agendados (`cmcrm-<banco>-*.dump`, 14 dias). O que ficava sem
# prazo eram os dumps feitos à mão: `pre-publicacao-*.tar.gz` (PUBLICACAO-DEMO.md §2.4),
# `pre-*.dump`/`.sql.gz`, `aud*-bkp*` das auditorias e as pastas de backup avulsas. Este script
# apaga o que passou do prazo, por nome e por idade (mtime). NUNCA abre o conteúdo.
#
# Regras que não se quebram:
#   - Só aparece na lista o que casa com os padrões abaixo, no primeiro nível de cada diretório.
#     Nada fora do padrão é tocado (nem o subdiretório `db/` do backup agendado).
#   - O ROLLBACK VIGENTE nunca sai: o `pre-*` mais novo de cada diretório fica, qualquer que
#     seja a idade (é o ponto de volta da última publicação; um novo `pre-*` o substitui).
#   - Sem `--apply` só lista (ensaio). Com `--apply` apaga e fecha o diretório em 0700.
#
# Uso:
#   ./sweep-manual-dumps.sh [--apply] [DIRETORIO ...]
#
# Variáveis de ambiente:
#   CMCRM_MANUAL_DUMP_DIRS            diretórios, separados por ':' (padrão: /home/sakae/backups-cmcrm)
#   CMCRM_MANUAL_DUMP_RETENCAO_DIAS   prazo máximo, em dias         (padrão: 7)
#
# Agendar (cron diário, no host, como o dono dos arquivos):
#   17 3 * * *  /caminho/sweep-manual-dumps.sh --apply
set -uo pipefail

APLICAR=0
DIRS=()
for arg in "$@"; do
  case "$arg" in
    --apply) APLICAR=1 ;;
    *) DIRS+=("$arg") ;;
  esac
done
if [ "${#DIRS[@]}" -eq 0 ]; then
  IFS=':' read -r -a DIRS <<< "${CMCRM_MANUAL_DUMP_DIRS:-/home/sakae/backups-cmcrm}"
fi
RETENCAO_DIAS="${CMCRM_MANUAL_DUMP_RETENCAO_DIAS:-7}"
case "$RETENCAO_DIAS" in
  ''|*[!0-9]*) echo "ABORTADO: CMCRM_MANUAL_DUMP_RETENCAO_DIAS deve ser inteiro" >&2; exit 1 ;;
esac

TOTAL=0
for dir in "${DIRS[@]}"; do
  [ -d "$dir" ] || { echo "aviso: '$dir' não existe — pulado" >&2; continue; }

  # Rollback vigente = o `pre-*` mais novo do diretório (nome sem espaço/quebra de linha).
  VIGENTE="$(find "$dir" -maxdepth 1 -mindepth 1 -name 'pre-*' -printf '%T@ %p\n' | sort -rn | head -n 1 | cut -d' ' -f2-)"

  while IFS= read -r -d '' alvo; do
    if [ -n "$VIGENTE" ] && [ "$alvo" = "$VIGENTE" ]; then
      echo "mantido (rollback vigente): $alvo"
      continue
    fi
    if [ "$APLICAR" -eq 1 ]; then
      rm -rf -- "$alvo"
      echo "apagado: $alvo"
    else
      echo "apagaria: $alvo"
    fi
    TOTAL=$((TOTAL + 1))
  done < <(find "$dir" -maxdepth 1 -mindepth 1 \
    \( -name 'pre-*' -o -name 'aud*-bkp*' -o -name '*.dump' -o -name '*.sql' -o -name '*.sql.gz' -o -name '*.tar.gz' \) \
    -mtime "+${RETENCAO_DIAS}" -print0)

  if [ "$APLICAR" -eq 1 ]; then
    chmod 0700 -- "$dir" 2>/dev/null || echo "aviso: não consegui fechar '$dir' em 0700" >&2
  fi
done

if [ "$APLICAR" -eq 1 ]; then
  echo "varredura: $TOTAL item(ns) com mais de ${RETENCAO_DIAS} dia(s) apagado(s)"
else
  echo "ensaio (sem --apply): $TOTAL item(ns) seriam apagados (mais de ${RETENCAO_DIAS} dia(s))"
fi
