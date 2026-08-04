# Spike 2 do Gate E — PostgreSQL + RLS multi-tenant

Protótipo técnico de validação (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 1 —
Fundação; critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22,
Spike 02). Decisão registrada em `docs/adr/0002-postgresql-rls-multi-tenant.md`.

Não é o backend de produção do Gate F — é a validação que autoriza (ou não) a baseline do
doc 06 §7 antes do PRD executável.

## Sequência

```bash
cp .env.example .env   # editar senhas antes de subir
pnpm install
pnpm db:up              # Postgres 18 + pgvector isolado, porta 127.0.0.1:5544
pnpm bootstrap:roles     # cria a role cmcrm_app (NOSUPERUSER NOBYPASSRLS)
pnpm migrate:up
pnpm seed:tenants        # 2 tenants pequenos, dados legíveis
pnpm test                # suite de isolamento, pooling, jobs, FTS, trgm, pgvector, auditoria
pnpm seed:volume         # ~150 mil empresas em 5 tenants (leva alguns minutos)
pnpm perf:explain perf-tenant-1   # grava perf/RESULTS.md
```

`pnpm db:down` derruba o container; `pnpm db:reset` também apaga o volume.

## Por que isto existe fora de `apps/`

Este pacote roda contra um Postgres isolado (rede/porta/volume próprios, nunca o
`twenty-db-1` do TwentyCRM de referência já rodando em `cmcrm-dev-01`) e não depende do
`web` nem do design system. Fica em `packages/` só para entrar no workspace pnpm e no
`pnpm test` da raiz — não é reexportado por nenhum app.
