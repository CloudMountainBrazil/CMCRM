#!/usr/bin/env bash
#
# Backup do banco `cmcrm` da instalação dedicada — Bloqueador 4 da prontidão comercial.
#
# Existe porque, no modelo comercial (banco dentro do host do cliente), perder o container ou
# o volume do Postgres hoje é perder o dado: não há `pg_dump` agendado, nem restauração jamais
# provada. O único timer do produto no host é `cmcrm-purge-e2e.timer`, que EXPURGA — o oposto
# do que este script faz. A exportação de tenant (portabilidade LGPD) não substitui isto: ela
# é seletiva, por tenant, e nunca foi provada em ambiente real.
#
# Este host NÃO tem `pg_dump`/`pg_restore` nativo, e um container efêmero não sobe aqui (Docker
# recusa sem override de AppArmor). Por isso o dump roda DENTRO do container que já existe
# (`cmcrm-dedicated-postgres`, via `docker exec`) — que é exatamente o caminho que uma
# instalação de cliente também tem, já que o compose dedicado sobe o Postgres em container. A
# senha nunca passa pela linha de comando do host nem aparece em `ps`: ela já está no ambiente
# do próprio container (`POSTGRES_PASSWORD`, definida pelo `docker-compose.yml`), e só é lida
# lá dentro, por um `sh -c` que roda no container.
#
# Formato: `-Fc` (custom) — permite restauração seletiva (`pg_restore --list` primeiro, depois
# escolher o que entra) e é o único formato que este script consegue verificar sem precisar de
# uma conexão nova ao banco.
#
# Uso:
#   ./backup.sh
#
# Variáveis de ambiente (todas com padrão sensato; nenhuma é obrigatória):
#   CMCRM_DB_CONTAINER          nome do container do Postgres      (padrão: cmcrm-dedicated-postgres)
#   CMCRM_DB_NAME               banco a copiar                     (padrão: cmcrm)
#   CMCRM_DB_USER               usuário administrativo do Postgres (padrão: cmcrm_admin)
#   CMCRM_BACKUP_DIR            destino dos dumps, FORA do repo    (padrão: /home/sakae/backups-cmcrm/db)
#   CMCRM_BACKUP_RETENCAO_DIAS  janela de retenção, em dias        (padrão: 14)
#
# Sai com 0 só se o dump foi gerado, tem tamanho maior que zero e o `pg_restore --list` o
# reconhece como arquivo íntegro. Qualquer outro caso sai com 1 e diz o motivo — um backup que
# falha em silêncio é pior que backup nenhum, é a mesma família da sonda que mente que esta
# obra acabou de consertar.
set -uo pipefail

CONTAINER="${CMCRM_DB_CONTAINER:-cmcrm-dedicated-postgres}"
DB_NAME="${CMCRM_DB_NAME:-cmcrm}"
DB_USER="${CMCRM_DB_USER:-cmcrm_admin}"
DESTINO="${CMCRM_BACKUP_DIR:-/home/sakae/backups-cmcrm/db}"
RETENCAO_DIAS="${CMCRM_BACKUP_RETENCAO_DIAS:-14}"

CARIMBO="$(date +%Y%m%d-%H%M%S)"
ARQUIVO="${DESTINO}/cmcrm-${DB_NAME}-${CARIMBO}.dump"

# Falha cedo: sem o container de pé, não há de onde copiar.
if ! docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null | grep -q true; then
  echo "ABORTADO: container '$CONTAINER' não está rodando — nada para copiar" >&2
  exit 1
fi

if ! mkdir -p "$DESTINO" 2>/dev/null || [ ! -w "$DESTINO" ]; then
  echo "ABORTADO: destino '$DESTINO' não existe e não pôde ser criado, ou não é gravável" >&2
  exit 1
fi

echo "gerando dump de '$DB_NAME' (container $CONTAINER) em $ARQUIVO"
if ! docker exec "$CONTAINER" sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -U "$1" -d "$2" -Fc' _ "$DB_USER" "$DB_NAME" > "$ARQUIVO"; then
  echo "FALHOU: pg_dump saiu com erro — veja a saída acima" >&2
  rm -f "$ARQUIVO"
  exit 1
fi

TAMANHO="$(stat -c '%s' "$ARQUIVO" 2>/dev/null || echo 0)"
if [ "$TAMANHO" -eq 0 ]; then
  echo "FALHOU: dump saiu com 0 byte — banco vazio não é a causa provável aqui, é defeito" >&2
  rm -f "$ARQUIVO"
  exit 1
fi

# Verificação embutida: um arquivo de tamanho > 0 não prova que é um dump legível. Só
# `pg_restore --list` prova — e não precisa de senha nem de conexão nova, só lê o cabeçalho.
if ! docker exec -i "$CONTAINER" pg_restore --list < "$ARQUIVO" > /dev/null; then
  echo "FALHOU: '$ARQUIVO' não passou em pg_restore --list — dump corrompido, não confie nele" >&2
  rm -f "$ARQUIVO"
  exit 1
fi

echo "OK: dump verificado — $ARQUIVO ($TAMANHO bytes)"

# Retenção: só apaga dump ANTIGO, e só depois de o dump NOVO ter passado nas duas checagens
# acima. Nunca ao contrário — perder o único backup bom por causa de uma execução ruim seria
# trocar um risco pelo outro.
APAGADOS=0
while IFS= read -r -d '' velho; do
  rm -f "$velho"
  APAGADOS=$((APAGADOS + 1))
done < <(find "$DESTINO" -maxdepth 1 -name "cmcrm-${DB_NAME}-*.dump" -mtime "+${RETENCAO_DIAS}" -print0)
echo "retenção: $APAGADOS dump(s) com mais de ${RETENCAO_DIAS} dia(s) removido(s)"
