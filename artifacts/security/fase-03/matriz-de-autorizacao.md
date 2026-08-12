# Fase 3 - Matriz de autorizacao completa (apps/api)

Gerada a partir do codigo real de `production/apps/api/src/**/*.controller.ts`, branch `eng/fase-03-seguranca` (HEAD `738c52e`). **Nao amostrada**: 170 rotas HTTP, todas listadas.

## Fatos estruturais

- **Nao existe `APP_GUARD` global** - `src/app.module.ts` e `src/main.ts` nao registram nenhum guard global. Autenticacao e 100% opt-in por rota/classe via `@UseGuards`. Toda rota sem `@UseGuards` e publica de fato, nao "protegida por default".
- Ordem real no NestJS: guard de CLASSE roda antes do de METODO; dentro de `@UseGuards(A, B)`, A antes de B. Em 100% das rotas autenticadas deste projeto `JwtAuthGuard` e o primeiro - nenhum guard de permissao roda sem `request.tenantContext` ja populado a partir do token verificado.
- `JwtAuthGuard` e a UNICA fonte de `organizationId` (claim do token Keycloak). **Nenhum guard le `organization_id` de body, query ou header** - o vetor classico de "guard de tenant depois de guard que ja usou o body" nao existe aqui.
- Isolamento de tenant e Postgres RLS via `withTenant()` (GUC `app.current_org_id` transaction-local, role `cmcrm_app`). Excecoes conhecidas: pool `cmcrm_bootstrap` (so `OrganizationsService.bootstrap`/`hasAnyOrganization`) e `withScheduler()` (policies permissivas em `organizations`, `integration_connections`, `integration_watches`, `integration_custom_email_connections`, `integration_calendar_connections`).

## Comportamento real de cada guard (lido, nao inferido do nome)

| Guard | Arquivo | O que checa de fato | Fail-closed? |
| --- | --- | --- | --- |
| `JwtAuthGuard` | `src/modules/identity/infrastructure/jwt-auth.guard.ts` | Header `Authorization: Bearer` + assinatura/issuer/`org_id` via `KeycloakJwtService.verify`. Popula `tenantContext={organizationId,userId(sub),actorUserId}` e `authClaims`. | **Sim** - 401 em qualquer erro de verificacao. A resolucao de `actorUserId` (linhas 68-86) e deliberadamente tolerante a falha: nao afrouxa autenticacao, so deixa `audit_log.actor_user_id` nulo. |
| `OrgAdminGuard` | `src/modules/permissions/org-admin.guard.ts` | `users.role === 'org_admin'`, casado por e-mail do token, sob `withTenant()`. | **Sim** - `try/catch` (linhas 64-70) converte erro de banco em 403 explicito. |
| `BusinessWriteGuard` | `src/modules/permissions/business-write.guard.ts` | `org_admin` OU `permission_profiles.slug !== 'visualizador'`. Binario, sem recorte de equipe. | **Parcial** - nega por default (`if (!user) return false`), mas **sem `try/catch`**: erro de banco vira 500 nao tratado. Nunca vira 200, entao nao e fail-open, mas e inconsistente com `OrgAdminGuard`. Ver achado #5. |
| `SalesTargetWriteGuard` | `src/modules/permissions/sales-target-write.guard.ts` | `org_admin` OU slug `executivo-comercial`. | **Sim** - `try/catch` -> 403 (linhas 53-56). |
| `AiGovernanceGuard` | `src/modules/permissions/ai-governance.guard.ts` | `org_admin` OU slug `gestor-comercial`. | **Parcial** - mesmo padrao do `BusinessWriteGuard`, sem `try/catch`. Ver achado #5. |
| `ApprovalDeciderGuard` | `src/modules/approvals/approval-decider.guard.ts` | `org_admin` OU slug `gestor-comercial`. | **Parcial** - mesmo padrao, sem `try/catch`. Ver achado #5. |
| `SimpleRateLimitGuard` | `src/modules/cnpj-enrichment/simple-rate-limit.guard.ts` | 20 req/60s por IP, janela deslizante em memoria. **Nao e autenticacao nem autorizacao.** | N/A - `Map` por IP sem expurgo de chave morta (cresce indefinidamente). |
| `CopilotRateLimitGuard` | `src/modules/copilot/copilot-rate-limit.guard.ts` | 12 msg/60s por e-mail do token. **Nao e autenticacao nem autorizacao.** | N/A - mesmo `Map` sem expurgo. |

