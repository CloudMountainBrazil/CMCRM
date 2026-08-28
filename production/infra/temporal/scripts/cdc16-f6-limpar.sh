#!/usr/bin/env bash
# F6 do doc 16 — a limpeza do lado do CMCRM. Ver o cabeçalho do SQL para o porquê do papel.
set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
docker cp "$RAIZ/scripts/cdc16-f6-limpar.sql" cmcrm-prod-postgres:/tmp/cdc16-f6-limpar.sql > /dev/null
docker exec cmcrm-prod-postgres psql -U cmcrm_migrator -d cmcrm_prod -v ON_ERROR_STOP=1 -f /tmp/cdc16-f6-limpar.sql
