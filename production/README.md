# CMCRM — production/

Backend e frontend de **produção** do CMCRM (Gate F, `docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md`). Irmão de `docs/`, `design/` e `prototype/` — nunca dentro de `prototype/`, que continua existindo intacto como protótipo descartável.

## Fase 0 — bootstrap (login real de ponta a ponta)

Cada `.env.example` abaixo precisa virar `.env` (git-ignorado) antes de subir os serviços. `DEV_ORG_ID`/`DEV_USER_EMAIL` têm que bater exatamente entre `packages/db/.env` e `infra/keycloak/.env` — é essa igualdade que faz o claim `org_id` do token virar a linha certa em `organizations` (ADR 0004 §3.1).

```bash
# 1. Postgres real
cp packages/db/.env.example packages/db/.env   # editar senhas
pnpm --filter db db:up
pnpm --filter db bootstrap:roles
pnpm --filter db migrate:up
pnpm --filter db seed:dev-tenant

# 2. Keycloak real
cp infra/keycloak/.env.example infra/keycloak/.env   # editar senhas
pnpm --filter infra-keycloak kc:up
pnpm --filter infra-keycloak bootstrap

# 3. build da lib compartilhada (apps/api importa "db" já compilado)
pnpm --filter db build

# 4. apps
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm --filter api dev     # http://localhost:3000/api (docs em /api/docs)
pnpm --filter web dev     # http://localhost:5173

# 5. login real no navegador em http://localhost:5173/login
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

`cmcrm_retention` existe por um motivo específico: `audit_log` é imutável para a role da
aplicação desde a migration 0013 (só `select, insert`, sem policy de update/delete), e reter
trilha de auditoria é requisito de conformidade. Em vez de dar DELETE a `cmcrm_app` — o que
desfaria a garantia de imutabilidade do ledger para o sistema inteiro — a varredura abre um
pool separado cuja única permissão é apagar linha de `audit_log`, e ainda assim só dentro do
tenant corrente.

Nenhuma política nasce ligada: enquanto o administrador de cada organização não configurar
prazo e ativar em **Administração → Dados e retenção**, a varredura não apaga nada.

Para restaurar um tenant a partir de um arquivo de `GET /privacy/export`:

```bash
pnpm --filter db exec tsx scripts/import-tenant-export.ts <arquivo.json> [--database-url=…]
```

## Estrutura

```
apps/api/          NestJS 11 + Fastify 5 — identity (parcial, só autenticação nesta fase)
apps/web/          evolução do prototype/apps/web — Login OIDC real + App Shell
packages/db/        schema Kysely, migrations, RLS (ADR 0002)
packages/contracts/  tipos gerados de /api/docs-json (openapi-typescript, ADR 0011)
infra/keycloak/      Keycloak real de produção (não cmcrm-spike03-keycloak)
e2e/                 Playwright contra API/web/Keycloak reais
```

`packages/design-system` não existe como diretório aqui — é referenciado pelo `pnpm-workspace.yaml` diretamente em `../prototype/packages/design-system` (dependência de workspace, não cópia — doc 10 §2 item 2).