### Perfis do catalogo (migration 0003 / doc 01 §13)

`org_admin` (role estrutural, superset) | perfis de negocio: `executivo-comercial`, `gestor-comercial`, `pre-vendas`, `visualizador`.

## Matriz completa

### `src/modules/activities/activities.controller.ts` - base `/api/activities`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/activities` | `src/modules/activities/activities.controller.ts`:28 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/activities/:id` | `src/modules/activities/activities.controller.ts`:45 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/activities` | `src/modules/activities/activities.controller.ts`:59 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/activities/:id` | `src/modules/activities/activities.controller.ts`:71 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/ai-agents/ai-agents.controller.ts` - base `/api/ai`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/ai/org-settings` | `src/modules/ai-agents/ai-agents.controller.ts`:21 `getOrgSettings()` | `JwtAuthGuard, AiGovernanceGuard` | admin org **ou** gestor-comercial | Leitura de credencial mascarada + orcamento, aberta a gestor-comercial. |
| PATCH | `/api/ai/org-settings` | `src/modules/ai-agents/ai-agents.controller.ts`:32 `updateOrgSettings()` | `JwtAuthGuard, OrgAdminGuard` | admin org | OK - OrgAdminGuard (BYO key / orcamento). |
| GET | `/api/ai/agents` | `src/modules/ai-agents/ai-agents.controller.ts`:46 `listAgents()` | `JwtAuthGuard, AiGovernanceGuard` | admin org **ou** gestor-comercial |  |
| PATCH | `/api/ai/agents/:agentKey/settings` | `src/modules/ai-agents/ai-agents.controller.ts`:57 `updateAgentSettings()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| POST | `/api/ai/agents/:agentKey/run` | `src/modules/ai-agents/ai-agents.controller.ts`:73 `run()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) | **Achado #3** - permite disparar copiloto/analise-ia/inteligencia-conta sem o rate-limit nem o cooldown aplicados nas rotas dedicadas. |

### `src/modules/ai-analysis/ai-analysis.controller.ts` - base `/api/ai-analysis`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/ai-analysis/run` | `src/modules/ai-analysis/ai-analysis.controller.ts`:18 `run()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| GET | `/api/ai-analysis/runs/:id` | `src/modules/ai-analysis/ai-analysis.controller.ts`:33 `getRun()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | Checa agentKey === analise-ia mas nao dono - qualquer membro le output/evidence da analise de outro (achado #6, org-wide por decisao da Fase 19). |
| POST | `/api/ai-analysis/saved` | `src/modules/ai-analysis/ai-analysis.controller.ts`:44 `save()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/ai-analysis/saved` | `src/modules/ai-analysis/ai-analysis.controller.ts`:56 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/ai-analysis/saved/:id` | `src/modules/ai-analysis/ai-analysis.controller.ts`:64 `getSaved()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| DELETE | `/api/ai-analysis/saved/:id` | `src/modules/ai-analysis/ai-analysis.controller.ts`:72 `removeSaved()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | OK - checa dono OU admin/executivo-comercial no servico. |

### `src/modules/ai-knowledge/ai-knowledge.controller.ts` - base `/api/ai-knowledge`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/ai-knowledge` | `src/modules/ai-knowledge/ai-knowledge.controller.ts`:28 `list()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| POST | `/api/ai-knowledge` | `src/modules/ai-knowledge/ai-knowledge.controller.ts`:42 `create()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/ai-knowledge/:id` | `src/modules/ai-knowledge/ai-knowledge.controller.ts`:54 `update()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |

### `src/modules/ai-memory/ai-memory.controller.ts` - base `/api/ai-memory`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/ai-memory` | `src/modules/ai-memory/ai-memory.controller.ts`:28 `list()` | `JwtAuthGuard, AiGovernanceGuard` | admin org **ou** gestor-comercial |  |
| POST | `/api/ai-memory` | `src/modules/ai-memory/ai-memory.controller.ts`:48 `create()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/ai-memory/:id/archive` | `src/modules/ai-memory/ai-memory.controller.ts`:63 `archive()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |

### `src/modules/ai-runs/ai-runs.controller.ts` - base `/api/ai-runs`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/ai-runs` | `src/modules/ai-runs/ai-runs.controller.ts`:15 `list()` | `JwtAuthGuard, AiGovernanceGuard` | admin org **ou** gestor-comercial |  |
| GET | `/api/ai-runs/:id` | `src/modules/ai-runs/ai-runs.controller.ts`:31 `findById()` | `JwtAuthGuard, AiGovernanceGuard` | admin org **ou** gestor-comercial |  |

