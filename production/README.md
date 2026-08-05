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
