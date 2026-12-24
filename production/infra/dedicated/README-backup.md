# Backup e restauração — instalação dedicada (Bloqueador 4)

Em 22/12/2026 o `cmcrm-purge-e2e.timer` saiu do repositório: nada de limpeza periódica apaga dado. Onde a unidade já está instalada, remova-a com `sudo systemctl disable --now cmcrm-purge-e2e.timer`. O texto a seguir é o registro da época.

Até aqui o único timer do produto no host era `cmcrm-purge-e2e.timer`, que **expurga** dados —
o oposto de um backup. Não havia `pg_dump` agendado, nem restauração jamais provada em
ambiente real (a exportação de tenant existe, mas é seletiva e só foi testada). No modelo
comercial, com o banco dentro do host do cliente, perder o container ou o volume do Postgres
sem procedimento é perder o dado. `backup.sh` fecha isso.

## Como rodar

```bash
cd production/infra/dedicated
./backup.sh
```

Sem argumento nenhum, ele copia o banco `cmcrm` do container `cmcrm-dedicated-postgres` para
`/home/sakae/backups-cmcrm/db/cmcrm-cmcrm-<carimbo>.dump` (formato custom do `pg_dump`,
`-Fc`), e apaga sozinho o que passou da janela de retenção (14 dias por padrão). Todas as
variáveis abaixo têm padrão sensato — só precisa ser passada se a instalação do cliente for
diferente da atual:

| Variável                      | Para quê                                  | Padrão                          |
|--------------------------------|--------------------------------------------|----------------------------------|
| `CMCRM_DB_CONTAINER`          | container do Postgres                     | `cmcrm-dedicated-postgres`      |
| `CMCRM_DB_NAME`                | banco a copiar                            | `cmcrm`                         |
| `CMCRM_DB_USER`                | usuário administrativo do Postgres        | `cmcrm_admin`                   |
| `CMCRM_BACKUP_DIR`            | destino dos dumps (fora do repositório!)  | `/home/sakae/backups-cmcrm/db`  |
| `CMCRM_BACKUP_RETENCAO_DIAS`  | dias que um dump sobrevive                | `14`                            |

O script sai com **0** só quando o dump foi gerado, tem tamanho maior que zero e passou em
`pg_restore --list` — ou seja, quando dá para confiar nele. Em qualquer outro caso sai com
**1**, apaga o arquivo parcial e diz o motivo na saída de erro. Não há retentativa automática
nem `|| true`: um cron que engole esse código de saída está reintroduzindo o mesmo risco que
este script existe para fechar.

## Como agendar

Este script não instala o próprio cron — é deliberado, para não competir com a forma como cada
cliente já agenda tarefa no host dele. Uma linha típica de `crontab -e` do usuário dono do
compose dedicado:

```
0 3 * * * cd /caminho/do/repo/production/infra/dedicated && ./backup.sh >> /home/sakae/backups-cmcrm/db/backup.log 2>&1
```

## Como restaurar (o que importa de verdade)

Backup que nunca foi restaurado é uma hipótese, não um procedimento. **Nunca restaure por cima
do banco `cmcrm` em produção** — sempre num banco novo, e só promova depois de comparar.

```bash
# 1. banco novo, descartável, nome que não deixa dúvida
docker exec cmcrm-dedicated-postgres sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" createdb -U cmcrm_admin cmcrm_restore_teste'

# 2. restaura o dump nele — nunca em "-d cmcrm"
docker exec -i cmcrm-dedicated-postgres sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_restore -U cmcrm_admin -d cmcrm_restore_teste --no-owner' \
  < /home/sakae/backups-cmcrm/db/cmcrm-cmcrm-<carimbo>.dump

# 3. compara com a origem antes de confiar (tabelas + pelo menos uma tabela com linha)
docker exec cmcrm-dedicated-postgres sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" psql -U cmcrm_admin -d cmcrm_restore_teste -Atc \
   "select count(*) from information_schema.tables where table_schema=\'public\'"'

# 4. banco de teste é descartável — apague depois de conferir
docker exec cmcrm-dedicated-postgres sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" dropdb -U cmcrm_admin cmcrm_restore_teste'
```

Só depois desse ciclo — com os números comparados, não só "o comando não deu erro" — é que um
dump vira candidato a promoção para o lugar do `cmcrm` real, e mesmo aí só com o produto
parado e um segundo backup do estado atual na mão.

## O que a saída significa

- `OK: dump verificado — <caminho> (<bytes> bytes)` — sucesso; o arquivo é seguro para sair do
  host (cópia externa, fita, o que a política de retenção do cliente mandar).
- `ABORTADO: ...` — pré-condição não bateu (container fora do ar, destino sem escrita). Nada
  foi tocado no banco.
- `FALHOU: ...` — o dump foi tentado e não passou numa das checagens (erro do `pg_dump`, 0
  byte, ou reprovado no `pg_restore --list`). O arquivo malformado é removido; não fica um
  backup ruim se fazendo passar por bom.