### `src/modules/analytics/analytics.controller.ts` - base `/api/analytics`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/analytics/pipeline-overview` | `src/modules/analytics/analytics.controller.ts`:21 `pipelineOverview()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/analytics/pipeline-risk` | `src/modules/analytics/analytics.controller.ts`:32 `pipelineRisk()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/analytics/data-quality` | `src/modules/analytics/analytics.controller.ts`:47 `dataQuality()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/analytics/closing-metrics` | `src/modules/analytics/analytics.controller.ts`:58 `closingMetrics()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/analytics/seller-activity` | `src/modules/analytics/analytics.controller.ts`:74 `sellerActivity()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/analytics/lead-origin-performance` | `src/modules/analytics/analytics.controller.ts`:90 `leadOriginPerformance()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/analytics/forecast` | `src/modules/analytics/analytics.controller.ts`:101 `forecast()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |

### `src/modules/approvals/approvals.controller.ts` - base `/api/approvals`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/approvals` | `src/modules/approvals/approvals.controller.ts`:19 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/approvals/:id` | `src/modules/approvals/approvals.controller.ts`:30 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/approvals/proposal-submissions` | `src/modules/approvals/approvals.controller.ts`:42 `submitProposal()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/approvals/:id/items/:itemId` | `src/modules/approvals/approvals.controller.ts`:57 `decideItem()` | `JwtAuthGuard, BusinessWriteGuard, ApprovalDeciderGuard` | admin org **ou** gestor-comercial | OK - decideItem valida que itemId pertence a :id e herda escopo de proposals/leads/opportunities. |

### `src/modules/audit/audit.controller.ts` - base `/api/audit-log`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/audit-log` | `src/modules/audit/audit.controller.ts`:22 `list()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |

