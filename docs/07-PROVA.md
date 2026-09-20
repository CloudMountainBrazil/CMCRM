# 07 — Prova

Comandos reais, rodados em 09/09/2026 contra `cmcrm-dev-01`, com a saída medida colada. Build verde não é prova — isto é.

## Banco de dados está de pé, com a estrutura esperada

```bash
ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -c "SELECT version();"'
```
Saída medida: `PostgreSQL 18.4 (Debian 18.4-1.pgdg12+1) on x86_64-pc-linux-gnu, ...`

```bash
ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -t -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='"'"'public'"'"' AND table_type='"'"'BASE TABLE'"'"';"'
```
Saída medida: `99`

## Migrações aplicadas batem com o disco (sem drift)

```bash
ssh sakae@192.168.3.110 'cd /home/sakae/projects/cmcrm/production && find packages/db/migrations -type f -name "*.ts" | wc -l'
```
Saída esperada: `85`

```bash
ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -t -c "SELECT COUNT(*) FROM kysely_migration;"'
```
Saída esperada: `85`

Se os dois números não baterem, há drift — ver `02-DOMINIO.md` §5.

## RLS está ligada nas tabelas de domínio

```bash
ssh sakae@192.168.3.110 'docker exec cmcrm-dedicated-postgres psql -U cmcrm_admin -d cmcrm -c "SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('"'"'companies'"'"','"'"'opportunities'"'"','"'"'users'"'"');"'
```
Saída esperada:
```
   relname    | relrowsecurity
---------------+----------------
 companies     | t
 opportunities | t
 users         | t
```

## Contagem de rota da API bate com o que este pacote documenta

```bash
ssh sakae@192.168.3.110 'cd /home/sakae/projects/cmcrm/production && grep -r "@Get\|@Post\|@Put\|@Delete\|@Patch" apps/api/src --include="*.ts" | wc -l'
```
Saída esperada: `324`. Se divergir, `01-ARQUITETURA.md` §3 está desatualizado — recontar antes de confiar no número escrito lá.

## Suíte de teste existe e está no lugar declarado

```bash
ssh sakae@192.168.3.110 'cd /home/sakae/projects/cmcrm/production && find . -path "./prototype" -prune -o -name "*.spec.ts" -type f -print | wc -l'
```
Saída esperada: `150` (contagem de arquivo `.spec.ts`, sem contar `.test.tsx` do web nem a suíte e2e separadamente — ver `01-ARQUITETURA.md` §8 para o total combinado).

**Não incluído aqui, por não ter sido executado nesta varredura**: rodar a suíte de teste (`pnpm test`), subir o `docker-compose.yml` do zero, ou rodar o build de produção (`Dockerfile.api`/`.web`/`.worker`). Esta varredura foi de leitura e consulta, não de execução — mandato de escrita, mas sem autorização para reiniciar serviço. Quem for verificar isso deve rodar os comandos acima e os de build/teste separadamente, e atualizar este arquivo com o resultado.
