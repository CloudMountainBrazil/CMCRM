# CMCRM — production/

Backend e frontend de **produção** do CMCRM (Gate F, `docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md`). Irmão de `docs/` e `design/`; a árvore descartável de validação do Gate E foi removida do repositório em 08/10/2026.

## Fase 0 — bootstrap (login real de ponta a ponta)

Cada `.env.example` abaixo precisa virar `.env` (git-ignorado) antes de subir os serviços. `DEV_USER_EMAIL`/`DEV_USER_PASSWORD` (em `e2e/.env`) são a conta que a suíte usa para entrar — desde a F4 do doc 17 a credencial é do próprio produto, guardada em `users`, e é `AUTH_JWT_SECRET` (em `apps/api/.env`) que assina o token.

```bash
# 1. Postgres real
cp packages/db/.env.example packages/db/.env   # editar senhas
pnpm --filter db db:up
pnpm --filter db bootstrap:roles
pnpm --filter db migrate:up
pnpm --filter db seed:dev-tenant

# 2. build da lib compartilhada (apps/api importa "db" já compilado)
pnpm --filter db build

# 3. apps
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm --filter api dev     # http://localhost:3000/api (docs em /api/docs)
pnpm --filter web dev     # http://localhost:5173

# 4. login real no navegador em http://localhost:5173/login
#    (ou pnpm --filter e2e-production test, com DEV_USER_EMAIL/DEV_USER_PASSWORD no ambiente)
```

## Retenção de dados (LGPD) — Fase 1 do doc 14

O expurgo por retenção roda como um Schedule do Temporal (uma vez por dia) e precisa de duas
coisas configuradas uma única vez por instalação:

```bash
# 1. a role dedicada da varredura: RETENTION_DATABASE_URL em packages/db/.env e
#    infra/temporal/.env (ver os .env.example), depois
pnpm --filter db migrate:up          # cria a role na migration 0038
pnpm --filter db bootstrap:roles     # sincroniza a senha do .env

# 2. o agendamento diário
pnpm --filter infra-temporal ensure-retention-schedule
```

A trilha de auditoria não é expurgada por prazo (migration `0168`): ela saiu do catálogo, a
role `cmcrm_retention` perdeu a função de expurgo por idade e uma política antiga para
`audit_log` é desligada na migração e ignorada pela varredura. A role e a variável
`RETENTION_DATABASE_URL` continuam necessárias (eliminação de titular e eventos de contingência).

Nenhuma política nasce ligada: enquanto o administrador de cada organização não configurar
prazo e ativar em **Administração → Dados e retenção**, a varredura não apaga nada.

Para restaurar um tenant a partir de um arquivo de `GET /privacy/export`:

```bash
pnpm --filter db exec tsx scripts/import-tenant-export.ts <arquivo.json> [--database-url=…]
```

## Estrutura

```
apps/api/          NestJS 11 + Fastify 5 — identity (parcial, só autenticação nesta fase)
apps/web/          evolução da tela navegável de validação do Gate E — tela de entrada própria + App Shell
packages/db/        schema Kysely, migrations, RLS (ADR 0002)
packages/contracts/  tipos gerados de /api/docs-json (openapi-typescript, ADR 0011)
e2e/                 Playwright contra API/web reais
```

`packages/design-system` mora dentro de `production/packages/design-system` (promovido na doc 19 Fase 0, D07).

## Manual do produto

O manual (usuário e administração) mora em `manuais/` e vai dentro da imagem do web, em `/manuais/`. Como manter: `manuais/README.md`.
