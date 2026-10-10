# CMCRM — Arquitetura Inicial (snapshot Conversa 0, 2026-08-10)

Coletado por inspeção somente leitura em `cmcrm-dev-01` (192.168.3.197), repositório
`/home/sakae/projects/cmcrm` (origin `github.com/ASFKM/CMCRM`, privado, branch única `master`).

## Estrutura do monorepo

- `docs/` — 14 documentos normativos `CMCRM_00_*.md` a `CMCRM_13_*.md` (próximo número livre: `14`).
- `design/` — artefatos de design/paineis Artifact.
- (removida em 08/10/2026) a árvore descartável de validação do Gate E — Gate D, protótipo navegável com dados mockados (MSW). **Código descartável,
  fora do escopo do programa**, exceto onde `production/` ainda referencia pacotes dele
  (ex. `design-system`, a confirmar no início da Fase 1).
- `production/` — Gate F, código real. **É o alvo de todas as 6 fases.** Contém:
  - `apps/api` — backend NestJS + Fastify + Kysely + cliente Temporal.
  - `apps/web` — frontend Vite + React 19.2 + TanStack Router.
  - `packages/db/migrations` — 28 migrations Kysely, RLS multi-tenant por `organization_id`
    desde a Fase 0 do Gate F; trigger de auditoria imutável em `0013_analytics_audit.ts`.
  - `e2e/tests/` — 22 specs Playwright (+1 novo não commitado do Copiloto).
  - `infra/dedicated/` — `Dockerfile.api` / `Dockerfile.web` / `Dockerfile.worker` +
    `docker-compose.yml` do modelo de deploy "instalação dedicada". Contexto de build =
    raiz do repo (por causa da dependência no design system, antes da promoção).
- `infra/keycloak/`, `infra/temporal/` — docker-compose de orquestração de dependências de dev.
- `prompts/`, `artifacts/` na raiz — **não existem ainda**; criados por este programa.

## Stack tecnológica

| Camada | Tecnologia |
|---|---|
| Backend | NestJS + Fastify + Kysely (query builder, não ORM completo) |
| Jobs assíncronos | Temporal (worker dedicado em `infra/temporal`) |
| Frontend | Vite + React 19.2 + TanStack Router |
| Design system | Storybook, compartilhado (então ainda na árvore de validação do Gate E) |
| Banco | PostgreSQL, RLS multi-tenant por `organization_id` |
| Auth | Keycloak (OIDC) |
| Testes | Playwright (e2e apenas — 22 specs) |
| Empacotamento | pnpm workspace (`production/`), Node ≥24, pnpm 11.17 |
| TypeScript | `tsconfig.base.json` strict real (`strict`, `noUncheckedIndexedAccess`,
  `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`) |

## Lacunas confirmadas (não hipóteses — observadas diretamente)

- **Sem ESLint, sem Prettier, sem husky/lint-staged** em todo o repositório.
- **Sem `.github/workflows/`** — nenhum CI/CD hoje; tudo roda manualmente no host.
- **Zero testes unitários/integração** (`*.spec.ts`/`*.test.ts` fora de `e2e/` = 0 arquivos,
  nenhuma dependência `vitest`/`jest` em nenhum `package.json`).
- **Sem coverage configurado.** Sem k6/artillery/qualquer teste de carga.
- **Sem `.github/dependabot.yml`** — alerts nativos do GitHub seguem ativos via dependency
  graph, mas 1 alerta HIGH está pendente desde o primeiro push (04/08/2026), nunca investigado.
- **Sem gitleaks/trufflehog** (secret scanning) configurado.
- **Sem logger estruturado** (`pino`/`winston`) nas dependências de `apps/api` — logger é
  provavelmente o `Logger` padrão do Nest / console.
- **Zero observabilidade**: nenhuma menção a OpenTelemetry, Sentry, Prometheus ou Grafana em
  qualquer `package.json` do repo.
- **`apps/api`/`apps/web` não têm script `test` nem `lint`** no `package.json` — só
  `dev`/`start`/`build`(/`typecheck`/`preview`).

## Pontos positivos confirmados

- TypeScript strict de verdade na base — reduz uma classe inteira de bugs antes mesmo do lint.
- `.env.example` presente e consistente em todos os subpacotes — segredo real fica fora do git.
- RLS multi-tenant + trigger de auditoria imutável já são baseline arquitetural, não algo a
  construir do zero nas Fases 3/6 — o trabalho ali é *validar e testar*, não *criar*.
- Runbook de release (`docs/CMCRM_11_RELEASE_READINESS_E_RUNBOOK_v1.0.md`) já documenta e
  valida ao vivo o modelo de deploy "instalação dedicada" (bootstrap 201→409 comprovado).

## Ambientes conhecidos

1. **`cmcrm-dev-01`** (192.168.3.197) — único ambiente de desenvolvimento; onde `git`,
   `pnpm`, Playwright e todo este programa devem rodar.
2. **Instalação dedicada** (1 cliente, Docker Compose isolado) — modelo de produção real,
   único validado ao vivo até o momento.
3. **SaaS multi-tenant compartilhado** — **decisão de produto ainda não tomada**
   (`CMCRM_11` §2.2 registra a lacuna explicitamente: dedicado-por-tenant vs. rota de
   provisionamento nova com auth de operador). Billing/governança de IA via CMSaaS
   (`heartbeat`, `ai-proxy`) já é real. **Nenhuma fase deste programa deve presumir o modelo
   SaaS como definido** — ver decisão D3 em `00-registro-de-decisoes.md`.

## Estado do git no momento da Conversa 0

- Branch `master`, local e `origin/master` alinhados.
- **Working tree sujo**: 11 arquivos modificados + 8 novos não commitados — módulo
  "Copiloto flutuante" (Fase 20 do doc12, ainda não iniciada oficialmente) em progresso,
  incluindo `copilot-widget.spec.ts` novo em `e2e/`.
- Último commit: `05fa32d` (sincronização de painel), precedido por `af47777`/`7f50c27`
  (fechamento da Fase 19 do doc12, 10/08/2026).
- **Isso é um pré-requisito bloqueante para a Fase 1** — ver D4 em
  `00-registro-de-decisoes.md` e a seção "Entradas obrigatórias" do prompt da Fase 1.
