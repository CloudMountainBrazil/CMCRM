#!/usr/bin/env bash
#
# AUD12 — backup PRÓPRIO do livro-razão das eliminações (só ids, encadeado por hash), separado do
# dump do Postgres: o livro existe justamente para sobreviver a um restore de dump, então o backup dele
# não pode depender do mesmo ciclo. Copia o volume do worker para CMCRM_LEDGER_BACKUP_DIR (padrão
# /root/cmcrm-erasure-ledger-backup, 0700; arquivos 0600) e confere a cadeia na cópia.
#
# RETENÇÃO: 5 anos (1825 dias). O livro é append-only e pequeno (~250 bytes por eliminação); a cópia
# mais recente basta para restaurar, as anteriores servem para comparar o `head` e provar corte de
# linhas. Nada é apagado antes de 1825 dias. Não use a janela de 14 dias do backup.sh.
#
# Uso: ./backup-erasure-ledger.sh        (agendar diário; ver docs/tecnico/auditoria.md)
set -euo pipefail
WORKER="${CMCRM_WORKER_CONTAINER:-cmcrm-dedicated-worker}"
DEST="${CMCRM_LEDGER_BACKUP_DIR:-/root/cmcrm-erasure-ledger-backup}"
RETENCAO_DIAS="${CMCRM_LEDGER_BACKUP_RETENCAO_DIAS:-1825}"
umask 077
mkdir -p "$DEST"; chmod 700 "$DEST"
docker inspect -f {{.State.Running}} "$WORKER" 2>/dev/null | grep -q true \
  || { echo "ABORTADO: $WORKER não está rodando" >&2; exit 1; }
ARQ="$DEST/erasure-ledger-$(date +%Y%m%d-%H%M%S).tar"
docker exec "$WORKER" tar -C /var/lib/cmcrm -cf - erasure-ledger > "$ARQ"
[ -s "$ARQ" ] || { rm -f "$ARQ"; echo "ABORTADO: cópia vazia" >&2; exit 1; }
tar -tf "$ARQ" >/dev/null || { echo "ABORTADO: tar ilegível" >&2; exit 1; }
sha256sum "$ARQ" > "$ARQ.sha256"
find "$DEST" -name "erasure-ledger-*.tar*" -mtime +"$RETENCAO_DIAS" -delete
echo "ok: $ARQ ($(stat -c %s "$ARQ") bytes)"