### `src/modules/billing/billing.controller.ts` - base `/api/billing`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/billing/ai-governance` | `src/modules/billing/billing.controller.ts`:20 `getAiGovernanceStatus()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | Expoe orcamento/consumo de IA da org a qualquer membro (achado #9). |
| POST | `/api/billing/ai-proxy-test` | `src/modules/billing/billing.controller.ts`:31 `runAiProxyTest()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |

### `src/modules/calendar-events/calendar-events.controller.ts` - base `/api/calendar-events`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/calendar-events` | `src/modules/calendar-events/calendar-events.controller.ts`:35 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | **IDOR (achado #1)** - `list()` nao filtra por `owner_user_id`; `ownerUserId` e query param OPCIONAL controlado pelo cliente. Qualquer membro ve a agenda de todos. |
| GET | `/api/calendar-events/:id` | `src/modules/calendar-events/calendar-events.controller.ts`:50 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | **IDOR (achado #1)** - `findById` sem checagem de dono. |
| POST | `/api/calendar-events` | `src/modules/calendar-events/calendar-events.controller.ts`:58 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/calendar-events/:id` | `src/modules/calendar-events/calendar-events.controller.ts`:73 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) | **IDOR (achado #1)** - edita evento de outro usuario e faz write-back no Google/Outlook DELE. |
| DELETE | `/api/calendar-events/:id` | `src/modules/calendar-events/calendar-events.controller.ts`:88 `remove()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) | **IDOR (achado #1)** - apaga evento no calendario externo real de outro usuario. |

### `src/modules/cnpj-enrichment/cnpj-enrichment.controller.ts` - base `/api/cnpj-enrichment` - **guard de classe: `SimpleRateLimitGuard`**

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/cnpj-enrichment/lookup` | `src/modules/cnpj-enrichment/cnpj-enrichment.controller.ts`:29 `lookup()` | `SimpleRateLimitGuard` *(guard de classe)* | **PUBLICO** (so rate-limit por IP) | **Achado #2** - sem sessao, proxy para BrasilAPI. |
| POST | `/api/cnpj-enrichment/extract` | `src/modules/cnpj-enrichment/cnpj-enrichment.controller.ts`:44 `extract()` | `SimpleRateLimitGuard` *(guard de classe)* | **PUBLICO** (so rate-limit por IP) | **Achado #2** - sem sessao, chama OpenAI com a chave da plataforma (custo real). |

### `src/modules/communications/communications-webhook.controller.ts` - base `/api/communications/webhook`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/communications/webhook` | `src/modules/communications/communications-webhook.controller.ts`:43 `verify()` | **(nenhum)** | **PUBLICO / sem autenticacao** |  |
| POST | `/api/communications/webhook` | `src/modules/communications/communications-webhook.controller.ts`:72 `receive()` | **(nenhum)** | **PUBLICO / sem autenticacao** |  |

### `src/modules/communications/communications.controller.ts` - base `/api/communications`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/communications` | `src/modules/communications/communications.controller.ts`:32 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/communications/:id` | `src/modules/communications/communications.controller.ts`:55 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/communications/:id/messages` | `src/modules/communications/communications.controller.ts`:69 `listMessages()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/communications/messages/:messageId/attachments/:attachmentId` | `src/modules/communications/communications.controller.ts`:81 `getAttachmentContent()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | OK - valida anexo->mensagem->conversa e reaplica o escopo de findById. |
| PATCH | `/api/communications/:id` | `src/modules/communications/communications.controller.ts`:111 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/communications/:id/claim` | `src/modules/communications/communications.controller.ts`:124 `claim()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| POST | `/api/communications/:id/messages` | `src/modules/communications/communications.controller.ts`:138 `sendMessage()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/companies/companies.controller.ts` - base `/api/companies`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/companies` | `src/modules/companies/companies.controller.ts`:36 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/companies/:id` | `src/modules/companies/companies.controller.ts`:47 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/companies` | `src/modules/companies/companies.controller.ts`:55 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/companies/:id` | `src/modules/companies/companies.controller.ts`:70 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| GET | `/api/companies/:id/account-intelligence` | `src/modules/companies/companies.controller.ts`:86 `getAccountIntelligence()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | Devolve a linha inteira de ai_runs (output/evidence/inputSnapshot/custo) contornando o AiGovernanceGuard de GET /api/ai-runs/:id (achado #6). |
| POST | `/api/companies/:id/account-intelligence/enrich` | `src/modules/companies/companies.controller.ts`:98 `enrichAccountIntelligence()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| POST | `/api/companies/import` | `src/modules/companies/companies.controller.ts`:125 `importCsv()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/copilot/copilot.controller.ts` - base `/api/copilot`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/copilot/conversations` | `src/modules/copilot/copilot.controller.ts`:19 `createConversation()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/copilot/conversations` | `src/modules/copilot/copilot.controller.ts`:34 `listConversations()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/copilot/conversations/:id` | `src/modules/copilot/copilot.controller.ts`:45 `getConversation()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/copilot/conversations/:id/messages` | `src/modules/copilot/copilot.controller.ts`:60 `sendMessage()` | `JwtAuthGuard, BusinessWriteGuard, CopilotRateLimitGuard` | membro org com escrita (tudo menos visualizador) | CopilotRateLimitGuard roda POR ULTIMO (depois de 2 round-trips no banco) - achado #7. |
| GET | `/api/copilot/runs/:runId` | `src/modules/copilot/copilot.controller.ts`:78 `getRunStatus()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | OK - valida agente + dono da conversa associada. |

### `src/modules/documents/documents.controller.ts` - base `/api/documents`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/documents` | `src/modules/documents/documents.controller.ts`:27 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/documents/:id` | `src/modules/documents/documents.controller.ts`:42 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/documents/:id/download-url` | `src/modules/documents/documents.controller.ts`:56 `getDownloadUrl()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/documents` | `src/modules/documents/documents.controller.ts`:79 `upload()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/economic-groups/economic-groups.controller.ts` - base `/api/economic-groups`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/economic-groups` | `src/modules/economic-groups/economic-groups.controller.ts`:33 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/economic-groups/:id` | `src/modules/economic-groups/economic-groups.controller.ts`:47 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/economic-groups` | `src/modules/economic-groups/economic-groups.controller.ts`:62 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/economic-groups/:id` | `src/modules/economic-groups/economic-groups.controller.ts`:72 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| POST | `/api/economic-groups/:id/companies` | `src/modules/economic-groups/economic-groups.controller.ts`:86 `linkCompany()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| DELETE | `/api/economic-groups/:id/companies/:companyId` | `src/modules/economic-groups/economic-groups.controller.ts`:101 `unlinkCompany()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| POST | `/api/economic-groups/:id/key-people` | `src/modules/economic-groups/economic-groups.controller.ts`:113 `addKeyPerson()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| DELETE | `/api/economic-groups/:id/key-people/:personId` | `src/modules/economic-groups/economic-groups.controller.ts`:125 `removeKeyPerson()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/health/health.controller.ts` - base `/api/health`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/health` | `src/modules/health/health.controller.ts`:7 `getHealth()` | **(nenhum)** | **PUBLICO / sem autenticacao** |  |

### `src/modules/identity/identity.controller.ts` - base `/api/session`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/session` | `src/modules/identity/identity.controller.ts`:21 `getSession()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |

### `src/modules/integrations/calendar-connections/calendar-connections.controller.ts` - base `/api/integrations/calendar`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/integrations/calendar/organization` | `src/modules/integrations/calendar-connections/calendar-connections.controller.ts`:22 `getOrgConnection()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| POST | `/api/integrations/calendar/organization/connect` | `src/modules/integrations/calendar-connections/calendar-connections.controller.ts`:32 `connectOrg()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| DELETE | `/api/integrations/calendar/organization` | `src/modules/integrations/calendar-connections/calendar-connections.controller.ts`:43 `disconnectOrg()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| GET | `/api/integrations/calendar/me` | `src/modules/integrations/calendar-connections/calendar-connections.controller.ts`:51 `getPersonalConnection()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/integrations/calendar/me/connect` | `src/modules/integrations/calendar-connections/calendar-connections.controller.ts`:64 `connectPersonal()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| DELETE | `/api/integrations/calendar/me` | `src/modules/integrations/calendar-connections/calendar-connections.controller.ts`:75 `disconnectPersonal()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |

### `src/modules/integrations/custom-email/custom-email-integration.controller.ts` - base `/api/integrations/custom-email`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/integrations/custom-email/organization` | `src/modules/integrations/custom-email/custom-email-integration.controller.ts`:25 `getOrgConnection()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/integrations/custom-email/organization` | `src/modules/integrations/custom-email/custom-email-integration.controller.ts`:33 `saveOrgConnection()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| DELETE | `/api/integrations/custom-email/organization` | `src/modules/integrations/custom-email/custom-email-integration.controller.ts`:47 `disconnectOrgConnection()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| GET | `/api/integrations/custom-email/me` | `src/modules/integrations/custom-email/custom-email-integration.controller.ts`:55 `getPersonalConnection()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| PATCH | `/api/integrations/custom-email/me` | `src/modules/integrations/custom-email/custom-email-integration.controller.ts`:66 `savePersonalConnection()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| DELETE | `/api/integrations/custom-email/me` | `src/modules/integrations/custom-email/custom-email-integration.controller.ts`:81 `disconnectPersonalConnection()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |

### `src/modules/integrations/integrations-oauth.controller.ts` - base `/api/integrations`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/integrations/google/callback` | `src/modules/integrations/integrations-oauth.controller.ts`:31 `googleCallback()` | **(nenhum)** | **PUBLICO / sem autenticacao** |  |
| GET | `/api/integrations/microsoft/callback` | `src/modules/integrations/integrations-oauth.controller.ts`:43 `microsoftCallback()` | **(nenhum)** | **PUBLICO / sem autenticacao** |  |

### `src/modules/integrations/integrations-webhook.controller.ts` - base `/api/integrations`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/integrations/google/pubsub` | `src/modules/integrations/integrations-webhook.controller.ts`:56 `googlePubsub()` | **(nenhum)** | **PUBLICO / sem autenticacao** |  |
| POST | `/api/integrations/microsoft/notifications` | `src/modules/integrations/integrations-webhook.controller.ts`:121 `microsoftNotifications()` | **(nenhum)** | **PUBLICO / sem autenticacao** |  |

### `src/modules/integrations/integrations.controller.ts` - base `/api/integrations`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/integrations` | `src/modules/integrations/integrations.controller.ts`:17 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/integrations/google/connect` | `src/modules/integrations/integrations.controller.ts`:28 `connectGoogle()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| POST | `/api/integrations/microsoft/connect` | `src/modules/integrations/integrations.controller.ts`:39 `connectMicrosoft()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| DELETE | `/api/integrations/:provider` | `src/modules/integrations/integrations.controller.ts`:54 `disconnect()` | `JwtAuthGuard, OrgAdminGuard` | admin org | OK - OrgAdminGuard. |

### `src/modules/jobs/jobs.controller.ts` - base `/api/jobs`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/jobs/active` | `src/modules/jobs/jobs.controller.ts`:15 `active()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | job_runs **nao tem RLS nem organization_id** (migration 0032) e e lido fora de withTenant() (achado #4). |

### `src/modules/leads/leads.controller.ts` - base `/api/leads`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/leads` | `src/modules/leads/leads.controller.ts`:19 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/leads/:id` | `src/modules/leads/leads.controller.ts`:27 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/leads` | `src/modules/leads/leads.controller.ts`:39 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/leads/:id` | `src/modules/leads/leads.controller.ts`:50 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| POST | `/api/leads/:id/convert` | `src/modules/leads/leads.controller.ts`:63 `convert()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/meetings/meetings.controller.ts` - base `/api/meetings`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/meetings` | `src/modules/meetings/meetings.controller.ts`:29 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/meetings/today` | `src/modules/meetings/meetings.controller.ts`:44 `listToday()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/meetings/:id` | `src/modules/meetings/meetings.controller.ts`:54 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/meetings` | `src/modules/meetings/meetings.controller.ts`:69 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| POST | `/api/meetings/:id/recording` | `src/modules/meetings/meetings.controller.ts`:85 `uploadRecording()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/notifications/notifications.controller.ts` - base `/api/notifications`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/notifications` | `src/modules/notifications/notifications.controller.ts`:15 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| PATCH | `/api/notifications/:id/read` | `src/modules/notifications/notifications.controller.ts`:25 `markRead()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |

### `src/modules/opportunities/opportunities.controller.ts` - base `/api/opportunities`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/opportunities` | `src/modules/opportunities/opportunities.controller.ts`:29 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/opportunities/:id` | `src/modules/opportunities/opportunities.controller.ts`:45 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/opportunities` | `src/modules/opportunities/opportunities.controller.ts`:59 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/opportunities/:id` | `src/modules/opportunities/opportunities.controller.ts`:73 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/opportunities/:id/stage` | `src/modules/opportunities/opportunities.controller.ts`:88 `moveStage()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| GET | `/api/opportunities/:id/sla-events` | `src/modules/opportunities/opportunities.controller.ts`:104 `listSlaEvents()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |

### `src/modules/organizations/organizations.controller.ts` - base `/api/organizations`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/organizations/bootstrap-status` | `src/modules/organizations/organizations.controller.ts`:19 `bootstrapStatus()` | **(nenhum)** | **PUBLICO / sem autenticacao** | Vaza estado de instalacao a anonimo (informativo). |
| GET | `/api/organizations/me` | `src/modules/organizations/organizations.controller.ts`:28 `findMine()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/organizations/bootstrap` | `src/modules/organizations/organizations.controller.ts`:36 `bootstrap()` | **(nenhum)** | **PUBLICO / sem autenticacao** | Singleton + advisory lock no servico (organizations.service.ts:210-280). ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true desarma a checagem - so dev/e2e (achado #8). |
| PATCH | `/api/organizations/me/whatsapp-config` | `src/modules/organizations/organizations.controller.ts`:45 `updateWhatsappConfig()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/organizations/me/approval-settings` | `src/modules/organizations/organizations.controller.ts`:59 `updateApprovalSettings()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/organizations/me/email-signature-template` | `src/modules/organizations/organizations.controller.ts`:73 `updateEmailSignatureTemplate()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |

### `src/modules/people/people.controller.ts` - base `/api/people`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/people` | `src/modules/people/people.controller.ts`:28 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/people/:id` | `src/modules/people/people.controller.ts`:43 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/people` | `src/modules/people/people.controller.ts`:51 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/people/:id` | `src/modules/people/people.controller.ts`:62 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| POST | `/api/people/:id/companies` | `src/modules/people/people.controller.ts`:74 `linkCompany()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/permissions/permission-profiles.controller.ts` - base `/api/permission-profiles`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/permission-profiles` | `src/modules/permissions/permission-profiles.controller.ts`:14 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | permission_profiles sem RLS (catalogo global, migration 0003) - correto. |

### `src/modules/pipelines/pipelines.controller.ts` - base `/api/pipelines`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/pipelines` | `src/modules/pipelines/pipelines.controller.ts`:27 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/pipelines` | `src/modules/pipelines/pipelines.controller.ts`:38 `createPipeline()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/pipelines/:id` | `src/modules/pipelines/pipelines.controller.ts`:46 `renamePipeline()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/pipelines/:id/default` | `src/modules/pipelines/pipelines.controller.ts`:58 `setDefaultPipeline()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| POST | `/api/pipelines/:pipelineId/stages` | `src/modules/pipelines/pipelines.controller.ts`:69 `createStage()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/pipelines/stages/:id` | `src/modules/pipelines/pipelines.controller.ts`:81 `updateStage()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/pipelines/stages/:id/order` | `src/modules/pipelines/pipelines.controller.ts`:96 `reorderStage()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/pipelines/stages/:id/active` | `src/modules/pipelines/pipelines.controller.ts`:111 `setStageActive()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |

### `src/modules/platform-operations/platform-operations.controller.ts` - base `/api/platform-operations`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/platform-operations/status` | `src/modules/platform-operations/platform-operations.controller.ts`:21 `getStatus()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | platform_installation_status sem RLS (migration 0014) - por design 1 org/instalacao. |

### `src/modules/products/products.controller.ts` - base `/api/products`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/products` | `src/modules/products/products.controller.ts`:28 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/products/:id` | `src/modules/products/products.controller.ts`:38 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/products` | `src/modules/products/products.controller.ts`:46 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/products/:id` | `src/modules/products/products.controller.ts`:57 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| DELETE | `/api/products/:id` | `src/modules/products/products.controller.ts`:69 `remove()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/proposals/proposals.controller.ts` - base `/api/proposals`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/proposals` | `src/modules/proposals/proposals.controller.ts`:28 `listByOpportunity()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/proposals/:id` | `src/modules/proposals/proposals.controller.ts`:43 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/proposals` | `src/modules/proposals/proposals.controller.ts`:55 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/proposals/:id` | `src/modules/proposals/proposals.controller.ts`:70 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/report-definitions/report-definitions.controller.ts` - base `/api/report-definitions`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/report-definitions` | `src/modules/report-definitions/report-definitions.controller.ts`:18 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/report-definitions` | `src/modules/report-definitions/report-definitions.controller.ts`:28 `create()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/report-definitions/preview` | `src/modules/report-definitions/report-definitions.controller.ts`:43 `preview()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/report-definitions/:id/data` | `src/modules/report-definitions/report-definitions.controller.ts`:58 `getData()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| DELETE | `/api/report-definitions/:id` | `src/modules/report-definitions/report-definitions.controller.ts`:73 `remove()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) | OK - checa dono OU admin/executivo-comercial no servico. |

### `src/modules/sales-targets/sales-targets.controller.ts` - base `/api/sales-targets`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/sales-targets` | `src/modules/sales-targets/sales-targets.controller.ts`:17 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/sales-targets` | `src/modules/sales-targets/sales-targets.controller.ts`:28 `create()` | `JwtAuthGuard, SalesTargetWriteGuard` | admin org **ou** executivo-comercial |  |
| DELETE | `/api/sales-targets/:id` | `src/modules/sales-targets/sales-targets.controller.ts`:43 `remove()` | `JwtAuthGuard, SalesTargetWriteGuard` | admin org **ou** executivo-comercial |  |

### `src/modules/tasks/tasks.controller.ts` - base `/api/tasks`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/tasks/me/day` | `src/modules/tasks/tasks.controller.ts`:29 `myDay()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/tasks` | `src/modules/tasks/tasks.controller.ts`:39 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/tasks/:id` | `src/modules/tasks/tasks.controller.ts`:62 `findById()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/tasks` | `src/modules/tasks/tasks.controller.ts`:74 `create()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/tasks/:id` | `src/modules/tasks/tasks.controller.ts`:88 `update()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |
| PATCH | `/api/tasks/:id/complete` | `src/modules/tasks/tasks.controller.ts`:101 `complete()` | `JwtAuthGuard, BusinessWriteGuard` | membro org com escrita (tudo menos visualizador) |  |

### `src/modules/today/today.controller.ts` - base `/api/today`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/today/metrics` | `src/modules/today/today.controller.ts`:15 `getMetrics()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| GET | `/api/today/recommendations` | `src/modules/today/today.controller.ts`:26 `getRecommendations()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |

### `src/modules/users-teams/teams.controller.ts` - base `/api/teams`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/teams` | `src/modules/users-teams/teams.controller.ts`:15 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/teams` | `src/modules/users-teams/teams.controller.ts`:23 `create()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |

### `src/modules/users-teams/users.controller.ts` - base `/api/users`

| Metodo | Rota | Controller:linha (handler) | Guards na ordem real | Perfil esperado | Observacao |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/users` | `src/modules/users-teams/users.controller.ts`:18 `list()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| PATCH | `/api/users/me` | `src/modules/users-teams/users.controller.ts`:26 `updateMyProfile()` | `JwtAuthGuard` | membro org (qualquer perfil autenticado) |  |
| POST | `/api/users/invite` | `src/modules/users-teams/users.controller.ts`:41 `invite()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |
| PATCH | `/api/users/:id/assignment` | `src/modules/users-teams/users.controller.ts`:52 `updateAssignment()` | `JwtAuthGuard, OrgAdminGuard` | admin org |  |

## Rotas SEM nenhum guard de autenticacao (13 de 170)

| Rota | Intencional? | Controle compensatorio real verificado no codigo |
| --- | --- | --- |
| `GET /api/health` | Sim | Nenhum dado sensivel. |
| `GET /api/organizations/bootstrap-status` | Sim | Devolve so `{hasAnyOrganization:boolean}`; usado para escolher `/setup` vs `/login`. Vaza estado de instalacao a anonimo (informativo). |
| `POST /api/organizations/bootstrap` | Sim (nao ha sessao antes do 1o tenant) | **Singleton real no servico**: `hasAnyOrganization()` antes + releitura sob `pg_advisory_xact_lock(727001)` DENTRO da transacao (`organizations.service.ts:210-281`). O buraco historico (sequestro de usuario Keycloak de outra org) esta fechado. Ver achado #8 para o residual. |
| `POST /api/cnpj-enrichment/lookup` | Parcial | Apenas `SimpleRateLimitGuard` (20/min/IP). Ver achado #2. |
| `POST /api/cnpj-enrichment/extract` | **Nao** | Apenas `SimpleRateLimitGuard`. Consome credito real de OpenAI da plataforma. Ver achado #2. |
| `GET /api/communications/webhook` | Sim | `hub.verify_token` comparado com `timingSafeEqual` contra `META_WEBHOOK_VERIFY_TOKEN`; 403 se a env faltar. Correto. |
| `POST /api/communications/webhook` | Sim | HMAC-SHA256 de `X-Hub-Signature-256` sobre `rawBody`, `timingSafeEqual`; 401 se `META_APP_SECRET` ausente. Correto. |
| `GET /api/integrations/google/callback` | Sim | `state` opaco (`randomUUID`) de uso unico, resolvido em `integration_connections`/`integration_calendar_connections`; sem `state` valido -> redirect de erro. Ver achado #10. |
| `GET /api/integrations/microsoft/callback` | Sim | Idem. Ver achado #10. |
| `POST /api/integrations/google/pubsub` | Sim | JWT OIDC do Google verificado contra JWKS real + issuer + audience (`jose`); 401 se `GOOGLE_PUBSUB_PUSH_AUDIENCE` ausente. Correto. |
| `POST /api/integrations/microsoft/notifications` | Sim | `clientState` cifrado (AES-256-GCM) comparado com `timingSafeEqual`; handshake `validationToken` ecoado (exigencia do Graph). Correto. |
| `GET /api/docs` + `/api/docs-json` (Swagger) | **Nao** | `SwaggerModule.setup("api/docs", ...)` em `src/main.ts:87`, sem condicional de ambiente nem guard. Ver achado #11. |

## Endpoints administrativos / de setup - varredura dedicada

Todos os endpoints de administracao, setup e configuracao foram enumerados e conferidos individualmente. **Nenhum residual analogo ao bootstrap sem singleton** foi encontrado:

- `PATCH /api/organizations/me/*` (whatsapp-config, approval-settings, email-signature-template): `OrgAdminGuard`, escrevem sempre `where id = tenantContext.organizationId`.
- `POST /api/users/invite`, `PATCH /api/users/:id/assignment`, `POST /api/teams`: `OrgAdminGuard`.
- `PATCH /api/ai/org-settings`, `PATCH /api/ai/agents/:agentKey/settings`, `POST/PATCH /api/ai-knowledge`, `PATCH /api/ai-memory/:id/archive`: `OrgAdminGuard`.
- `POST/PATCH /api/pipelines*`: `OrgAdminGuard` (exceto `GET`, aberto a membro).
- `POST /api/integrations/{google,microsoft}/connect`, `DELETE /api/integrations/:provider`, `*/organization` de calendar/custom-email: `OrgAdminGuard`.
- `GET /api/audit-log`: `OrgAdminGuard`.
- `POST /api/billing/ai-proxy-test`: `OrgAdminGuard`.
- Nao existe rota de seed, impersonation, "reset", "debug" ou service-to-service com token estatico em nenhum controller.

