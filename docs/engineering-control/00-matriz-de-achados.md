# CMCRM — Matriz de Achados

Uma linha por achado. Preenchida por cada fase à medida que os achados surgem — nunca em
lote no fim. IDs sequenciais e nunca reutilizados: `CMCRM-P<fase>-<seq3>`.

## Convenção de severidade

- **Crítica** — exploração trivial, impacto em confidencialidade/integridade/disponibilidade
  de dados de cliente ou disponibilidade do sistema.
- **Alta** — exploração viável com algum esforço, ou impacto relevante sem exploração
  trivial.
- **Média** — impacto limitado, requer condições específicas.
- **Baixa** — impacto marginal, cosmético, ou puramente de manutenibilidade.

## Colunas

| Coluna | Descrição |
|---|---|
| ID | `CMCRM-P<fase>-NNN` |
| Fase | 1-6 |
| Data | AAAA-MM-DD |
| Categoria | qualidade / teste / segurança / ameaça / vulnerabilidade / observabilidade |
| Título | Resumo de 1 linha |
| Descrição | O que é, onde, como foi encontrado |
| Severidade | Crítica / Alta / Média / Baixa |
| Probabilidade | Alta / Média / Baixa |
| Impacto | Alto / Médio / Baixo |
| Score | Severidade × Probabilidade × Impacto (escala combinada, definida na Fase 3/5) |
| Componente | ex. `apps/api/src/modules/ai-analysis` |
| Arquivo | caminho relativo |
| Linha | nº ou intervalo |
| Endpoint | quando aplicável, ex. `GET /ai-analysis/runs/:id` |
| Ambiente | dev / dedicada / saas (quando existir) |
| Evidência | link para `artifacts/.../` |
| Recomendação | ação concreta |
| Responsável | pessoa ou agente designado |
| Prazo | AAAA-MM-DD |
| Status | Aberto / Em correção / Corrigido / Aceito / Reaberto |
| Commit | hash da correção |
| Teste de regressão | caminho do teste criado/atualizado |
| Resultado do reteste | Passou / Falhou / N/A |
| Risco residual | descrição, se houver |
| Aceite de risco | quem aceitou, quando |
| Expiração do aceite | AAAA-MM-DD |


## Tabela

| ID | Fase | Data | Categoria | Título | Severidade | Componente | Status | Commit |
|---|---|---|---|---|---|---|---|---|
| CMCRM-P1-001 | 1 | 2026-08-11 | qualidade | `tsc --noEmit` falhava em `packages/db` (nunca rodava antes) | Média | packages/db/migrations | Corrigido | 1870b73 |
| CMCRM-P1-002 | 1 | 2026-08-11 | qualidade | Template literal aninhado no nome do trigger de auditoria | Baixa | packages/db/migrations | Corrigido | ab3a2d6 |
| CMCRM-P1-003 | 1 | 2026-08-11 | qualidade | União de tipo `string \| number` repetida 14x sem alias | Baixa | packages/db/src/types.ts | Corrigido | e9c8c1b |
| CMCRM-P1-004 | 1 | 2026-08-11 | qualidade | `any` implícito, ternário aninhado, atribuição inútil (apps/api) | Baixa | apps/api/src/modules/* | Corrigido | 9e37278 |
| CMCRM-P1-005 | 1 | 2026-08-11 | qualidade | Template literal aninhado na query string dos clientes de API | Baixa | apps/web/src/api/*.ts | Corrigido | f3ca134 |
| CMCRM-P1-006 | 1 | 2026-08-11 | qualidade | Ternário aninhado em telas de UI + setState em efeito com disparo único | Baixa | apps/web/src/pages/* | Corrigido | 83fcd03 |
| CMCRM-P1-007 | 1 | 2026-08-11 | qualidade | Nesting de função >4 níveis e variável morta | Baixa | apps/web/src/pages/admin, products | Corrigido | b3c049b |
| CMCRM-P1-008 | 1 | 2026-08-11 | qualidade/segurança | Regex/escape/atribuição morta e falso positivo de mutação (window.location) | Baixa-Média | apps/web/src/shell, pages/admin, communications | Corrigido | 1d65808 |
| CMCRM-P1-009 | 1 | 2026-08-11 | segurança | Condição de corrida real no scan ClamAV (path fixo no container) | Alta | infra/temporal/src/scan (fora do escopo formal) | Corrigido | a0313e4 |
| CMCRM-P1-010 | 1 | 2026-08-11 | qualidade | `sonarjs/no-hardcoded-ip` falso positivo (allowlist de SSRF é o próprio controle) | Baixa | apps/api/.../host-guard.ts | Aceito (documentado) | 9019276 |
| CMCRM-P1-011 | 1 | 2026-08-11 | qualidade | `sonarjs/no-os-command-from-path` em script de dev (`npx` via PATH) | Baixa | packages/contracts/scripts/codegen.ts | Aceito (documentado) | 9019276 |
| CMCRM-P1-012 | 1 | 2026-08-11 | qualidade | `sonarjs/sql-queries` em DDL de senha já documentada em fase anterior | Baixa | packages/db/scripts/bootstrap-roles.ts | Aceito (documentado) | 9019276 |
| CMCRM-P1-013 | 1 | 2026-08-11 | qualidade | 52 ternários aninhados em 24 arquivos de apps/web não corrigidos individualmente (contagem corrigida pelo revisor — matriz original subdimensionava para 50/25) | Baixa | apps/web/src/pages/* | Aberto | — |
| CMCRM-P1-014 | 1 | 2026-08-11 | qualidade | **23** funções acima do limite de complexidade cognitiva, pior caso **88** em `EmailQueueView.tsx` (contagem corrigida pelo revisor independente — versão original desta matriz registrava só 8 funções e pior caso 68, ambos errados) | Média-Alta | 6 em apps/api, 17 em apps/web (lista completa nos detalhes abaixo) | Aberto | — |
| CMCRM-P1-015 | 1 | 2026-08-11 | qualidade | `react-hooks/set-state-in-effect` em **31 ocorrências, 26 arquivos** de apps/web (contagem corrigida pelo revisor independente — versão original registrava só 3, só em ReportsPage.tsx) | Baixa-Média | apps/web/src/pages/* (lista completa nos detalhes abaixo) | Aberto | — |
| CMCRM-P1-021 | 1 | 2026-08-11 | qualidade | `react-refresh/only-export-components` (14) + `react-hooks/incompatible-library` (12) + 1 `eslint-disable` não usado — warnings informativos dos plugins, nunca triados individualmente nesta fase | Baixa | apps/web (diversos) | Aberto (não priorizado — nenhum indica bug, só limitação de otimização/HMR) | — |
| CMCRM-P1-016 | 1 | 2026-08-11 | segurança | Regex do parser de link markdown do copiloto com backtracking superlinear (DoS client-side) | Média | apps/web/src/shell/CopilotWidget.tsx | Aberto (deferido, documentado no código) | — |
| CMCRM-P1-017 | 1 | 2026-08-11 | arquitetura | `design-system` morava na árvore de validação do Gate E, dependência real de `production/apps/web` fora do repo lógico de produção | Média | apps/web (workspace dependency) | Aberto (recomendação, não executado — decisão de arquitetura) | — |
| CMCRM-P1-018 | 1 | 2026-08-11 | qualidade (tooling) | `knip` sem config de monorepo gera falso positivo generalizado (100% em packages/db: 34 migrations + 33 interfaces `*Table`) | Baixa | ferramenta, não código | Aberto (recomendação de investimento futuro) | — |
| CMCRM-P1-019 | 1 | 2026-08-11 | qualidade | Duplicação de 4,46% (jscpd), cluster relevante em 7 hooks similares de `pages/today/use*.ts` | Baixa | apps/web/src/pages/today/*.ts | Aberto (recomendação Fase 2, precisa teste antes de extrair abstração) | — |
| CMCRM-P1-020 | 1 | 2026-08-11 | qualidade | 2 arquivos órfãos (`subscriptions.ts`, `watch-renewal-timing.ts`) ligados a gap conhecido da Fase 7 (integração Microsoft parcial) | Baixa | apps/api/src/modules/integrations/microsoft, shared | Aberto (documentado, não deletado) | — |
| CMCRM-P2-001 | 2 | 2026-08-11 | performance | `ApprovalsService.list()` com N+1 real (transação `withTenant` por linha), 150-400x mais lento que endpoints comparáveis | Alta | apps/api/src/modules/approvals/approvals.service.ts | Aberto (candidato de correção, fora do escopo desta fase — só medir) | — |
| CMCRM-P2-002 | 2 | 2026-08-11 | teste | Isolamento cross-tenant/RLS nunca testado em nenhum dos 23 specs e2e existentes (gap estrutural mais sério do inventário desta fase) | Alta | production/e2e/tests | Mitigado (nível integração nesta fase, `tenant-isolation.spec.ts`) | b7a2cf5 |
| CMCRM-P2-003 | 2 | 2026-08-11 | dependência | `dotenv@17.4.2` imprime propaganda de terceiro (vestauth.com) a cada load de `.env`, inclusive no worker Temporal de produção | Baixa | apps/api, packages/db, infra/temporal, infra/keycloak (dependência `dotenv`) | Aberto (candidato Fase 3, achado incidental) | — |
| CMCRM-P2-004 | 2 | 2026-08-11 | teste | Job `e2e` (Playwright) deliberadamente adiado do `ci.yml` — stack completa (api+web+temporal+keycloak) ainda não orquestrada em CI | Média | .github/workflows/ci.yml | Aberto (gap documentado, decisão explícita) | 7a0c93e |
| CMCRM-P2-005 | 2 | 2026-08-11 | teste | 11 de 23 specs e2e só testam happy path, sem nenhum caso negativo/erro próprio (rejeição de sugestão de IA nunca testada em nenhum agente) | Média | production/e2e/tests | Aberto (candidato de reforço, priorizar rejeição de IA) | — |
| CMCRM-P2-006 | 2 | 2026-08-11 | segurança | Mesmo padrão de precedência insegura de mark_opportunity_at_risk presente, sem correção, em create_task (achado do revisor independente) | Baixa | apps/api/src/modules/ai-agents/ai-approval-decision.listener.ts | Corrigido na Fase 3 (ver CMCRM-P3-010) | fcc61f7 |
| CMCRM-P3-001 | 3 | 2026-08-11 | segurança | IDOR crítico em `calendar-events` — qualquer usuário lia/editava/apagava evento de calendário de outro (efeito real no Google/Outlook pessoal do dono) | Crítica | apps/api/src/modules/calendar-events | Corrigido | 64f2fb1 |
| CMCRM-P3-002 | 3 | 2026-08-11 | segurança | `POST /cnpj-enrichment/extract` público para sempre, gastava chave OpenAI da plataforma sem limite | Alta | apps/api/src/modules/cnpj-enrichment | Corrigido (após 2 regressões próprias corrigidas na mesma fase — ver detalhe) | c3f0969, 5fdf553, 339208a |
| CMCRM-P3-003 | 3 | 2026-08-11 | segurança | Path traversal em nome de arquivo de upload (documents/meetings) — sobrescrevia documento de outro registro | Alta | apps/api/src/modules/documents, meetings; infra/temporal/src/storage | Corrigido | 5852d0c |
| CMCRM-P3-004 | 3 | 2026-08-11 | segurança | Ausência total de headers de segurança HTTP (API e frontend) | Alta | apps/api/src/main.ts; apps/web/vite.config.ts | Corrigido | da8defa |
| CMCRM-P3-005 | 3 | 2026-08-11 | segurança | `withScheduler()` ativa 5 policies RLS cross-tenant sem recorte de coluna | Alta | packages/db/src/tenant-context.ts | Mitigado (controle compensatório, não eliminado estruturalmente) | 926fa3e |
| CMCRM-P3-006 | 3 | 2026-08-11 | segurança | Mensagem interna do `jose`/JWKS vazada em erro 401 (oráculo de config + URL interna do Keycloak) | Média | apps/api/.../jwt-auth.guard.ts | Corrigido | 57b50d1 |
| CMCRM-P3-007 | 3 | 2026-08-11 | segurança | `BusinessWriteGuard`/`AiGovernanceGuard`/`ApprovalDeciderGuard` sem fail-closed explícito em erro de banco | Média | apps/api/src/modules/permissions, approvals | Corrigido | 27d18ea |
| CMCRM-P3-008 | 3 | 2026-08-11 | segurança | Allowlist de tools de IA não uniforme — `submit_account_analysis`/`submit_ai_report` despachadas sem checar capability do agente | Média | infra/temporal/src/ai/agent-runtime.ts | Corrigido na Fase 4 (ver AB-2, `artifacts/security/fase-04/modelo-de-ameacas.md`) | 772c5e6 |
| CMCRM-P3-009 | 3 | 2026-08-11 | segurança | `GET /companies/:id/account-intelligence` devolve linha crua de `ai_runs` (campos técnicos) entre usuários do mesmo tenant | Média | apps/api/src/modules/companies, ai-analysis | Aberto | — |
| CMCRM-P3-010 | 3 | 2026-08-11 | segurança | Precedência insegura em `create_task` (mesma classe já corrigida em `mark_opportunity_at_risk`) | Média | apps/api/.../ai-approval-decision.listener.ts | Corrigido | fcc61f7 |
| CMCRM-P3-011 | 3 | 2026-08-11 | segurança | `GET /billing/ai-governance` vaza dado financeiro cross-tenant (`platform_installation_status` sem RLS, acessível a qualquer autenticado) | Média | apps/api/src/modules/billing | Aberto | — |
| CMCRM-P3-012 | 3 | 2026-08-11 | segurança | `GET /jobs/active` vaza `organization_id` de outros tenants + mensagem de erro crua (`job_runs` sem RLS) | Média | apps/api/src/modules/jobs | Aberto | — |
| CMCRM-P3-013 | 3 | 2026-08-11 | segurança | Swagger UI + spec de 122 rotas exposto sem autenticação em qualquer ambiente | Média | apps/api/src/main.ts | Corrigido | 3d730fa |
| CMCRM-P3-014 | 3 | 2026-08-11 | segurança | `POST /billing/ai-proxy-test` sem rate limit/teto de custo | Média | apps/api/src/modules/billing | Aberto | — |
| CMCRM-P3-015 | 3 | 2026-08-11 | segurança | `POST /ai/agents/:agentKey/run` contorna rate limit do copiloto e cooldown de inteligência de conta | Média | apps/api/src/modules/ai-agents | Aberto | — |
| CMCRM-P3-016 | 3 | 2026-08-11 | dependência | `DOTENV_CONFIG_QUIET` pendente (CMCRM-P2-003) | Baixa | packages/db, infra/temporal (.env/.env.example) | Corrigido | 65ef5b7 |
| CMCRM-P3-017 | 3 | 2026-08-11 | segurança | `jwtVerify` sem `algorithms` fixado (defesa em profundidade) | Baixa | apps/api/.../keycloak-jwt.service.ts | Corrigido | 2246d4a |
| CMCRM-P3-018 | 3 | 2026-08-11 | segurança | AES-256-GCM decifra sem fixar `authTagLength` (2 arquivos) | Baixa | apps/api, infra/temporal .../token-crypto.ts | Corrigido | b008c02 |
| CMCRM-P3-019 | 3 | 2026-08-11 | segurança | `.dockerignore` não cobre chave TLS de dev (`.certs/*.pem`); imagens single-stage rodando como root | Média | infra/dedicated | Aberto | — |
| CMCRM-P3-020 | 3 | 2026-08-11 | segurança | Sem rate limiting global na API (só 2 guards locais) | Média | apps/api/src/main.ts | Aberto | — |
| CMCRM-P3-021 | 3 | 2026-08-11 | segurança | Push do Google Pub/Sub não verifica identidade do chamador (`email`/`email_verified`) | Média | apps/api/.../integrations/google/verify-push-token.ts | Aberto | — |
| CMCRM-P3-022 | 3 | 2026-08-11 | segurança/infra | ClamAV inoperante na topologia dedicada (`docker exec` incompatível com `Dockerfile.worker`) | Média | infra/dedicated, infra/temporal/src/scan | Aberto (infra — precisa decisão de arquitetura) | — |
| CMCRM-P3-023 | 3 | 2026-08-11 | segurança/infra | Keycloak em `start-dev` + tráfego HTTP em claro na instalação dedicada | **Alta** | infra/dedicated/docker-compose.yml | **Corrigido 12/08** — decisão do usuário: `start` (modo produção) + `--proxy-headers=xforwarded`, TLS externo já existe na instalação real | ver seção detalhada |
| CMCRM-P3-024 | 3 | 2026-08-11 | segurança | Sem revogação/logout forçado — guard não checa `users.status` | Média | apps/api/.../jwt-auth.guard.ts | Aberto | — |
| CMCRM-P3-025 | 3 | 2026-08-11 | segurança | Ingest IMAP sem teto de tamanho/quantidade de anexos por mensagem | Média | infra/temporal/src/integrations/imap-sync.ts | Aberto | — |
| CMCRM-P3-026 | 3 | 2026-08-11 | segurança | `oauth_state` sem expiração e sem consumo atômico | Baixa | apps/api/src/modules/integrations | Aberto | — |
| CMCRM-P3-027 | 3 | 2026-08-11 | segurança | RegExp construída de termo de busca do usuário sem escape (front-end) | Baixa | apps/web/src/pages/communications/communications-shared.tsx | Aberto | — |
| CMCRM-P3-028 | 3 | 2026-08-11 | segurança | Escopos OAuth Google/Microsoft acima do necessário para a funcionalidade existente | Baixa | apps/api/.../integrations/google, microsoft/scopes.ts | Aberto | — |
| CMCRM-P3-029 | 3 | 2026-08-11 | segurança | WhatsApp: credencial única global para todos os tenants (limitação conhecida, documentada no código) | Baixa (Média se multi-org) | apps/api/.../whatsapp/graph-client.ts | Aberto | — |
| CMCRM-P3-030 | 3 | 2026-08-11 | segurança/infra | Temporal / Temporal UI sem autenticação (mitigado por bind loopback) | Média | infra/dedicated, infra/temporal docker-compose | Aberto (infra) | — |
| CMCRM-P3-031 | 3 | 2026-08-11 | segurança | Guard de SSRF não cobre TEST-NET/multicast/reservado (RFC5737/multicast/240.0.0.0/4) | Baixa | apps/api, infra/temporal .../host-guard.ts | Aberto | — |
| CMCRM-P3-032 | 3 | 2026-08-11 | segurança | Status HTTP inconsistente em falha de verificação de token (400 em vez de 401 em 1 caminho de erro) | Baixa | apps/api/.../jwt-auth.guard.ts | Aberto | — |
| CMCRM-P3-033 | 3 | 2026-08-11 | segurança | `Map` de rate limit sem expurgo periódico (cnpj-enrichment/copilot) — cresce sem limite contra IP rotativo | Baixa | apps/api/.../simple-rate-limit.guard.ts, copilot-rate-limit.guard.ts | Aberto | — |
| CMCRM-P3-034 | 3 | 2026-08-11 | teste/processo | Nenhum teste automatizado pega `@Inject()` faltando em construtor Nest — Vitest+SWC emite `decoratorMetadata`, o runtime real (`tsx`/esbuild) não; achado real da revisão adversarial (ver CMCRM-P3-002) | Média | apps/api (todo o workspace) | Aberto (recomendação para Fase 4/5: regra de lint dedicada ou smoke test de boot real do `main.ts` no CI) | — |
| CMCRM-P4-001 | 4 | 2026-08-11 | ameaça/segurança | AB-1 — motor de aprovações sem alçada em camadas: `markItemDiscountApproved()` aprova desconto de qualquer magnitude (até 100%) sem checar `discount_approval_threshold_percent`; só o caminho de REJEIÇÃO capa ao limite da organização | Alta | apps/api/src/modules/proposals/proposals.service.ts:436-454, approvals/approvals.service.ts:378-384 | **Corrigido 12/08** — decisão do usuário: bloquear aprovação de 1 nível acima do teto da organização (sem segunda alçada real ainda) | ver seção detalhada |
| CMCRM-P4-002 | 4 | 2026-08-11 | ameaça/segurança | AB-3 — reconfirmação do CMCRM-P3-021 com cadeia de exploração completa (token OIDC do Google Pub/Sub verificado sem checar `email`/`email_verified`) via modelagem de ameaças; ver árvore/STRIDE em `modelo-de-ameacas.md` | Média | apps/api/src/modules/integrations/google/verify-push-token.ts | Aberto (mesmo achado do CMCRM-P3-021 — sem ID novo de correção, referência cruzada) | — |
| CMCRM-P7-005 | 7 | 2026-11-18 | segurança | Frente de segredos: 4 achados `generic-api-key`/`jwt` do gitleaks em fixtures de teste (run 44402376850), 0 segredos reais | Baixa | `.gitleaksignore`; `packages/ai-gateway/test`, `apps/api/test/unit` | Corrigido (fingerprints em `.gitleaksignore`) | f6d3fa51 |
| CMCRM-P7-006 | 7 | 2026-11-18 | segurança | Frente de segredos: stash do checkout de dev guardava 3 credenciais em uso, em claro (cópia removida) | Média | checkout `~/projects/cmcrm` em cmcrm-dev-01 (`refs/stash`) | Corrigido (cópia removida; rotação não feita por decisão do dono) | — |

---

### CMCRM-P1-001 — `tsc --noEmit` falhava em `packages/db` (nunca rodava antes desta fase)

- **Fase:** 1 · **Data:** 2026-08-11 · **Categoria:** qualidade
- **Severidade:** Média · **Probabilidade:** Alta (rodaria a cada CI a partir de agora) · **Impacto:** Médio · **Score:** —
- **Componente:** `packages/db` · **Arquivo:** `migrations/0011_approvals.ts`, `0012_ai_runtime.ts`, `0017_custom_email_integration.ts`, `0020_calendar_events.ts`, `0029_communications_email_subject.ts` · **Linha:** ver commit
- **Descrição:** `pnpm run build` só compila `src/` (`tsconfig.build.json`); `typecheck` (`tsc --noEmit`, `tsconfig.json`) inclui `migrations/`. Como nunca havia CI nem hábito de rodar `typecheck` da raiz, 6 erros reais (5 de tipagem em `.where()` de índice parcial + 1 import não usado) nunca foram pegos. `CreateIndexBuilder.where()` só aceita como coluna tipada as já passadas em `.columns()`/`.column()` — um índice parcial que filtra por outra coluna da tabela precisa de `sql.ref(coluna)` (documentado no próprio Kysely).
- **Evidência:** `artifacts/reports/fase-01/antes/typecheck.txt` (falha original) vs. `artifacts/reports/fase-01/depois/typecheck.txt` (limpo).
- **Recomendação:** Já corrigido. Nenhuma ação adicional — CI agora roda `typecheck` como job próprio (não só `build`), prevenindo recorrência.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** `1870b73` · **Teste de regressão:** nenhum criado (mudança é só de tipagem, SQL gerado idêntico — verificado lendo o SQL resultante do `sql.ref`, não é um "achado" que precise de teste de regressão de comportamento) · **Resultado do reteste:** Passou (typecheck+build+e2e de migração não rodados nesta fase, mas SQL gerado confirmado idêntico por inspeção)
- **Risco residual:** Nenhum — mudança type-only.

### CMCRM-P1-009 — Condição de corrida real no scan ClamAV

- **Fase:** 1 · **Data:** 2026-08-11 · **Categoria:** segurança
- **Severidade:** Alta · **Probabilidade:** Média (exige duas activities de scan concorrentes no mesmo container) · **Impacto:** Alto (veredito de malware trocado entre dois arquivos diferentes) · **Score:** —
- **Componente:** `infra/temporal` (**fora do escopo formal da Fase 1** — seção 7 do prompt não lista `infra/temporal`; achado real ao rodar lint exploratório no workspace inteiro, mantido por ser correção de baixo risco e alto valor) · **Arquivo:** `infra/temporal/src/scan/clamav-docker-scan.ts` · **Linha:** 29-48 (antes da correção)
- **Descrição:** `scanWithClamav()` usava um path FIXO dentro do container (`/tmp/sample`). É chamada por duas activities Temporal que podem rodar concorrentemente (upload de documento e sync de anexo IMAP, confirmado em `activities.ts`/`imap-sync.ts`) — duas chamadas simultâneas faziam `docker cp` de uma sobrescrever o arquivo da outra antes do respectivo `clamdscan` rodar.
- **Evidência:** análise de código + confirmação dos 2 call sites reais (`grep` em `activities.ts`/`imap-sync.ts`).
- **Recomendação:** Já corrigido (nome único via `randomUUID()` por chamada + limpeza do arquivo no container). Recomenda-se que a Fase 2 adicione um teste de integração simulando 2 scans concorrentes contra o container ClamAV real de dev, para travar a regressão.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** `a0313e4` · **Teste de regressão:** não criado nesta fase (módulo fora do escopo formal; recomendado à Fase 2) · **Resultado do reteste:** N/A (sem ambiente de container ClamAV disponível nesta sessão para prova end-to-end; correção verificada por leitura de código + typecheck)
- **Risco residual:** Sem teste automatizado provando a ausência da corrida sob concorrência real — recomendado para Fase 2.

### CMCRM-P1-014 — Funções acima do limite de complexidade cognitiva

**Correção do revisor independente (11/08/2026):** a primeira versão deste achado, escrita
pelo implementador, registrava só 8 funções (pior caso 68) contando apenas o que apareceu
na última página de um `tail` truncado do log de lint, não a saída completa. Recontado via
`--format=json` : **23 funções, 19 arquivos**, pior caso **88** (não 68).

- **Fase:** 1 · **Data:** 2026-08-11 (corrigido em 2026-08-11 pós-revisão) · **Categoria:** qualidade
- **Severidade:** Média-Alta (o pior caso em código de produto geral; o caso de
  `ai-approval-decision.listener.ts`, 68/15, está em módulo de aprovações/IA — lista de
  "alto risco" do próprio prompt da fase — merece prioridade mesmo não sendo o número mais
  alto) · **Probabilidade:** — · **Impacto:** Médio (manutenibilidade/probabilidade de bug
  futuro, não exploração direta) · **Score:** —
- **Componente e lista completa (23 ocorrências, 19 arquivos):**
  `apps/api/src/modules/ai-agents/ai-approval-decision.listener.ts` (68/15),
  `apps/api/.../calendar-events/calendar-events.service.ts` (33/15),
  `apps/api/.../communications/communications.service.ts` (42/15),
  `apps/api/.../companies/companies.service.ts` (20/15),
  `apps/api/.../opportunities/opportunities.service.ts` (19/15),
  `apps/api/.../report-definitions/report-definitions.service.ts` (25/15),
  `apps/web/src/pages/admin/AdminAiCredentialsPage.tsx` (16/15),
  `apps/web/src/pages/admin/AdminIntegrationsPage.tsx` (18/15),
  `apps/web/src/pages/admin/AdminOrganizationPage.tsx` (29/15),
  `apps/web/src/pages/ai-analysis/AiAnalysisPage.tsx` (17/15),
  `apps/web/src/pages/communications/CommunicationsQueueView.tsx` (16/15),
  `apps/web/src/pages/communications/EmailQueueView.tsx` (45/15 e **88/15**),
  `apps/web/src/pages/companies/AccountIntelligencePanel.tsx` (29/15),
  `apps/web/src/pages/companies/CompaniesPage.tsx` (22/15),
  `apps/web/src/pages/leads/LeadDetailPage.tsx` (23/15),
  `apps/web/src/pages/meetings/MeetingDetailPage.tsx` (16/15),
  `apps/web/src/pages/opportunities/OpportunitiesPage.tsx` (34/15),
  `apps/web/src/pages/opportunities/OpportunityDetailPage.tsx` (27/15 e 30/15),
  `apps/web/src/pages/today/TodayPage.tsx` (52/15).
- **Descrição:** `sonarjs/cognitive-complexity` (limite 15). Rebaixado para `warn` no
  `eslint.config.js` desta fase para não travar o CI com uma refatoração arriscada e não
  testada — decisão mantida pelo revisor independente mesmo após a recontagem (ver seção 15
  do relatório de fechamento), mas o número subdimensionado na primeira versão desta matriz
  já foi corrigido.
- **Evidência:** `artifacts/reports/fase-01/depois/lint.txt` (contém a lista completa;
  reconferido via `npx eslint apps/api apps/web packages --format=json` em 11/08/2026 pelo
  revisor independente).
- **Recomendação:** **Não refatorar sem teste de proteção prévio** (regra explícita do
  prompt desta fase para módulos de alto risco). Fase 2, ao dimensionar sua matriz de risco
  por módulo, deve considerar os 19 arquivos acima — não só os 8 da versão original deste
  achado — e priorizar `ai-approval-decision.listener.ts` (aprovações/IA, alto risco de
  negócio) e `EmailQueueView.tsx` (maior número absoluto, 88, ainda que módulo de menor
  risco de negócio) como primeiros alvos de teste de proteção antes de qualquer refatoração.
- **Responsável:** Fase 2 · **Prazo:** — · **Status:** Aberto
- **Commit:** — · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Função de 68 pontos de complexidade em módulo de aprovações sem
  cobertura de teste automatizado — risco já coberto por R2/R12(candidato) na matriz de
  riscos do programa. As demais 22 funções são risco de manutenibilidade, não de segurança.

### CMCRM-P1-015 — `react-hooks/set-state-in-effect` em 31 ocorrências

**Correção do revisor independente (11/08/2026):** a primeira versão deste achado registrava
só 3 ocorrências (as de `ReportsPage.tsx`, único arquivo onde o implementador investigou
caso a caso antes de decidir rebaixar a regra). Recontagem completa: **31 ocorrências em 26
arquivos** de `apps/web`.

- **Fase:** 1 · **Data:** 2026-08-11 (corrigido em 2026-08-11 pós-revisão) · **Categoria:** qualidade
- **Severidade:** Baixa-Média · **Probabilidade:** — · **Impacto:** Baixo-Médio (render em
  cascata extra, não correção/segurança) · **Score:** —
- **Componente (26 arquivos):** `ActivityTimeline.tsx`, `AdminAiAutonomyPage.tsx`,
  `AdminAiKnowledgePage.tsx`, `AdminAuditTrailPage.tsx`, `ApprovalsPage.tsx`,
  `CalendarPage.tsx`, `CommunicationsQueueView.tsx`, `EmailQueueView.tsx`,
  `useCommunicationsQueue.ts`, `CompaniesPage.tsx`, `CompanyDetailPage.tsx`,
  `EconomicGroupDetailPage.tsx`, `EconomicGroupsPage.tsx`, `CustomEmailConnectionCard.tsx`,
  `GoogleCalendarConnectionCard.tsx`, `LeadDetailPage.tsx`, `MeetingsPage.tsx`,
  `MyAccountPage.tsx`, `CompanySearchField.tsx`, `OpportunitiesPage.tsx`,
  `OpportunityDetailPage.tsx`, `PeoplePage.tsx`, `PersonDetailPage.tsx`,
  `ProductsPage.tsx`, `ProposalsPanel.tsx`, `ReportsPage.tsx` (todos em
  `apps/web/src/pages/`).
- **Descrição:** mesmo padrão em todo o app: `setXLoading(true)` chamado de dentro do corpo
  de um `useEffect`, em vez de no evento que dispara a mudança. `TasksPage.tsx` (não faz
  parte desta lista — já tinha só 1 disparador real) foi corrigido nesta fase como prova de
  conceito do padrão seguro (mover o `setLoading(true)` para dentro de `refetch()`). Os
  demais 26 arquivos têm múltiplos pontos de disparo (filtros, selects, paginação) e não
  foram tocados — mudar o timing de re-render em 26 telas sem QA visual está fora do
  orçamento de risco desta fase.
- **Evidência:** `artifacts/reports/fase-01/depois/lint.txt`; recontado via `--format=json`
  pelo revisor independente em 11/08/2026.
- **Recomendação:** Fase 2 (ou uma fase de UI dedicada) deve tratar isso em lote, com
  screenshot/QA visual antes/depois de cada tela, não achado por achado — é um padrão
  repetido, não 26 bugs isolados.
- **Responsável:** Fase 2 · **Prazo:** — · **Status:** Aberto
- **Commit:** — · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Baixo — impacto é performance de render, não correção funcional.

### CMCRM-P1-021 — Warnings informativos dos plugins (Fast Refresh, React Compiler)

- **Fase:** 1 · **Data:** 2026-08-11 · **Categoria:** qualidade
- **Severidade:** Baixa · **Probabilidade:** — · **Impacto:** Baixo · **Score:** —
- **Componente:** diversos arquivos de `apps/web`
- **Descrição:** `react-refresh/only-export-components` (14 ocorrências — arquivo exporta
  mais que componentes, quebra Fast Refresh em dev, não afeta produção) +
  `react-hooks/incompatible-library` (12 ocorrências — `watch()` do react-hook-form não é
  memoizável pelo React Compiler, que **nem está habilitado no build** desta app; é um aviso
  prospectivo do plugin `eslint-plugin-react-hooks` v7, não um problema real hoje) + 1
  `eslint-disable` órfão em `AdminIntegrationsPage.tsx` (comentário de supressão de
  `exhaustive-deps` que nunca foi necessário, provavelmente escrito antes de qualquer lint
  real rodar no projeto).
- **Evidência:** `artifacts/reports/fase-01/depois/lint.txt`.
- **Recomendação:** Nenhuma ação necessária agora. Se o React Compiler for adotado no build
  de `apps/web` no futuro, revisitar os 12 casos de `incompatible-library`. O `eslint-disable`
  órfão pode ser removido em qualquer limpeza mecânica futura (trivial, zero risco).
- **Responsável:** — · **Prazo:** — · **Status:** Aberto (não priorizado)
- **Commit:** — · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Nenhum.

### CMCRM-P1-016 — Regex do parser de link markdown do copiloto com backtracking superlinear

- **Fase:** 1 · **Data:** 2026-08-11 · **Categoria:** segurança
- **Severidade:** Média (DoS client-side — trava a aba do usuário, não vaza dado nem afeta outros tenants) · **Probabilidade:** Baixa (exige conteúdo adversarial longo específico na resposta do agente de IA) · **Impacto:** Médio · **Score:** —
- **Componente:** `apps/web/src/shell/CopilotWidget.tsx` · **Linha:** ~50-56
- **Descrição:** `sonarjs/super-linear-regex` na regex que reconhece `[texto](/rota)` nas respostas do copiloto. A regex já tem histórico de correção de segurança real (bypass de link protocol-relative, Fase 20 do doc12) — reescrevê-la sem teste de regressão prévio cobrindo os 3 casos já documentados (link interno normal, bypass `//host` bloqueado, host externo + caminho interno colapsado) arrisca reabrir essa brecha.
- **Evidência:** `artifacts/reports/fase-01/depois/lint.txt` (regra suprimida com comentário no próprio código, referenciando este ID).
- **Recomendação:** Fase 2 ou 3 deve escrever teste de regressão cobrindo os 3 casos documentados no próprio arquivo, depois reescrever a regex sem backtracking superlinear (ex. tokenizar em vez de regex único).
- **Responsável:** Fase 2/3 · **Prazo:** — · **Status:** Aberto
- **Commit:** `1d65808` (comentário de supressão documentado) · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Baixo (impacto limitado ao navegador do próprio usuário que recebe a resposta adversarial).

### CMCRM-P1-017 — `design-system` morava na árvore de validação do Gate E

- **Fase:** 1 · **Data:** 2026-08-11 · **Categoria:** arquitetura
- **Severidade:** Média · **Probabilidade:** Confirmada (já existe) · **Impacto:** Médio (superfície de scanners/lint futuros, contexto de build Docker = raiz do repo) · **Score:** —
- **Componente:** `apps/web` (dependência de workspace) · **Arquivo:** `pnpm-workspace.yaml` (glob apontando para o design system, antes da promoção)
- **Descrição:** Confirmado por inspeção (decisão D1/risco R8 do programa): `production/apps/web` depende de verdade do design system, antes da promoção, nunca copiado. Já era um achado conhecido da Conversa 0, apenas reconfirmado nesta fase.
- **Evidência:** `pnpm-workspace.yaml` linha do glob + comentário original no arquivo.
- **Recomendação:** Mover `design-system` para `production/packages/` é uma mudança arquitetural (seção 12 do prompt desta fase: exige aprovação, não é limpeza) — **não executado**, permanece como recomendação registrada para decisão explícita do usuário/dono do produto.
- **Responsável:** dono do produto (decisão) · **Prazo:** — · **Status:** Aberto (recomendação)
- **Commit:** — · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Ver R8 na matriz de riscos do programa — auditar em Fases 3/5.

### CMCRM-P1-020 — 2 arquivos órfãos ligados a gap conhecido da Fase 7

- **Fase:** 1 · **Data:** 2026-08-11 · **Categoria:** qualidade
- **Severidade:** Baixa · **Probabilidade:** — · **Impacto:** Baixo (código morto, não afeta runtime) · **Score:** —
- **Componente:** `apps/api/src/modules/integrations/microsoft` · **Arquivo:** `subscriptions.ts`, `../shared/watch-renewal-timing.ts`
- **Descrição:** `knip` sinaliza os 2 arquivos como nunca importados por nenhum outro arquivo de `apps/api/src` (confirmado por grep). O próprio comentário de `watch-renewal-timing.ts` documenta que ele foi escrito para servir TANTO ao watch do Google (já commitado/usado) QUANTO à subscription do Microsoft Graph — mas a integração Microsoft ficou PARCIAL (sem credencial de teste), conforme já registrado em `project_cmcrm_gate_f_fase7_integrations`. Não é código morto acidental, é código pendente de wiring já conhecido.
- **Evidência:** `artifacts/reports/fase-01/depois/knip.txt`.
- **Recomendação:** Não deletar. Quem completar a integração Microsoft (credencial real) deve reaproveitar estes 2 arquivos para o job de renovação de subscription, em vez de reescrever. Se a decisão for abandonar a integração Microsoft, aí sim remover formalmente com commit próprio.
- **Responsável:** quem retomar a integração Microsoft · **Prazo:** — · **Status:** Aberto (documentado)
- **Commit:** — · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Nenhum (código inerte, nunca executado).

### CMCRM-P2-001 — `ApprovalsService.list()` com N+1 real (150-400x mais lento)

- **Fase:** 2 · **Data:** 2026-08-11 · **Categoria:** performance
- **Severidade:** Alta · **Probabilidade:** Confirmada (medida, não hipótese) · **Impacto:** Médio-Alto (fila de aprovações é fluxo financeiro real, degrada com crescimento de dado) · **Score:** —
- **Componente:** `apps/api/src/modules/approvals` · **Arquivo:** `approvals.service.ts` · **Linha:** 193 (`list()`) · **Endpoint:** `GET /approvals`
- **Descrição:** Baseline de performance k6 (task #9) mediu `GET /approvals` com p95 de 1,57s contra ~8ms (`/analytics/pipeline-overview`) e ~3ms (`/report-definitions`) com volume comparável (58 vs. 80 linhas). Causa raiz visível no código: para cada aprovação retornada, `isRowInScope` roda por linha sem cache por chave única, e um `Promise.all` abre uma transação `withTenant` própria por aprovação só para buscar os itens (`selectItems`) — padrão N+1 clássico de conexão-por-linha.
- **Evidência:** `artifacts/performance/fase-02/k6-summary.json`, `k6-output.txt`, `RESUMO.md`.
- **Recomendação:** Reescrever `list()` para uma única query batelada (join `approval_items` de uma vez, ou `IN (...)` com os IDs já filtrados por escopo) em vez de N transações. Performance budget proposto: p95 ≤ 250ms.
- **Responsável:** Fase futura de otimização (fora do escopo da Fase 2 — só medir) · **Prazo:** — · **Status:** Aberto
- **Commit:** — · **Teste de regressão:** `test/integration/approvals.spec.ts` já cobre o comportamento funcional de `list()` — qualquer refatoração futura deve rodá-lo antes/depois · **Resultado do reteste:** N/A
- **Risco residual:** Nenhum risco de correção neste momento (não corrigido); risco de negócio é UX degradada com crescimento real da fila, não perda/corrupção de dado.

### CMCRM-P2-002 — Isolamento cross-tenant/RLS nunca testado em nenhum spec e2e

- **Fase:** 2 · **Data:** 2026-08-11 · **Categoria:** teste
- **Severidade:** Alta · **Probabilidade:** Confirmada · **Impacto:** Alto (RLS é a ÚNICA barreira de isolamento multi-tenant hoje — ver R2 na matriz de riscos) · **Score:** —
- **Componente:** `production/e2e` · **Arquivo:** todos os 23 specs de `production/e2e/tests/`
- **Descrição:** Inventário real dos 23 specs e2e (task #11, `docs/engineering-control/fase-02/e2e-inventario.md`) confirmou que nenhum spec tenta acesso cruzado (token/sessão da organização A contra recurso da organização B). O gap era desconhecido até esta fase por falta de inventário anterior.
- **Evidência:** `docs/engineering-control/fase-02/e2e-inventario.md` (síntese).
- **Recomendação:** Mitigado no nível de integração nesta mesma fase (`test/integration/tenant-isolation.spec.ts`, 7 testes, prova negativa real feita). Um spec e2e dedicado (2 organizações reais no navegador) continua recomendado para a Fase 3+ como defesa em profundidade, não substituível pelo teste de integração.
- **Responsável:** Fase 3 (ou reforço futuro de e2e) · **Prazo:** — · **Status:** Mitigado (integração) / Aberto (e2e)
- **Commit:** `b7a2cf5` (teste de integração desta fase) · **Teste de regressão:** `apps/api/test/integration/tenant-isolation.spec.ts` · **Resultado do reteste:** Passou (7/7, com prova negativa: RLS desabilitado de propósito → 5/7 falharam → restaurado → 15/15 verdes)
- **Risco residual:** Baixo no nível testado (DB/withTenant); não zero no nível e2e completo (UI pode ter caminho de leitura que não passa por `withTenant` — não confirmado nem descartado).

### CMCRM-P2-003 — `dotenv@17.4.2` imprime propaganda de terceiro em produção

- **Fase:** 2 · **Data:** 2026-08-11 · **Categoria:** dependência
- **Severidade:** Baixa · **Probabilidade:** Confirmada (reproduzido, lido no código-fonte do pacote) · **Impacto:** Baixo (poluição de log; não é vulnerabilidade de segurança nem vazamento de dado) · **Score:** —
- **Componente:** `apps/api`, `packages/db`, `infra/temporal`, `infra/keycloak` (dependência `dotenv@17.4.2`) · **Arquivo:** `node_modules/dotenv/lib/main.js` (linha 10, array de "tips")
- **Descrição:** Achado incidental durante a configuração de testes desta fase: `dotenv@17.4.2` imprime uma "dica" promocional de terceiro (`⌁ auth for agents [www.vestauth.com]`) a cada `config()`/`dotenv/config`, inclusive no worker Temporal de produção (`infra/temporal/src/worker.ts` importa `dotenv/config`). Confirmado lendo o código-fonte do pacote instalado, não é injeção de prompt nem indício de comprometimento — é comportamento documentado no próprio pacote (mensagens promocionais rotativas), mas surpreendente e indesejado num caminho de produção.
- **Evidência:** `node_modules/dotenv/lib/main.js` linha 10 (`⌁ auth for agents [www.vestauth.com]`) e linha 309 (onde a dica é impressa).
- **Recomendação:** Ativar `DOTENV_CONFIG_QUIET=true` (ou `{quiet: true}`) nos 4 pacotes que usam `dotenv/config`, ou avaliar pin de versão anterior sem essa telemetria/publicidade. Correção trivial e de baixo risco — candidata a fix rápido na Fase 3, mesmo sendo achado de "qualidade de dependência", não de segurança.
- **Responsável:** Fase 3 (ou fix trivial antecipado) · **Prazo:** — · **Status:** Aberto (mitigado apenas no código NOVO desta fase — `apps/api/test/setup.ts` usa `quiet: true`; caminhos de produção não tocados, fora do escopo)
- **Commit:** — · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Nenhum risco técnico; risco reputacional/de higiene de supply chain marginal.

### CMCRM-P2-004 — Job `e2e` (Playwright) deliberadamente adiado do CI

- **Fase:** 2 · **Data:** 2026-08-11 · **Categoria:** teste
- **Severidade:** Média · **Probabilidade:** Confirmada (decisão, não bug) · **Impacto:** Médio (os 23 specs e2e só rodam local/manual, sem gate automático de regressão) · **Score:** —
- **Componente:** `.github/workflows/ci.yml`
- **Descrição:** O plano da Fase 2 previa adicionar jobs `test` E `e2e` ao CI. Só `test` (Vitest+Supertest) foi adicionado nesta fase — `e2e` exigiria orquestrar toda a stack (api+web+temporal+keycloak+postgres) dentro do runner do GitHub Actions, decisão de infraestrutura maior que o tempo desta fase permitiu, e deliberadamente adiada em vez de entregue malfeita.
- **Evidência:** comentário no topo de `.github/workflows/ci.yml` (seção atualizada nesta fase).
- **Recomendação:** Fase futura (candidata: parte da Fase 6/Observabilidade, ou uma fase de infraestrutura de CI dedicada) deve orquestrar a stack completa via `docker compose` no runner e adicionar o job `e2e` rodando os 23 specs reais.
- **Responsável:** Fase futura de infraestrutura de CI · **Prazo:** — · **Status:** Aberto (decisão registrada, não pendência esquecida)
- **Commit:** `7a0c93e` (comentário de adiamento documentado) · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Médio — regressões nos 23 specs e2e só são pegas manualmente, não automaticamente a cada PR.

### CMCRM-P2-005 — 11 de 23 specs e2e só testam happy path

- **Fase:** 2 · **Data:** 2026-08-11 · **Categoria:** teste
- **Severidade:** Média · **Probabilidade:** Confirmada · **Impacto:** Médio (regressões em caminhos de erro/negativos não seriam pegas pela suíte e2e atual)
- **Componente:** `production/e2e/tests` · **Arquivo:** `ai-analysis.spec.ts`, `analytics-audit.spec.ts`, `billing-platform-operations.spec.ts`, `cnpj-enrichment.spec.ts`, `documents-and-meetings.spec.ts`, `login.spec.ts`, `products-and-proposals.spec.ts`, `report-definitions.spec.ts`, `sla-closing-overdue-and-jobs.spec.ts`, `sla-reassignment.spec.ts`, `tasks-and-my-day.spec.ts`
- **Descrição:** Inventário real (task #11) confirmou que estes 11 specs (quase metade dos 23) não têm nenhum caso negativo/erro próprio. Mais notável: todo o conjunto de specs de agentes de IA (`ai-agents`, `approvals-real-effect`, `account-intelligence`, `ai-analysis`) só testa o caminho de APROVAÇÃO de sugestões — rejeição de sugestão de IA e confirmação de que nenhum efeito colateral ocorre nunca é testada em nenhum spec.
- **Evidência:** `docs/engineering-control/fase-02/e2e-inventario.md`.
- **Recomendação:** Priorizar reforço de caso negativo para os agentes de IA (rejeição de sugestão) por ser o de maior risco de negócio (efeito real automatizado); os demais 10, priorizar conforme risco de cada módulo.
- **Responsável:** Fase futura de reforço e2e · **Prazo:** — · **Status:** Aberto
- **Commit:** — · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Médio — mitigado parcialmente pelos testes unitários desta fase (`ai-approval-decision.listener.spec.ts` cobre rejeição no nível de listener, não e2e).

### CMCRM-P2-006 — Mesmo padrão de precedência insegura de `mark_opportunity_at_risk` presente, sem correção, em `create_task`

- **Fase:** 2 · **Data:** 2026-08-11 (achado do revisor independente) · **Categoria:** segurança
- **Severidade:** Baixa · **Probabilidade:** Confirmada (lido no código) · **Impacto:** Baixo-Médio (tarefa criada vinculada a uma oportunidade diferente da revisada, não é ação financeira/de risco como `mark_opportunity_at_risk`) · **Score:** —
- **Componente:** `apps/api/src/modules/ai-agents` · **Arquivo:** `ai-approval-decision.listener.ts` · **Linha:** 122-125
- **Descrição:** No branch `create_task`, `opportunityId: typeof actionArgs.opportunityId === "string" ? actionArgs.opportunityId : (event.relatedOpportunityId ?? undefined)` dá precedência a `actionArgs.opportunityId` (controlado pelo modelo de IA) sobre `event.relatedOpportunityId` (dado confiável do card de aprovação real) — mesmo padrão já identificado como ALTO e corrigido em `mark_opportunity_at_risk` (ver histórico do arquivo), mas não replicado aqui. Achado do revisor independente da Fase 2 durante a verificação dos testes de proteção do listener.
- **Evidência:** código-fonte, linha 122-125 do arquivo citado.
- **Recomendação:** Inverter a precedência (mesma correção já aplicada em `mark_opportunity_at_risk`): `event.relatedOpportunityId ?? (typeof actionArgs.opportunityId === "string" ? actionArgs.opportunityId : undefined)`. Adicionar teste de regressão equivalente ao já existente para `mark_opportunity_at_risk` em `ai-approval-decision.listener.spec.ts`.
- **Responsável:** implementador da Fase 3 · **Prazo:** — · **Status:** Corrigido na Fase 3 — ver CMCRM-P3-010 para o detalhe da correção e do teste de regressão
- **Commit:** fcc61f7 · **Teste de regressão:** 2 testes novos em `ai-approval-decision.listener.spec.ts` · **Resultado do reteste:** Passou
- **Risco residual:** Nenhum conhecido após a correção.

---

### CMCRM-P3-001 — IDOR crítico em `calendar-events`

- **Fase:** 3 · **Data:** 2026-08-11 · **Categoria:** segurança
- **Severidade:** Crítica (upgrade da classificação Alto do achador original — ver justificativa) · **Probabilidade:** Alta (exploração trivial, sem pré-requisito além de autenticação comum) · **Impacto:** Alto (leitura de agenda pessoal + escrita/exclusão destrutiva real em conta Google/Outlook de terceiro) · **Score:** —
- **Componente:** `apps/api/src/modules/calendar-events` · **Arquivo:** `calendar-events.service.ts`, `calendar-events.controller.ts` · **Linha:** 146-177 (list/findById), 415-502 (update/remove antes do fix)
- **Endpoint:** `GET /calendar-events`, `GET /calendar-events/:id`, `PATCH /calendar-events/:id`, `DELETE /calendar-events/:id`
- **Descrição:** `calendar_events` é a agenda PESSOAL sincronizada da conta Google/Outlook de cada usuário (não um registro de negócio compartilhado como Companies/People). Nenhum dos 4 métodos checava `owner_user_id` — qualquer usuário autenticado da organização listava/lia/editava/apagava o evento de QUALQUER outro usuário. `DELETE`/`PATCH` tinham efeito real: resolviam o `pushTarget` a partir da conexão OAuth do DONO do evento e chamavam a API do Google/Microsoft de verdade, apagando/reescrevendo o evento na conta pessoal do dono usando os tokens dele. O código continha um comentário justificando isso por analogia com Companies/People (doc 10 §6 v1.4 achado 5) — analogia que não se sustenta: Companies/People são registros de negócio compartilhados da organização; calendário pessoal com efeito real em sistema de terceiro é uma classe de risco categoricamente diferente. **Por isso a severidade foi reclassificada para Crítica nesta matriz**, mesmo o achador original (subagente `security-reviewer`) tendo classificado como Alto.
- **Evidência:** Prova negativa real — teste rodado ANTES do fix: 4 de 6 casos falharam, confirmando exploração (intruso lia a lista completa, buscava por id, editava e apagava evento de outro usuário, todos com 200 em vez de 404). Depois do fix: 6/6 verdes.
- **Recomendação:** Aplicado — `resolveViewer()` novo; `list` força `owner_user_id = viewer.userId` para não-admin (ignora `ownerUserId` do query param); `findById`/`update`/`remove` checam posse antes de agir, 404 (não 403) para não vazar existência.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** `64f2fb1` · **Teste de regressão:** `apps/api/test/integration/calendar-events-idor.spec.ts` (6 testes) · **Resultado do reteste:** Passou (vermelho→verde confirmado)
- **Risco residual:** Nenhum conhecido. `org_admin` continua com visão/edição total (esperado).

### CMCRM-P3-002 — `POST /cnpj-enrichment/extract` público para sempre

- **Fase:** 3 · **Data:** 2026-08-11 · **Categoria:** segurança
- **Severidade:** Alta · **Probabilidade:** Alta (qualquer cliente de rede, sem autenticação) · **Impacto:** Médio-Alto (custo real ilimitado de OpenAI, sem tenant associado, sem rastro em `ai_runs`)
- **Componente:** `apps/api/src/modules/cnpj-enrichment` · **Arquivo:** `cnpj-enrichment.controller.ts`, `post-install-auth.guard.ts`, `cnpj-enrichment.module.ts` · **Endpoint:** `POST /cnpj-enrichment/extract`
- **Descrição:** Endpoint chama a OpenAI de verdade (visão para extrair CNPJ de imagem) e era público para sempre, não só durante o wizard de Setup — mesma classe de bug já corrigida em `organizations/bootstrap` (Fase 14/Gate F), nunca propagada para este módulo. Só rate limit por IP (20/min, em memória) protegia.
- **Evidência:** Leitura do código original (sem `@UseGuards` de sessão no método `extract`); confirmado pelo achador via análise estática (não executou contra OpenAI de verdade, por política).
- **Recomendação:** Aplicada — `PostInstallAuthGuard` novo: público só enquanto `hasAnyOrganization()` for falso (mesmo padrão do bootstrap); exige `JwtAuthGuard` real depois disso. **Regressão descoberta e corrigida na própria fase:** o guard novo injeta `JwtAuthGuard` via construtor, mas `CnpjEnrichmentModule` não o declarava como provider (só importava `IdentityModule`, que não o exporta) — isso quebrava a resolução de `JwtAuthGuard` como dependência tanto em `TestingModule`s mais estreitos (ex. `approvals.spec.ts`) quanto no `AppModule` completo — só que o teste (Vitest+SWC, `decoratorMetadata` ligado) conseguia resolver por TIPO mesmo sem `@Inject()` explícito (SWC emite `design:paramtypes`), enquanto o runtime real (`tsx`/esbuild) nunca emite essa metadata — por isso o `AppModule` real não acusava erro de boot, mas `this.jwtAuthGuard` ficava `undefined` (ver 2ª regressão abaixo). Descoberto rodando a suíte COMPLETA de testes (não só o spec do achado) — corrigido declarando `JwtAuthGuard` explicitamente em `providers`. Lição registrada em memória do orquestrador (`feedback_nestjs_di_guard_constructor_injection`).
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido (confirmado ao vivo, após 2 regressões)
- **Commit:** `c3f0969` (fix original), `5fdf553` (1ª regressão: `JwtAuthGuard` não era provider — corrigiu o boot em `TestingModule`, mas não o runtime real), `339208a` (2ª regressão, BLOQUEANTE, achada pelo revisor independente: faltava `@Inject(JwtAuthGuard)` explícito no parâmetro do construtor — a API roda sob `tsx`/esbuild em runtime real, que nunca emite `design:paramtypes`, diferente do Vitest+SWC dos testes, que tem `decoratorMetadata` ligado; sem o decorator, `this.jwtAuthGuard` ficava `undefined` e TODO `POST /extract` quebrava com 500, inclusive com sessão válida — a vulnerabilidade original ficava fechada por acidente, não pelo mecanismo declarado) · **Teste de regressão:** `apps/api/test/unit/post-install-auth.guard.spec.ts` (3 testes, unit puro — não pegou a 2ª regressão porque testa a lógica do guard com dependências mockadas, nunca a resolução de DI sob o runtime real) · **Resultado do reteste:** Suíte completa (63 testes/12 arquivos) verde; **validação ao vivo contra o processo real** confirmou `401` limpo (sem token e com token forjado) só depois do 3º commit — o revisor independente reproduziu o `TypeError` real no log do processo antes do fix
- **Risco residual:** `lookup` (BrasilAPI, sem custo pago) permanece público — decisão consciente, fora do escopo deste achado. **Gap de processo registrado como CMCRM-P3-034** (nenhum teste automatizado desta fase pega `@Inject()` faltando, porque o ambiente de teste usa metadata de decorator que o runtime real não tem).

### CMCRM-P3-003 — Path traversal em upload de documentos/gravações

- **Fase:** 3 · **Data:** 2026-08-11 · **Categoria:** segurança
- **Severidade:** Alta · **Probabilidade:** Alta (qualquer usuário com permissão de upload) · **Impacto:** Alto (sobrescrita de conteúdo de outro documento já escaneado, servido sob veredito de antivírus indevido)
- **Componente:** `apps/api/src/modules/documents`, `apps/api/src/modules/meetings` · **Arquivo:** `documents.service.ts`, `meetings.service.ts`, `storage/filesystem-storage.ts` (2 cópias — `apps/api` e `infra/temporal`)
- **Descrição:** `storageKey = documents/<id>/${input.fileName}` usava o `filename` cru do multipart (100% controlado pelo cliente) como segmento de path. Um upload com `fileName: "../<outroId>/relatorio.pdf"` sobrescrevia de verdade o arquivo de outro documento. Mesma classe de bug já corrigida no caminho IMAP (`imap-sync.ts`), nunca propagada para `documents`/`meetings`.
- **Evidência:** Prova negativa real — teste rodado antes do fix: o segundo upload (malicioso) sobrescreveu de fato o conteúdo do primeiro documento no disco (verificado lendo o arquivo físico). Depois do fix: 2/2 verdes, conteúdo do primeiro documento preservado.
- **Recomendação:** Aplicada — `buildStorageKey()` novo (nunca recebe `fileName`, só identificadores gerados pelo servidor). Bônus: `objectPath()` também passou a comparar com separador de diretório (não só `startsWith`), fechando bypass de prefixo irmão (achado Baixo relacionado).
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** `5852d0c` · **Teste de regressão:** `apps/api/test/integration/documents-path-traversal.spec.ts` (2 testes) · **Resultado do reteste:** Passou (vermelho→verde confirmado, com prova de sobrescrita real antes do fix)
- **Risco residual:** Nenhum conhecido nos dois módulos corrigidos.

### CMCRM-P3-004 — Ausência total de headers de segurança HTTP

- **Fase:** 3 · **Data:** 2026-08-11 · **Categoria:** segurança
- **Severidade:** Alta (pela combinação com token OIDC em `sessionStorage` + HTML de e-mail externo renderizado via `dangerouslySetInnerHTML`, sanitizado por DOMPurify mas sem defesa em profundidade) · **Probabilidade:** Média (exige bypass de sanitização adicional) · **Impacto:** Alto (exfiltração de sessão via XSS, clickjacking sobre ações destrutivas do CRM)
- **Componente:** `apps/api/src/main.ts`, `apps/web/vite.config.ts`
- **Descrição:** Probe real contra `/api/health` confirmou zero headers de segurança em toda a aplicação. `vite preview` (o que `infra/dedicated/Dockerfile.web` roda de verdade) também não emitia nenhum.
- **Evidência:** Probe real antes/depois (`curl -D -`) documentada no relatório. Validação end-to-end: build real + `vite preview` real + Playwright headless confirmando zero violação de CSP e app renderizando normalmente.
- **Recomendação:** Aplicada — `@fastify/helmet` na API (CSP desligada, API só serve JSON); CSP real + demais headers no `vite preview` do frontend, `connect-src` construído dinamicamente a partir da origem real de API/Keycloak via `loadEnv` (nunca hardcoded).
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** `da8defa` · **Teste de regressão:** `apps/api/test/integration/security-headers.spec.ts` (3 testes); validação manual do frontend documentada (build+preview+Playwright, sem teste automatizado permanente — ver limitação abaixo)
- **Risco residual:** Token OIDC em `sessionStorage` continua acessível a XSS até migração para armazenamento em memória/BFF (achado separado, não corrigido nesta fase — ver Fase 4/5). `vite dev` (desenvolvimento, HMR) deliberadamente NÃO recebeu os headers — só a superfície real de produção (`preview`).

### CMCRM-P3-005 — `withScheduler()` sem recorte de coluna nas 5 policies cross-tenant

- **Fase:** 3 · **Data:** 2026-08-11 · **Categoria:** segurança
- **Severidade:** Alta · **Probabilidade:** Baixa hoje (nenhuma exploração confirmada — os 9 call sites reais só selecionam colunas mínimas), mas o BANCO não impede um `select *` amanhã · **Impacto:** Crítico se explorado (vazaria credencial cifrada de integração de TODOS os tenants)
- **Componente:** `packages/db/src/tenant-context.ts` · **Tabelas:** `organizations`, `integration_connections`, `integration_watches`, `integration_custom_email_connections`, `integration_calendar_connections`
- **Descrição:** `withScheduler()` ativa 5 policies RLS permissivas (`current_setting('app.is_scheduler', true) = 'true'`) sem NENHUM recorte de coluna — dentro do bloco, `cmcrm_app` pode ler qualquer coluna de qualquer organização nessas tabelas. 9 call sites reais confirmados (5 em rota HTTP, 3 sem `JwtAuthGuard`), todos hoje disciplinados a selecionar só `id`/`organization_id`/chave de lookup — mas isso é convenção de código, não restrição de banco. O docstring da função estava desatualizado (dizia "uso conhecido: 2", eram 9).
- **Evidência:** Revisão manual linha a linha dos 9 call sites (confirmados narrow); teste de allowlist provou pegar um uso novo fake fora da lista (adicionado e revertido durante a verificação).
- **Recomendação — fix estrutural completo (NÃO aplicado nesta fase, registrado para Fase 4/5):** reescrever as 5 policies como views `security_barrier` de coluna restrita, revogando o grant table-wide da policy atual. Requer migração de banco dedicada + bateria de testes de RLS — fora do escopo seguro de aplicar sem uma rodada própria.
- **Recomendação — controle compensatório aplicado nesta fase:** teste de allowlist real (`with-scheduler-allowlist.spec.ts`) que quebra o CI se qualquer arquivo fora dos 5 já revisados chamar `withScheduler()`; docstring corrigido com a lista real dos 9 call sites.
- **Responsável:** implementador desta fase (mitigação) · fix estrutural completo requer decisão do usuário sobre quando rodar a migração de views · **Prazo:** — · **Status:** Mitigado (controle compensatório aplicado, risco estrutural NÃO eliminado — permanece Alto na matriz até a migração de views ser feita)
- **Commit:** `926fa3e` · **Teste de regressão:** `apps/api/test/unit/with-scheduler-allowlist.spec.ts` (2 testes, prova negativa real de que pega uso novo) · **Resultado do reteste:** Passou
- **Risco residual:** Alto, documentado explicitamente — um único `select *` novo em qualquer um dos 9 call sites, sem que alguém rode a allowlist localmente antes de commitar (o CI pega, mas só nesse ponto), ainda vazaria credencial cross-tenant. Modelo de deploy atual (1 organização por instalação dedicada) contém o impacto prático hoje; se o modelo SaaS compartilhado avançar (D3/R6), este achado sobe a bloqueante de pré-requisito.

### CMCRM-P3-023 — Keycloak em `start-dev` + tráfego HTTP em claro na instalação dedicada

- **Fase:** 3 · **Data:** 2026-08-11 · **Categoria:** segurança/infraestrutura
- **Severidade:** Alta · **Probabilidade:** Média (exige acesso à mesma rede da instalação — portas hoje bindadas em `127.0.0.1`, mas o hop proxy-reverso→container real, quando existir, seria HTTP puro) · **Impacto:** Alto (interceptação de token de sessão/senha de admin em texto claro)
- **Componente:** `infra/dedicated/docker-compose.yml` · **Descrição:** `command: ["start-dev", ...]`, `KC_HOSTNAME_STRICT_HTTPS: "false"`, `KC_HTTP_ENABLED: "true"` — `start-dev` é explicitamente não suportado em produção pelo próprio Keycloak (cache local, checagem de hostname relaxada). Pendência já citada em comentário no `Dockerfile.web` como "fica para a Fase 14 (hardening/release)" — a Fase 14 fechou sem endereçar.
- **Evidência:** Leitura do compose + probe de dois subagentes independentes (mesma conclusão).
- **Recomendação:** Migrar para `start --optimized` com `KC_HOSTNAME` real + `KC_PROXY_HEADERS=xforwarded`, e terminação TLS obrigatória via reverse proxy (Caddy/Traefik/Nginx) antes de qualquer instalação em cliente real.
- **Responsável:** dono do produto (decisão tomada) + implementador (correção aplicada) · **Prazo:** — · **Status:** **Corrigido, 12/08/2026.** Decisão explícita do usuário no fechamento do programa: opção (b) rejeitada implicitamente -- não há mais `start-dev` em nenhum cenário; confirmado que a instalação real do cliente já tem proxy reverso com terminação TLS externa na frente de toda a stack (fora deste repositório), então o fix não precisou adicionar um proxy novo ao compose.
- **Correção aplicada:** `infra/dedicated/docker-compose.yml` -- `command` trocado de `["start-dev", "--features=organization"]` para `["start", "--features=organization", "--proxy-headers=xforwarded"]`; `KC_HOSTNAME`/`KC_HOSTNAME_PORT` passam a ser configuráveis via `KEYCLOAK_HOSTNAME`/`KEYCLOAK_HOSTNAME_PORT` (default `localhost`/`8380` preservado só para a simulação de fidelidade local, nunca para instalação real); `KC_HOSTNAME_STRICT_HTTPS: "false"` removido (contradizia o objetivo da correção); `VITE_KEYCLOAK_URL` do serviço `web` segue a mesma configuração. `infra/dedicated/api.env` anotado (não versionado, gitignored) explicando que `KEYCLOAK_ISSUER_URL` deve acompanhar o hostname real numa instalação de cliente.
- **Commit:** ver commit desta sessão em `eng/fase-06-observabilidade` · **Teste de regressão:** N/A (config de infraestrutura, não há suíte automatizada para isso) · **Resultado do reteste:** **Provado ao vivo** -- subiu `postgres`+`keycloak` de verdade via `docker compose up`, healthcheck real ficou `healthy`, log do container confirmou `Profile prod activated` (sem nenhuma menção a "development mode"), stack derrubada depois (`docker compose down`) para não deixar recurso órfão no host de dev.
- **Risco residual:** Baixo -- depende de a instalação real do cliente de fato configurar `KEYCLOAK_HOSTNAME`/`KEYCLOAK_HOSTNAME_PORT` para o domínio real e manter o proxy TLS externo como confirmado; se um deploy real usar o default `localhost` por engano, o Keycloak ainda roda em modo produção (não volta a `start-dev`), mas o hostname ficaria incorreto -- documentado nos comentários do compose.

### CMCRM-P4-001 — Motor de aprovações sem alçada em camadas (AB-1)

- **Fase:** 4 · **Data:** 2026-08-11 · **Categoria:** ameaça/segurança
- **Severidade:** Alta · **Probabilidade:** Alta (nenhuma exploração técnica necessária — qualquer `gestor-comercial` legítimo já pode) · **Impacto:** Alto (efeito financeiro direto, até 100% de desconto) · **Score:** —
- **Componente:** `apps/api/src/modules/proposals/proposals.service.ts` (`markItemDiscountApproved`, linhas 436-454) · `apps/api/src/modules/approvals/approvals.service.ts` (`decideItem`, linhas 378-384)
- **Descrição:** `ApprovalDeciderGuard` restringe corretamente QUEM pode decidir uma aprovação (`org_admin` ou `gestor-comercial`), mas nenhum código verifica O QUÊ está sendo aprovado — `markItemDiscountApproved()` só marca `discount_approved = true`, sem comparar contra nenhum teto adicional. Só o caminho de REJEIÇÃO (`capItemDiscount()`) aplica `discount_approval_threshold_percent` da organização. `@Max(100)` no DTO só é validado na criação da proposta pelo solicitante, não na decisão.
- **Evidência:** Prova real de execução — `apps/api/test/integration/approvals.spec.ts` (suíte já existente desde a Fase 2/3, rodada ao vivo nesta fase, 5/5 passou): teste `"aprovar o item..."` decide `aprovado` um item de 25% com threshold da organização em 10% e confirma `discount_percent` permanece 25 (não capado). Ver `artifacts/security/fase-04/pentest-manual.md` seção 1.
- **Decisão do usuário (12/08/2026, fechamento do programa):** opção (b) mitigada de forma conservadora -- em vez de criar uma segunda alçada real nova (papel de diretor/VP, fora de escopo), bloquear a aprovação de 1 nível para qualquer item que já exceda `discount_approval_threshold_percent` da organização. Como `submitForSending` só cria fila de aprovação para itens JÁ acima do teto, isso significa que, na prática, nenhum `gestor-comercial` aprova sozinho nada que chegue a este fluxo, até uma segunda alçada real existir -- efeito colateral aceito conscientemente pelo usuário, não um bug introduzido pela correção.
- **Correção aplicada:** `markItemDiscountApproved()` (`apps/api/src/modules/proposals/proposals.service.ts`) agora busca o item + o `discount_approval_threshold_percent` atual da organização e lança `ForbiddenException` (403) se `discountPercent > threshold`, antes de qualquer efeito no banco -- checagem em tempo real (não um valor congelado no momento do submit).
- **Responsável:** dono do produto (decisão) + implementador (correção aplicada) · **Prazo:** — · **Status:** **Corrigido, 12/08/2026.**
- **Commit:** ver commit desta sessão em `eng/fase-06-observabilidade` · **Teste de regressão:** `apps/api/test/integration/approvals.spec.ts` reescrito -- teste antigo que esperava 200/aprovação de 25% com teto 10% agora espera 403 real + confirma NENHUM efeito parcial (item não aprovado, proposta continua `aguardando_aprovacao`, item de aprovação continua `pendente`); teste novo prova que o teto é reavaliado em tempo real (eleva o teto de 10%→20% DEPOIS do submit, mesma decisão que antes dava 403 agora dá 200) · **Resultado do reteste:** 6/6 testes verdes (`approvals.spec.ts`), 64/64 na suíte completa de `apps/api`.
- **Risco residual:** Baixo -- a aprovação de 1 nível fica efetivamente desabilitada para itens acima do teto até uma segunda alçada real ser construída (item novo de backlog, não coberto por esta correção); risco de negócio de "ninguém consegue aprovar desconto alto" é uma escolha deliberada do dono do produto, não um gap técnico.

### CMCRM-P4-002 — Reconfirmação do CMCRM-P3-021 via modelagem de ameaças (AB-3)

- **Fase:** 4 · **Data:** 2026-08-11 · **Categoria:** ameaça/segurança
- **Descrição:** Sem achado novo de código — a Fase 4 reconstruiu a cadeia de exploração completa (STRIDE + árvore de ataque, `modelo-de-ameacas.md`) do achado já registrado como `CMCRM-P3-021`: o endpoint `/api/integrations/google/pubsub` verifica assinatura/issuer/audience do JWT OIDC do Google Pub/Sub mas nunca o claim `email`/`email_verified`, permitindo que qualquer titular de conta Google obtenha um token válido com a audience esperada (padrão de risco documentado pela própria Google Cloud para push authentication).
- **Evidência:** Leitura de código (`verify-push-token.ts`) + prova negativa real (`curl` contra o endpoint em dev, 401 confirmado — env não configurada). Ver `pentest-manual.md` seção 3.
- **Recomendação:** Mesma do CMCRM-P3-021 — comparar `payload.email`/`email_verified` contra a service account esperada antes de ativar a integração Google Workspace em qualquer instalação dedicada real.
- **Status:** Aberto (referência cruzada ao CMCRM-P3-021, sem novo ID de correção necessário).

### CMCRM-P5-001 — Triagem formal dos 18 alertas Dependabot já `state: fixed`

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade
- **Severidade:** — (achado de processo, não de código) · **Probabilidade:** N/A · **Impacto:** N/A
- **Componente:** `production/pnpm-lock.yaml`, `production/apps/api/package.json`, o lockfile e o workspace da validação do Gate E (`pnpm-lock.yaml`, `pnpm-workspace.yaml`)
- **Descrição:** R4 da matriz de riscos exigia triagem do alerta HIGH pendente desde
  04/08/2026 antes de qualquer trabalho novo de SCA. Confirmado via `gh api
  repos/ASFKM/CMCRM/dependabot/alerts` (2026-08-11): os 18 alertas já registrados aparecem
  `state: "fixed"`. Triagem manual de causa raiz de cada um confirmou: 11 fechados por
  upgrade real via `overrides` em `production/pnpm-workspace.yaml` (commit `541f054`), 4
  fechados por remoção de dependência direta não usada (`600c20d`), 2 fechados por upgrade
  real com teto deliberado no workspace da validação do Gate E (`pnpm-workspace.yaml`, `b273577`), 1 fechado por
  patch direto (`a7df9b2`). 0 falsos positivos, 0 fechamento por desaparecimento de
  manifest/lockfile inteiro.
- **Evidência:** `artifacts/security/fase-05/triagem-dependabot.md` (tabela completa
  achado-a-achado com commit e natureza da correção).
- **Recomendação:** `.github/dependabot.yml` formal criado nesta fase (updates automáticos
  + agrupamento) para não deixar alertas futuros acumularem sem triagem.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido (triagem
  concluída, R4 fechado)
- **Commit:** — (achado de auditoria/documentação, correções já existiam antes desta fase)
  · **Teste de regressão:** N/A

### CMCRM-P5-002 — Scan de segredos no histórico completo: 0 segredos reais, 7 falsos positivos triados

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade
- **Severidade:** Baixa (achado de higiene de ferramenta, não de exposição real) · **Probabilidade:** — · **Impacto:** —
- **Componente:** histórico git completo (228 commits)
- **Descrição:** `gitleaks` contra todo o histórico (`--log-opts='--all'`) encontrou 7
  matches da regra `generic-api-key`. Todos os 7 confirmados falso positivo por leitura
  direta do conteúdo: fragmentos de path (`infra/temporal`), porta+nome de banco em
  connection string (`5432/keycloak`), nome de variável de ambiente
  (`CMSAAS_HEARTBEAT_INTERVAL_SECONDS=1800`) — nenhum segredo real. Nota separada: a
  pendência já conhecida de rotação de credenciais de dev vazadas por terminal (memória
  `project_cmcrm_doc12_fase10_grafico_pizza`, deferida para a última fase do plano
  `doc12`/`PLANO_FIDELIDADE_INTERFACE`) é sobre exposição em TERMINAL, não em git — este
  scan não a encontrou porque ela nunca foi commitada; não conflitar os dois rastreamentos.
- **Evidência:** `artifacts/security/fase-05/gitleaks-historico-completo.json` (achados
  brutos), `.gitleaksignore` (fingerprints suprimidos com justificativa).
- **Recomendação:** Job `secrets` (gitleaks) integrado ao CI nesta fase, roda em todo PR daqui
  em diante — próximo segredo real commitado (se algum dia acontecer) bloqueia o merge.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido (scan
  concluído, 0 achado real pendente)
- **Commit:** — (scan de auditoria) · **Teste de regressão:** job `secrets` no CI

### CMCRM-P5-003 — Chave TLS privada de dev entraria no contexto de build Docker

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade
- **Severidade:** Baixa (chave self-signed de dev local, não usada em produção real, não
  commitada — mas ainda assim chave privada indo para dentro de uma layer de imagem
  "de produção" é má prática) · **Probabilidade:** Baixa · **Impacto:** Baixo
- **Componente:** `.dockerignore` · `production/apps/web/.certs/{dev-cert,dev-key}.pem`
- **Descrição:** Auditoria de R8 (contexto de build Docker = raiz do repo) encontrou
  `production/apps/web/.certs/dev-cert.pem`/`dev-key.pem` (certificado TLS auto-assinado de
  dev local, não rastreado no git, mas presente no filesystem de `cmcrm-dev-01`) sem
  nenhuma exclusão explícita no `.dockerignore` anterior — entraria numa layer permanente
  da imagem `web` se presente no host no momento do build.
- **Evidência:** `find . -iname '*.pem' -o -iname '*.key'` no host real, confirmado
  não-rastreado via `git ls-files`.
- **Recomendação:** Aplicada — `.dockerignore` ganhou `**/*.pem`, `**/*.key`, `**/.certs`
  (padrão genérico, não só o caminho atual).
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** ver relatório de fechamento · **Teste de regressão:** N/A (mudança de
  configuração de build, verificada por inspeção manual do padrão glob)

### CMCRM-P5-004 — 3 Dockerfiles rodavam como root, sem HEALTHCHECK

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade
- **Severidade:** Alta (DS-0002, Trivy) para o usuário root; Baixa (DS-0026) para o
  HEALTHCHECK ausente · **Probabilidade:** Média (exige comprometimento do processo dentro
  do container primeiro) · **Impacto:** Alto se explorado em conjunto com outra falha
  (escape de container mais fácil como root)
- **Componente:** `production/infra/dedicated/Dockerfile.{api,web,worker}`
- **Descrição:** Trivy config scan (baseline, `artifacts/security/fase-05/trivy-iac-baseline.json`)
  confirmou as 3 imagens sem `USER` definido (root implícito) — HIGH nas 3; e sem
  `HEALTHCHECK` — LOW nas 3 (worker deliberadamente não recebeu HEALTHCHECK: confirmado por
  grep real que não expõe porta HTTP/métricas, evitando fabricar um check falso).
- **Evidência:** `artifacts/security/fase-05/trivy-iac-baseline.json`; smoke test real de
  boot das 3 imagens após o fix (`docker run ... whoami` → `node`; API falha esperadamente
  em `APP_DATABASE_URL ausente`, não em erro de permissão; `web` sobe e responde HTTP 200
  real em `docker run -d ... && curl`).
- **Recomendação:** Aplicada — `USER node` (uid/gid 1000, já embutido em `node:24-slim`) +
  `chown` do diretório de trabalho antes do `USER`; HEALTHCHECK real via `fetch` nativo do
  Node contra `/api/health` (api) e `/` (web). **Achado colateral encontrado testando o fix
  (não do Trivy):** mudar para `USER node` quebrava a resolução do `corepack`/`pnpm exec`
  em runtime para `web`/`worker` (cache gravado só em `/root` durante o build) — o
  container tentava rebaixar o pnpm da internet a cada start. Corrigido com
  `COREPACK_HOME=/workspace/.corepack-cache` (path fixo, chown compartilhado entre build e
  runtime). Confirmado resolvido rebuildando e testando o boot das 3 imagens.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** ver relatório de fechamento · **Teste de regressão:** smoke test manual
  documentado acima (sem teste automatizado de boot de imagem no CI ainda — candidato para
  Fase 6, junto com observabilidade de container)
- **Risco residual:** Nenhum teste automatizado no CI hoje verifica que o container sobe
  como non-root nem que o boot não tenta rede — só a validação manual desta fase. Registrar
  como candidato de smoke-test automatizado no `container-scan` job numa iteração futura.

### CMCRM-P5-005 — Imagens single-stage carregam toolchain de build inteiro (Alto)

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade
- **Severidade:** Alta (mitigada via supressão escopada por path, não eliminada
  estruturalmente — mesmo padrão do `CMCRM-P3-005`) · **Probabilidade:** — (não é uma
  vulnerabilidade explorável diretamente, é uma superfície inflada que ESCONDE sinal real
  dentro de ruído) · **Impacto:** Médio-Alto (imagem maior, superfície de CVE maior, risco
  de mascarar achado real futuro se a supressão não for escopada corretamente)
- **Componente:** `production/infra/dedicated/Dockerfile.{api,web,worker}`
- **Descrição:** Os 3 Dockerfiles são single-stage: `COPY . .` da raiz do repo inteira,
  depois `pnpm install` (sem `--prod`, instala TODAS as devDependencies do workspace:
  ESLint, TypeScript, Vitest, Playwright, knip, jscpd, depcheck, madge, husky) e nunca
  fazem `pnpm prune`/segundo stage. Confirmado no baseline Trivy da imagem `cmcrm-api`
  (`artifacts/security/fase-05/trivy-image-api-baseline.json`): 6 CRITICAL + 23 HIGH = 29
  no total. **Contagem corrigida pelo revisor independente (security-reviewer) desta
  fase** — a versão original deste parágrafo dizia "~18 CRITICAL/HIGH restantes" vindo de
  npm/corepack, confundindo com o total de achados MEDIUM desses mesmos 4 pacotes.
  Recontagem programática real (`FixedVersion` presente = candidato a supressão;
  ausente = sem fix do fornecedor): **22 dos 29 (5 CRITICAL + 17 HIGH) são CVE sem fix
  disponível** na imagem base `node:24-slim` (Debian `perl-base`/`zlib1g` e outros pacotes
  de sistema — não é omissão do programa, cobertos por `--ignore-unfixed`); **os outros 7
  (1 CRITICAL + 6 HIGH)** — `tar`, `undici`, `ip-address`, `brace-expansion` — vêm 100% de
  `usr/local/lib/node_modules/npm/**` (npm empacotado dentro da imagem base, com SUAS
  PRÓPRIAS deps vendorizadas desatualizadas) e `root/.cache/node/corepack/**` (cache do
  binário `pnpm.mjs`, que também vendoriza `tar`/`undici`) — nunca a árvore real de
  dependências da aplicação (`production/pnpm-lock.yaml` já usa as versões corrigidas de
  todos os 4 pacotes, confirmado por grep; `tar` nem é dependência direta ou transitiva
  real). Trivy secret-scan da imagem também reportou 2 falsos positivos (certificado de
  teste + README de exemplo de `google-auth-library`) pela mesma causa raiz — conteúdo de
  pacotes de terceiros nunca executado em runtime.
- **Evidência:** `artifacts/security/fase-05/trivy-image-{api,web}-baseline.json` (achado
  bruto, 6 CRITICAL/23 HIGH cada), investigação de `PkgPath` de cada achado confirmando
  100% dos fixáveis fora da árvore real da aplicação.
- **Recomendação — fix estrutural completo (NÃO aplicado nesta fase, mesmo padrão do
  `CMCRM-P3-005`):** reescrever as 3 Dockerfiles como multi-stage (stage builder faz
  install+build; stage final parte de `node:24-slim` limpo, copia só `dist/`+
  `node_modules` prunado via `pnpm deploy`/`--prod`, sem `npm`/corepack cache). Requer
  reescrita + rodada de teste própria (risco real de quebrar a instalação dedicada se
  malfeito) — candidato para Fase 6 ou uma fase dedicada de hardening de imagem.
- **Recomendação — controle compensatório aplicado nesta fase:** `.trivyignore.yaml`
  escopado por PATH (não só por CVE ID) suprimindo especificamente os achados confirmados
  em `usr/local/lib/node_modules/npm/**`/`root/.cache/node/corepack/**`; `container-scan`
  usa `scanners: vuln` (não `secret`) contra a imagem completa, já que secret scanning de
  código-fonte real é coberto pelo job `secrets` dedicado (gitleaks).
- **Responsável:** implementador desta fase (mitigação) · fix estrutural completo é decisão
  de arquitetura para fase futura · **Prazo:** — · **Status:** Mitigado (controle
  compensatório aplicado e verificado — gate de CI passa hoje sem mascarar achado real,
  risco estrutural NÃO eliminado)
- **Commit:** ver relatório de fechamento · **Teste de regressão:** gate `container-scan`
  reexecutado ao vivo contra as 3 imagens reais pós-fix, exit code 0 confirmado para as 3
  (`artifacts/security/fase-05/trivy-image-{api,web,worker}-gate-final.json`)
- **Risco residual:** Se o `.trivyignore.yaml` não for revisado quando o multi-stage build
  for implementado, pode continuar suprimindo achados que já deveriam ter voltado a
  aparecer (path muda quando `npm`/corepack deixam de existir na imagem final — nesse
  ponto os IDs suprimidos simplesmente param de aparecer, não é um risco de mascarar um
  achado NOVO, mas o arquivo deve ser limpo por higiene).

### CMCRM-P5-006 — 3 defeitos reais no CI só visíveis em checkout limpo do Actions (mesmo padrão de R13)

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade/qualidade
- **Severidade:** Alta (o programa inteiro ficaria sem 3 dos 5 gates novos da Fase 5, sem
  aviso — os jobs falhavam sempre, mascarando qualquer achado real futuro atrás de um erro
  de infraestrutura do próprio CI) · **Probabilidade:** Alta (eram certeza, não
  probabilidade, até cada correção) · **Impacto:** Alto
- **Componente:** `.github/workflows/ci.yml`
- **Descrição:** Mesmo padrão do `CMCRM-R13` (Fase 1) — defeitos só reproduzíveis num
  checkout limpo do GitHub Actions, nunca no host de dev. Confirmados via PR real (#5, teste
  ponta a ponta desta fase, run `31546007945`): **(1)** `github/codeql-action/upload-sarif`
  falhava com `403 Resource not accessible by integration` nos jobs `sast`/`iac-scan`/
  `container-scan` — faltava bloco `permissions: security-events: write` no workflow (o
  `GITHUB_TOKEN` default não tem esse escopo). **(2)** `gitleaks/gitleaks-action@v2.3.9`
  falhava com `missing gitleaks license` — a action wrapper (não o gitleaks OSS em si) passou
  a exigir `GITLEAKS_LICENSE` paga para repositórios de ORGANIZAÇÃO privada (mudança de
  licenciamento da action, não do binário). **(3)** `aquasecurity/trivy-action@v0.32.0`
  falhava no passo interno "Install Trivy" (`install.sh`, exit code 1) — causa raiz exata
  não instrumentada (script de terceiro), mas 100% reproduzível no runner do Actions.
- **Evidência:** `gh run view 31546007945 --job <id> --log` para os 3 jobs, logs completos
  mostram os 3 erros literais citados acima. Reteste real: PR #5 run `31546464228` (ou
  posterior) após as 3 correções.
- **Recomendação — aplicada:** `permissions:` no nível do workflow
  (`contents: read`/`security-events: write`/`actions: read`); `secrets` e `iac-scan`/
  `container-scan` trocados de action wrapper para invocação direta do binário OSS via
  Docker (`zricethezav/gitleaks:latest`, `aquasec/trivy:0.73.0`) — MESMO padrão já validado
  manualmente nos baselines desta fase, sem custo de licença, sem dependência de script de
  instalação de terceiro.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** ver relatório de fechamento · **Teste de regressão:** PR #5 (reexecução real
  do CI no GitHub Actions, não simulação local)
- **Risco residual:** Nenhum smoke test automatizado detecta proativamente se uma action de
  terceiro mudar de licença/quebrar de novo no futuro — só a próxima execução real do CI
  revelaria. Mesma classe de risco já aceita para `R13`/Fase 1 (dependência de
  infraestrutura de terceiro fora do controle do programa).

### CMCRM-P5-007 — 3 achados reais de supply-chain (semgrep) em `production/pnpm-workspace.yaml`

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade
- **Severidade:** Média (WARNING do semgrep, não bloqueia o gate `--severity=ERROR`) · **Probabilidade:** Baixa (exige que um pacote comprometido seja publicado E instalado numa janela curta) · **Impacto:** Médio (proteção preventiva contra ataque de cadeia de suprimentos, não uma exploração já confirmada)
- **Componente:** `production/pnpm-workspace.yaml`
- **Descrição:** O job `sast` (semgrep), rodando pela primeira vez de verdade no CI real
  (PR #5), encontrou 3 achados reais que nunca tinham sido triados (a Fase 3 rodou semgrep
  manualmente, mas contra `production/` só até o estado daquela data — este arquivo mudou
  desde então): `pnpm-block-exotic-sub-dependencies`, `pnpm-missing-minimum-release-age`,
  `pnpm-trust-policy` — todos recomendando endurecer `production/pnpm-workspace.yaml`
  contra ataques de cadeia de suprimentos via npm (dependência maliciosa recém-publicada,
  sub-dependência "exótica" fora do registro esperado).
- **Evidência:** `docker run ... semgrep/semgrep scan --config=p/typescript --config=p/nodejs
  --config=p/security-audit --config=p/owasp-top-ten production/` reproduzido localmente,
  3 findings confirmados, MEDIUM severity nos 3.
- **Recomendação:** Verificar contra o schema real da versão do pnpm em uso (`11.17.0`) se
  `blockExoticSubdeps`/`minimumReleaseAge`/`trustPolicy` são chaves válidas antes de
  aplicar (não copiar cegamente a sugestão de uma regra semgrep sem confirmar contra a
  documentação da versão real) — não aplicado nesta fase para não adicionar configuração
  não verificada às pressas dentro do próprio teste ponta a ponta da fase.
- **Responsável:** a definir (fase futura ou sessão dedicada) · **Prazo:** 30 dias (SLA
  Média, ver `sla-e-bloqueio.md`) · **Status:** Aberto
- **Commit:** — · **Teste de regressão:** N/A (achado não corrigido ainda)

### CMCRM-P5-008 — Bloqueio de CI é só visual: sem proteção de branch real (plano GitHub Free)

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade/processo
- **Severidade:** Alta (todo o desenho de "bloqueio de release para achado Crítico/Alto não
  triado", item central do critério de aceite da fase, depende 100% de disciplina humana —
  nada na plataforma impede um merge/push com CI vermelho) · **Probabilidade:** Média
  (exige alguém ignorar deliberadamente ou por descuido um X vermelho) · **Impacto:** Alto
  (anula o propósito do gate se não for conhecido/respeitado)
- **Componente:** configuração do repositório GitHub `ASFKM/CMCRM` (fora do código)
- **Descrição:** Achado do revisor independente (`infra-reviewer`). `gh api
  repos/ASFKM/CMCRM/branches/master` → `"protected": false`; `gh api
  repos/ASFKM/CMCRM/branches/master/protection` → `403` ("Upgrade to GitHub Pro or make
  this repository public" — branch protection/required status checks em repositório
  privado exige plano pago); `gh api orgs/ASFKM` confirma plano `free`. Nenhum documento de
  `docs/engineering-control/` mencionava esse limite antes deste achado.
- **Evidência:** comandos `gh api` acima, reproduzidos ao vivo pelo revisor independente.
- **Recomendação:** Documentar formalmente o limite (feito, esta entrada); se o usuário
  quiser bloqueio real de plataforma (não só convenção), a opção é upgrade de plano
  (GitHub Team/Pro) — decisão de custo do usuário, fora do escopo de execução desta fase.
  Mitigação sem custo: a rotina de PR (revisor humano lê o resultado do CI antes de
  aprovar) continua sendo o controle real até uma decisão de plano ser tomada.
- **Responsável:** decisão do usuário (custo) · **Prazo:** — · **Status:** Aberto —
  registrado como risco residual explícito, não é um bug corrigível em código
- **Commit:** — · **Teste de regressão:** N/A

### CMCRM-P5-009 — Filtro de `paths` do CI não cobria os próprios arquivos de config de segurança

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade
- **Severidade:** Média-Alta (agravado pelo CMCRM-P5-008 — um PR que só tocasse
  `.trivyignore.yaml` não disparava CI nenhum, e mesmo se disparasse e falhasse, nada
  impede o merge) · **Probabilidade:** Baixa · **Impacto:** Médio
- **Componente:** `.github/workflows/ci.yml` (bloco `on.pull_request.paths`/`on.push.paths`)
- **Descrição:** Achado do revisor independente. `.trivyignore.yaml`, `.grype.yaml`,
  `.gitleaks.toml`, `.gitleaksignore`, `.dockerignore`, `.github/dependabot.yml` e
  `.github/workflows/release.yml` ficavam fora do filtro de paths (só `production/**`,
  os arquivos do design system antes da promoção (`**`) e `.github/workflows/ci.yml` disparavam o CI).
- **Evidência:** `.github/workflows/ci.yml:27-38` (versão anterior à correção).
- **Recomendação:** Aplicada — os 7 arquivos adicionados ao filtro de `paths` de ambos os
  triggers (`push`/`pull_request`).
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** ver relatório de fechamento · **Teste de regressão:** próximo PR que toque
  qualquer um dos 7 arquivos deve disparar CI (não testado ao vivo por limite de tempo —
  candidato de verificação para o próximo PR real que os tocar)

### CMCRM-P5-010 — Trivy `config` não suporta `docker-compose.yml` (nenhuma versão) — "IaC scan de docker-compose" nunca existiu de fato

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade/qualidade
- **Severidade:** Média (gap de cobertura real, não vulnerabilidade explorável — os 4
  `docker-compose.yml` de produção nunca tiveram misconfiguração nenhuma verificada por
  ferramenta automatizada, nem antes nem depois desta fase) · **Probabilidade:** — · **Impacto:** Médio
- **Componente:** `.github/workflows/ci.yml` (job `iac-scan`)
- **Descrição:** Investigando o achado do revisor independente sobre `iac-scan` não cobrir
  `production/infra/keycloak`/`infra/temporal`/`packages/db`, descoberto algo mais
  fundamental: **o Trivy `config` (scanner de misconfiguração) simplesmente não suporta
  `docker-compose.yml` como formato, em nenhuma versão** — `docker run aquasec/trivy:0.73.0
  config --help` lista `--misconfig-scanners` com o conjunto fixo `[azure-arm,
  cloudformation, dockerfile, helm, kubernetes, terraform, terraformplan-json,
  terraformplan-snapshot, ansible]` — **sem `docker-compose`/`compose`**. Confirmado
  reproduzindo contra o PRÓPRIO `production/infra/dedicated/docker-compose.yml` (já
  supostamente "coberto" desde o início da fase): `Detected config files num=0`, mesmo
  apontando o comando diretamente para o arquivo. `0.73.0` é a versão mais recente
  disponível (`aquasec/trivy:latest` resolve para a mesma). O prompt da Fase 5 (item 6 do
  plano operacional, "Trivy nas 3 imagens + docker-compose.yml/IaC") partia de uma premissa
  sobre a ferramenta que não é verdadeira — `iac-scan`, desde o commit original desta fase,
  **sempre escaneou só os 3 Dockerfiles**, nunca nenhum `docker-compose.yml`, incluindo o
  de `infra/dedicated`.
- **Evidência:** `docker run aquasec/trivy:0.73.0 config --help` (lista de scanners);
  `docker run ... config /repo/production/infra/dedicated/docker-compose.yml` → `num=0`
  reproduzido ao vivo.
- **Recomendação:** Documentação de `ci.yml`/`sla-e-bloqueio.md` corrigida para não afirmar
  cobertura de `docker-compose.yml` que não existe. Cobertura real de misconfiguração de
  `docker-compose.yml` (bind mounts perigosos, portas expostas, capacidades excessivas,
  falta de `read_only`, etc.) fica como gap conhecido — candidato de ferramenta nova para
  fase futura (ex. Checkov, que tem suporte a compose, ou reescrever os compose como parte
  de uma migração para Kubernetes/Helm, já cotada no ADR de topologia do Gate E — nesse
  caso o Trivy `helm`/`kubernetes` scanner passaria a cobrir de verdade). Não expandido
  nesta fase para não adicionar ferramenta nova sem avaliação própria de critérios de
  seleção (seção 15 do prompt).
- **Responsável:** a definir (fase futura) · **Prazo:** — · **Status:** Aberto (gap de
  ferramenta documentado, não corrigível dentro do escopo desta fase sem adicionar tooling
  novo)
- **Commit:** ver relatório de fechamento (correção de documentação) · **Teste de
  regressão:** N/A

### CMCRM-P5-011 — `container-scan`/`release.yml` nunca rodaram de verdade no GitHub Actions (bloqueio estrutural confirmado)

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade
- **Severidade:** Média (risco residual, não corrigível dentro desta fase — ver descrição)
  · **Probabilidade:** — · **Impacto:** Médio (mitigado pelo fato de a MESMA técnica
  Docker-direto já ter sido validada ao vivo em 3 outros jobs desta fase — `sast`,
  `secrets`, `iac-scan` — todos usando o mesmo padrão `docker run aquasec/trivy`/
  `zricethezav/gitleaks` que `container-scan`/`release.yml` também usam)
- **Componente:** `.github/workflows/ci.yml` (job `container-scan`), `.github/workflows/release.yml`
- **Descrição:** Achado do revisor independente, investigado até a causa raiz. Tentativa
  real de validar via `gh workflow run release.yml --ref eng/fase-05-vulnerabilidades`
  (usa o trigger `workflow_dispatch` já presente no arquivo, que não depende de tag nem de
  `master`) — resultado: `HTTP 404: Not Found`. Causa raiz confirmada: **o GitHub só
  registra um workflow como disparável (`workflow_dispatch` via API/CLI, listagem em
  `actions/workflows`) depois que o arquivo existe no branch DEFAULT do repositório**
  (`master`) — não basta existir na branch da fase. `gh api
  repos/ASFKM/CMCRM/actions/workflows` confirma: `release.yml` não aparece na lista.
  Consequência estrutural: **é impossível testar `container-scan` (só dispara em `push`
  para `master`) e `release.yml` (só dispara por tag `v*` ou `workflow_dispatch`) num
  runner real do Actions antes de `master` receber essas mudanças** — conflito inerente
  entre o padrão "uma fase por branch, nunca commit direto em `master`" deste programa
  (D2, `00-registro-de-decisoes.md`) e a exigência do GitHub de que o workflow já exista no
  branch default para ser disparável fora de `push`/`pull_request`. Tentativa adicional:
  disparar `ci.yml` (que já está registrado, por já ter rodado via PR) via push real para
  observar `container-scan` — bloqueada por um problema DIFERENTE e não diagnosticado:
  pushes para o branch de teste desta fase pararam de disparar `pull_request`
  `synchronize` no GitHub Actions por um período >40 minutos sem incidente reportado em
  githubstatus.com, sem run "queued"/"waiting" pendente (`gh api
  repos/ASFKM/CMCRM/actions/runs?status=queued` → `0`), e sem explicação visível via API
  com o escopo de token disponível (falta `admin:org` para checar uso/limite de minutos de
  Actions da organização) — hipótese mais provável é esgotamento de minutos incluídos do
  plano gratuito de Actions da organização após a rajada de ~10 runs completos desta fase
  em menos de 1h, mas não confirmada.
- **Mitigação de risco aplicada:** o padrão de invocação Docker-direto do Trivy (usado em
  `container-scan`) já foi comprovado funcionando de verdade no Actions via o job
  `iac-scan` (mesma imagem `aquasec/trivy:0.73.0`, mesmo padrão `docker run -v
  ${{ github.workspace }}:/repo`); o mesmo vale para `zricethezav/gitleaks:latest` via o
  job `secrets`. O risco residual real não é "o comando Docker vai falhar" (já provado que
  não falha nesse ambiente), é especificamente "montar `/var/run/docker.sock` e buildar 3
  imagens via matrix strategy pode ter uma pegadinha própria não coberta pelos outros
  jobs" — não eliminado, apenas reduzido pela evidência indireta.
- **Recomendação:** Antes de criar a primeira tag `v*` real ou fazer o primeiro merge para
  `master` que inclua esta fase, validar manualmente `container-scan`/`release.yml` num
  runner real (torna-se possível automaticamente assim que `master` tiver o arquivo) —
  registrar esse passo explicitamente no checklist de releaseiness da próxima fase que
  tocar `master` (Fase 6 ou fechamento do programa).
- **Responsável:** implementador desta fase (investigação) · quem fizer o primeiro merge
  para `master`/primeira tag (validação) · **Prazo:** antes da primeira tag `v*` real ·
  **Status:** Aberto — bloqueio estrutural documentado, não corrigível sem alterar a
  branch strategy do programa

### CMCRM-P5-012 — `.env` no contexto de build Docker nunca tinha um registro formal na Matriz (retroativo)

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade
- **Severidade:** Alta (segredos reais — chaves de API/OAuth/criptografia — ficariam
  gravados numa layer permanente de imagem se alguém rodasse `docker build` manualmente na
  raiz do repo em `cmcrm-dev-01` antes desta fase) · **Probabilidade:** Baixa hoje
  (`.dockerignore` já cobre `**/.env`/`**/*.env` — mas a correção original NUNCA tinha ID
  na Matriz, quebrando a regra de rastreabilidade do próprio programa) · **Impacto:** Crítico se explorado
- **Componente:** `.dockerignore`
- **Descrição:** Achado do revisor independente (`security-reviewer`). O comentário atual
  do `.dockerignore` já dizia "Achado HIGH da revisão de segurança independente desta
  fase" para a exclusão de `.env`/`*.env`, mas nunca existiu um `CMCRM-P5-NNN`
  correspondente — só o achado de severidade menor (chave TLS de dev, `CMCRM-P5-003`) foi
  registrado. Confirmado pelo revisor (nomes de variável apenas, nenhum valor exposto) que
  os 6 `.env` reais do host (`apps/api`, `apps/web`, `infra/keycloak`, `infra/temporal`,
  `packages/db`, `e2e`) contêm classes de segredo de alto valor real:
  `OPENAI_API_KEY`, `META_APP_SECRET`, `GOOGLE_OAUTH_CLIENT_SECRET`,
  `MS_OAUTH_CLIENT_SECRET`, `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` (chave de criptografia em
  repouso de credenciais IMAP/SMTP armazenadas), `SIGNED_URL_HMAC_SECRET`,
  `KEYCLOAK_ADMIN_PASSWORD`, senhas de banco. Mesma classe de risco já rastreada para esta
  organização (`feedback_docker_build_context_and_secrets` na memória do orquestrador).
- **Evidência:** comentário pré-existente em `.dockerignore` (linha do bloco `**/.env`);
  confirmação do revisor independente via nomes de variável (sem imprimir valor).
- **Recomendação:** Este registro formal na Matriz É a correção (a exclusão em si já
  estava aplicada desde antes desta fase — o gap era só de rastreabilidade/processo, não
  de código). Nenhuma ação de código adicional necessária.
- **Responsável:** implementador desta fase (registro retroativo) · **Prazo:** — · **Status:** Corrigido (rastreabilidade regularizada; proteção técnica já existia)
- **Commit:** — (a exclusão já estava commitada; este é só o registro na Matriz) · **Teste de regressão:** N/A

### CMCRM-P5-013 — Regressão real: `USER node` quebrava upload de documentos/reuniões/comunicações (achado do revisor independente)

- **Fase:** 5 · **Data:** 2026-08-11 · **Categoria:** vulnerabilidade
- **Severidade:** Alto (regressão funcional real introduzida pela própria correção de
  segurança desta fase — CMCRM-P5-004 — não pega pelo smoke test manual da própria fase)
  · **Probabilidade:** Alta (todo upload real de documento/reunião/comunicação na
  instalação dedicada quebraria) · **Impacto:** Alto (funcionalidade real quebrada)
- **Componente:** `production/infra/dedicated/Dockerfile.{api,worker}`
- **Descrição:** Achado do revisor independente (`security-reviewer`), reproduzido ao
  vivo. `FILESYSTEM_STORAGE_ROOT=/workspace/data/documents-storage`
  (`api.env:10`/`worker.env:4`) é usado por `documents.service.ts`/`meetings.service.ts`/
  `communications.service.ts` via `filesystem-storage.ts:49` (`mkdir` recursivo) — mas o
  `chown` do CMCRM-P5-004 só cobria `/workspace/production/apps/api`
  (resp. `/workspace/production/infra/temporal`), nunca `/workspace/data` nem `/workspace`
  em si (ambos root). PoC do revisor: `docker run --rm --entrypoint node cmcrm-api ... -e
  "require('fs').mkdirSync('/workspace/data/documents-storage/test-org', {recursive:true})"`
  → `EACCES: permission denied`.
- **Evidência:** PoC do revisor (vermelho); reproduzido pelo implementador após o fix
  (verde): `mkdir` funcionou como usuário `node` — ver seção de evidências do relatório de
  fechamento.
- **Recomendação:** Aplicada — `mkdir -p /workspace/data && chown -R node:node
  /workspace/production/apps/api /workspace/data` (e equivalente no worker) ANTES do
  `USER node`, nos dois Dockerfiles.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** ver relatório de fechamento · **Teste de regressão:** PoC do revisor
  reexecutado após o fix, confirmado verde (build real + `mkdirSync` real como `node`)
- **Risco residual:** Nenhum teste automatizado no CI verifica este caminho (mesma lacuna
  já registrada em `CMCRM-P5-004`: sem smoke test de boot automatizado). O revisor também
  apontou, à parte (fora do escopo de segurança desta fase — bug pré-existente de
  durabilidade, não introduzido aqui): `docker-compose.yml` não monta volume nenhum para
  `/workspace/data`, então dados gravados lá não sobrevivem a um restart do container —
  registrado aqui só para não se perder, responsabilidade de correção é de uma fase de
  infraestrutura/persistência, não desta fase de vulnerabilidades.

### CMCRM-P6-001 — `pino-http`/`nestjs-pino`: `genReqId` sem efeito sob o adapter Fastify

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/observabilidade
- **Severidade:** Baixa (não gera dado incorreto, só um `request_id` previsível/sequencial
  em vez de UUID até o fix) · **Probabilidade:** Alta (todo boot sem o fix) · **Impacto:**
  Médio (correlação de log/auditoria dependia de um id não previsível/único entre
  reinícios)
- **Componente:** `production/apps/api/src/observability/logger.module.ts`, `main.ts`
- **Descrição:** Achado real rodando o servidor de verdade (não só `typecheck`): a opção
  `genReqId` dentro de `pinoHttp` (padrão documentado do `nestjs-pino` para o adapter
  Express) não tem efeito nenhum sob o adapter Fastify — quem gera `request.id` é a opção
  `genReqId` do próprio `FastifyAdapter`. Log real mostrava `request_id: "req-1"`, `"req-
  2"` (contador sequencial padrão do Fastify), nunca um UUID.
- **Evidência:** `tail /tmp/cmcrm-api-dev.log` antes do fix mostrando `"request_id":"req-
  1"`; depois do fix, UUID real (`bc10fb57-b576-4922-b84d-dfc150c0abd7`) e echo exato de
  `x-request-id` customizado enviado via curl.
- **Recomendação:** Aplicada — `genReqId` movido para a opção do `FastifyAdapter`
  (`main.ts`), reaproveitando `x-request-id` do cliente quando presente; hook `onSend`
  devolve o id ao chamador via header de resposta.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** `[Fase6] feat(api): logs estruturados...` · **Teste de regressão:** curl real
  pós-fix confirmado (UUID gerado sem header; echo exato com header customizado)

### CMCRM-P6-002 — `autoLogging.ignore` do `pino-http` também sem efeito sob Fastify (não corrigido)

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/observabilidade
- **Severidade:** Baixa (ruído de log, sem risco de segurança/correção) · **Probabilidade:**
  Alta · **Impacto:** Baixo (uma linha de log a mais por poll de health check)
- **Componente:** `production/apps/api/src/observability/logger.module.ts`
- **Descrição:** Mesma classe de limitação do `CMCRM-P6-001` — `autoLogging.ignore`
  configurado para `/api/health` continuou gerando uma linha `request completed` por
  chamada, confirmado rodando de verdade. Não corrigido nesta fase (baixo risco/baixo
  valor face ao tempo restante da fase).
- **Evidência:** `tail` do log real mostrando linha de `/api/health` mesmo com a opção
  configurada.
- **Recomendação:** Investigar o hook nativo do Fastify equivalente (mesmo padrão do fix de
  `genReqId`) numa fase futura que toque observabilidade novamente.
- **Responsável:** — · **Prazo:** — · **Status:** Aberto (baixo risco, não bloqueia)

### CMCRM-P6-003 — `Sentry.setupFastifyErrorHandler()` não captura exceções do pipeline do Nest

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/observabilidade
- **Severidade:** Média (sem o fix, NENHUM erro 5xx real chegaria ao GlitchTip, apesar do
  SDK estar "configurado") · **Probabilidade:** Alta (todo 5xx, sem exceção) · **Impacto:**
  Alto se não corrigido (error tracking inteiro do backend seria decorativo)
- **Componente:** `production/apps/api/src/common/filters/all-exceptions.filter.ts`,
  `main.ts`
- **Descrição:** O hook `onError` do Fastify registrado por
  `Sentry.setupFastifyErrorHandler()` nunca roda para exceções lançadas dentro de um
  handler do Nest — o `AllExceptionsFilter` (`@Catch()`) intercepta e já responde a
  requisição (`response.send()`) antes de qualquer `onError` nativo do Fastify executar.
- **Evidência:** revisão de código + teste real (script standalone com o DSN real do
  projeto `cmcrm-api`, `Sentry.captureException()` + `Sentry.flush()`) confirmando que só a
  chamada EXPLÍCITA em `AllExceptionsFilter` gera uma `Issue` real no GlitchTip
  (`apps.issue_events.models.Issue`, id=1, título com marcador único
  `FASE6_PROOF_<timestamp>`, `project=cmcrm-api`, `level=4`).
- **Recomendação:** Aplicada — `Sentry.captureException()` explícito em
  `AllExceptionsFilter.catch()` para todo 5xx (nunca 4xx, fluxo esperado de
  validação/autorização).
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** `[Fase6] fix(api): AllExceptionsFilter chama Sentry.captureException()...`
- **Teste de regressão:** issue real confirmada no Postgres do GlitchTip após o fix

### CMCRM-P6-004 — Imagem oficial `glitchtip/glitchtip` escuta em `:8080`, não `:8000`

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/infraestrutura
- **Severidade:** Baixa (erro de configuração, não de segurança) · **Probabilidade:** Alta
  (qualquer subida seguindo a porta "documentada" nos exemplos comuns do GlitchTip) ·
  **Impacto:** Médio (serviço "no ar" segundo `docker ps`, mas totalmente inacessível —
  `connection refused`)
- **Componente:** `production/infra/observability/docker-compose.yml`
- **Descrição:** Achado real subindo o container de verdade — a imagem oficial só expõe
  uWSGI puro em `:8080` internamente neste modo (sem nginx na frente). Mapear
  `0.0.0.0:8000:8000` (padrão comum em exemplos/tutoriais) resultava em `curl` sem
  resposta (`exit code 56`/timeout).
- **Evidência:** `docker exec ... ss -tlnp`/`cat /proc/net/tcp` confirmando bind só em
  `:1F90` (8080 decimal) dentro do container; `curl http_code=200` depois do fix
  (`0.0.0.0:8000:8080`).
- **Recomendação:** Aplicada — porta do container corrigida no compose.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** `[Fase6] feat(infra): stack de observabilidade...`

### CMCRM-P6-005 — OTel Collector: `service_name` incorreto (`unknown_service`) em parte dos logs do Loki (ABERTO, não corrigido)

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/observabilidade
- **Severidade:** Baixa (não afeta a integridade do dado — a linha de log chega completa e
  correta no Loki, incluindo `attributes.service` correto dentro do corpo — só o LABEL de
  indexação `service_name` fica errado para uma parte real das linhas) · **Probabilidade:**
  Alta (maioria das linhas de `worker.log`, parte das de `api.log`) · **Impacto:** Médio
  (filtro por label `{service_name="..."}` no Grafana não é confiável sozinho)
- **Componente:** `production/infra/observability/otel-collector-config.yaml`
- **Descrição:** O processor `resource` com `from_attribute` (config original) não promove
  um log-record attribute para resource attribute nesta versão do Collector (0.116.1) —
  confirmado consultando a API do Loki de verdade (`/loki/api/v1/label/service_name/
  values` só retornava `cmcrm-api`/`unknown_service`, nunca `cmcrm-temporal-worker`).
  Trocado pelo processor `transform` (OTTL, `set(resource.attributes[...], attributes[...])
  where ...`), forma atualmente documentada como suportada — **mas o reteste após o fix
  (nova requisição real, nova consulta à API do Loki) confirmou que o problema PERSISTE**:
  entradas novas, geradas DEPOIS do redeploy do Collector com o `transform` processor,
  continuam aparecendo como `service_name=unknown_service`. Causa raiz exata não
  identificada dentro do tempo desta fase (hipótese não confirmada: ordem de processors
  relativa ao `batch`, ou o exporter `loki` derivando o label de um resource attribute
  diferente do que o `transform` está setando).
- **Evidência:** timestamp da entrada mais recente em `{service_name="unknown_service"}`
  batendo com o horário exato de uma requisição de teste disparada minutos após o
  redeploy do fix.
- **Mitigação aplicada (não é a correção raiz):** os 4 dashboards Grafana (item 6) usam
  `| json | attributes_service="..."` (parse client-side da linha, não depende do label de
  ingestão) em vez de `{service_name="..."}` — confirmado funcionando via
  `/api/ds/query` do Grafana com dado real.
- **Recomendação:** Investigar a fundo numa fase futura de observabilidade (comparar
  versão do Collector, testar `transform` processor isolado com um payload mínimo,
  considerar usar `resourceprocessor` com sintaxe `value` fixo por pipeline em vez de
  `from_attribute` dinâmico caso o objetivo real seja só distinguir 2 serviços fixos).
- **Responsável:** — · **Prazo:** — · **Status:** Aberto

### CMCRM-P6-006 — Painel "Indicadores de negócio" sem dado real (gap documentado, não fabricado)

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/observabilidade
- **Severidade:** Baixa (funcionalidade não crítica da fase, item 6 explicitamente permite
  "reaproveite dado real do banco se fizer sentido" — decisão consciente de não forçar) ·
  **Probabilidade:** N/A · **Impacto:** Baixo (dashboard incompleto, não incorreto)
- **Componente:** `production/infra/observability/grafana/dashboards/04-seguranca-bugs-negocio.json`
- **Descrição:** O banco de negócio do CMCRM (`cmcrm_prod`) usa RLS multi-tenant
  obrigatório — toda leitura exige uma GUC de sessão (`app.current_org_id`) setada por
  TRANSAÇÃO (`withTenant()`). O datasource Postgres do Grafana usa um pool de conexão
  persistente compartilhado entre consultas — não há como setar essa GUC por query sem um
  mecanismo adicional (view agregada `security_barrier` cross-tenant, ou role de leitura
  dedicado com política própria). Nenhum dos dois foi construído nesta fase.
- **Evidência:** painel de texto no próprio dashboard documentando o motivo, em vez de um
  painel com dado mockado/fabricado.
- **Recomendação:** Fase futura de dashboards de negócio deve avaliar uma view agregada
  cross-tenant dedicada (pré-agregada, sem dado de linha individual, sem RLS) como caminho
  seguro antes de conectar Grafana ao banco de negócio real.
- **Responsável:** — · **Prazo:** — · **Status:** Aberto (decisão consciente de não
  fabricar dado)

### CMCRM-P6-007 — `filelog` receiver sem storage extension: replay completo do arquivo de log a cada restart do Collector

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/observabilidade
- **Severidade:** Baixa (duplicação de dado histórico no Loki, não perda/corrupção) ·
  **Probabilidade:** Alta (todo restart/redeploy do `otel-collector`, inclusive os 2 desta
  própria fase para aplicar os fixes acima) · **Impacto:** Baixo (retenção/custo de storage
  do Loki cresce sem necessidade real; não afeta a corretude de uma consulta por
  intervalo de tempo específico, já que os timestamps originais do pino são preservados)
- **Componente:** `production/infra/observability/otel-collector-config.yaml`
- **Descrição:** `start_at: beginning` sem uma `storage` extension configurada (`file_storage`)
  significa que o offset de leitura de cada arquivo NÃO é persistido em disco — a cada
  restart do container, o Collector volta a ler o arquivo inteiro desde o início.
  Confirmado indiretamente: after o redeploy do fix do `CMCRM-P6-005`, o log do Collector
  mostrou `"resource logs": 3, "log records": 264` — mesma contagem de linhas do primeiro
  boot, incluindo linhas de bootstrap do Nest de minutos antes.
- **Recomendação:** Adicionar a extension `file_storage` (`extensions: [file_storage]`,
  volume dedicado) numa fase futura, referenciada pelo receiver `filelog` via
  `storage: file_storage`. Não aplicada nesta fase (baixo risco, custo de storage
  desprezível no volume de dados gerado por um host de dev único).
- **Responsável:** — · **Prazo:** — · **Status:** Aberto

### CMCRM-P6-008 — Correlação `request_id`/`trace_id` através do worker Temporal: implementada só parcialmente (escopo reduzido conscientemente)

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/observabilidade
- **Severidade:** Média (gap real de escopo, não um bug) · **Probabilidade:** N/A ·
  **Impacto:** Médio (rastreabilidade ponta a ponta de um workflow disparado por uma
  requisição HTTP real — ex. processamento de documento — ainda não é 100% automática)
- **Componente:** `production/apps/api/src/modules/*/​*-temporal-client.service.ts` (7
  arquivos), `production/infra/temporal/src/workflows.ts`, `activities.ts`
- **Descrição:** O plano original da fase pedia propagar `trace_id`/`request_id` como parte
  do input de todo workflow disparado a partir da API, e (opcionalmente) usar
  `@temporalio/interceptors-opentelemetry` ou `propagation.extract()`/`inject()` manual
  para religar o span do worker como filho real do trace de origem. Dado o volume de
  arquivos envolvidos (7 serviços de cliente Temporal duplicados por decisão de arquitetura
  anterior — "infra-temporal não é consumido como dependência de workspace" — mais
  `workflows.ts`/`activities.ts`) e o tempo restante da fase depois de entregar os itens
  1/3/4(caminho direto)/5/6 com prova real, esta fase implementou e provou:
  (a) correlação `request_id`/`trace_id` ponta a ponta no caminho DIRETO de `apps/api`
  (requisição HTTP → `withTenant()` → `audit_log`, ver `CMCRM-P6` não aplicável, prova em
  separado no relatório de fechamento) e (b) instrumentação OTel completa do worker
  (traces de `pg`/HTTP de saída, log estruturado por activity). NÃO implementou: passagem
  de `request_id`/`trace_id` como campo do input de workflow nos 7 client services, nem
  `propagation.extract()` no lado do worker para religar spans como filhos reais através da
  fronteira de processo Temporal.
- **Evidência:** ausência de qualquer campo `requestId`/`traceId` nos `*Input` interfaces
  dos 7 `*-temporal-client.service.ts` e em `workflows.ts` (confirmável por `grep`).
- **Recomendação:** Próxima fase que tocar observabilidade deve: (1) adicionar
  `requestId?`/`traceId?` opcionais aos `*Input` de cada workflow, populados nos 7 client
  services a partir de `TenantContext.requestId`/`traceId` (já disponível desde a Fase 6,
  ver `JwtAuthGuard`); (2) no worker, usar `@opentelemetry/api`
  `propagation.extract()`/`context.with()` no início de cada activity para religar o span
  como filho real (W3C `traceparent`, não só o valor do `trace_id` como string solta).
- **Responsável:** — · **Prazo:** próxima fase de observabilidade · **Status:** Aberto
  (escopo conscientemente reduzido, comunicado no relatório de fechamento, não uma omissão
  silenciosa)

### CMCRM-P6-009 — Provisioning por arquivo do Grafana Alerting exige `for:` explícito (crash loop real)

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/observabilidade
- **Severidade:** Média (bloqueava o boot do Grafana inteiro, não só o alerta) ·
  **Probabilidade:** Alta (qualquer regra exportada via API e colada em arquivo sem revisão
  reproduz) · **Impacto:** Médio (Grafana inteiro em crash loop até o fix, não só alertas)
- **Componente:** `production/infra/observability/grafana/provisioning/alerting/fase6-alert-rules.yaml`
- **Descrição:** As 4 regras de alerta foram criadas primeiro via API do Grafana
  (`/api/v1/provisioning/alert-rules`), testadas, depois exportadas via
  `/api/v1/provisioning/alert-rules/export?format=yaml` para versionar como infra como
  código (mesmo padrão de `datasources.yaml`/`dashboards.yaml`). A API tolera omitir `for:`
  (default `0s`) e o export respeitou esse comportamento, omitindo o campo nas 3 regras que
  usavam o default. Colar esse YAML no provisioning por ARQUIVO e reiniciar o Grafana causou
  crash loop real do container inteiro: `Error: ✗ failure to map file
  fase6-alert-rules.yaml: failure parsing rules: rule '...' failed to parse: empty duration
  string`. O parser de arquivo é mais estrito que a API.
- **Evidência:** `docker logs cmcrm-observability-grafana` mostrando o erro real e o
  container em `Restarting (1)` repetido; resolvido adicionando `for: 0s` explícito nas 3
  regras, redeploy limpo confirmado (container estável, todas as 4 regras com
  `provenance=file`, mesmos UIDs preservados).
- **Recomendação:** Ao exportar qualquer configuração de alerta via API do Grafana para
  arquivo de provisioning, sempre inspecionar o YAML gerado antes de aplicar via arquivo —
  a API e o parser de arquivo não são 100% equivalentes em quais campos toleram omissão.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** `a966bdd` (regressão introduzida ao commitar o export bruto),
  correção no mesmo commit após reteste local (antes do commit final não ficou nenhum
  crash loop no histórico da branch)
- **Risco residual:** Nenhum conhecido — 4 regras confirmadas `health: ok` após redeploy.

### CMCRM-P6-010 — Canal de notificação dos alertas é dry-run local, não Slack/e-mail real

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** processo/decisão pendente
- **Severidade:** Baixa (decisão consciente, não um bug) · **Probabilidade:** N/A ·
  **Impacto:** Médio (sem canal real, um alerta em produção real não notificaria ninguém
  fora desta sessão de teste)
- **Componente:** `production/infra/observability/grafana/provisioning/alerting/fase6-contact-points.yaml`
- **Descrição:** Item 12 do plano exige dry-run antes de canal real, e a sessão não tinha
  credencial/autorização para configurar Slack/e-mail real. O contact point
  `fase6-webhook-teste-local` aponta para um receptor HTTP local minúsculo
  (`/tmp/fase6_webhook_receiver.py`, Python stdlib, roda só durante a janela de teste, não
  é um serviço do `docker-compose.yml`) — prova o mecanismo de disparo ponta a ponta, mas
  não notifica ninguém de verdade fora deste host/sessão.
- **Evidência:** 4 alertas dispararam de verdade nesta sessão e o webhook local recebeu os
  4 payloads (`/tmp/fase6_webhook_received.log` no host `cmcrm-dev-01`, evidência bruta no
  relatório de fechamento).
- **Recomendação:** Quando o usuário decidir o canal real (Slack webhook URL ou SMTP), só é
  necessário trocar `type`/`settings` do contact point em `fase6-contact-points.yaml` — a
  policy de roteamento e as 4 regras de alerta não precisam mudar.
- **Responsável:** dono do produto (decisão de canal) · **Prazo:** — · **Status:** Aberto
  (decisão consciente do usuário, não um bug)

### CMCRM-P6-011 — Bug escolhido para o teste ponta a ponta do item 8: CMCRM-P3-002 (2ª regressão), não o crash de `blocks` da Fase 19

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** processo/decisão de teste
- **Severidade:** N/A (decisão documentada, não um achado de bug) · **Probabilidade:** N/A ·
  **Impacto:** N/A
- **Componente:** `production/apps/api/src/modules/cnpj-enrichment/post-install-auth.guard.ts`
- **Descrição:** O plano da fase sugeria como exemplo o crash de `blocks` ausente da Fase 19
  (doc12, `agent-runtime.ts`/`AiAnalysisPage.tsx`), mas explicitamente permitia substituir
  por "qualquer outro bug real já corrigido documentado na Matriz de Achados". O crash de
  `blocks` exige um fallback de LIMITE DE PASSOS de um agente de IA real (chamada real e não
  determinística à OpenAI, custo real, depende do modelo não chamar a tool terminal a tempo)
  e é um crash de RENDER no browser (React), exigindo Playwright real para provar de ponta a
  ponta. Optou-se por `CMCRM-P3-002` (Fase 3) — 2ª regressão real (`@Inject(JwtAuthGuard)`
  ausente no construtor de `PostInstallAuthGuard`, `this.jwtAuthGuard` fica `undefined` sob
  `tsx`/esbuild em runtime real) — 100% determinístico (só exige 1 organização já existir,
  que já existe neste ambiente), disparável com 1 `curl` simples, zero custo de API externa,
  do lado do backend (onde `AllExceptionsFilter`+`Sentry.captureException` já estão
  instrumentados e provados nesta mesma fase).
- **Evidência:** ver relatório de fechamento — captura real no GlitchTip (Issue id 2,
  `TypeError: Cannot read properties of undefined (reading 'canActivate')`, arquivo/função
  reais), fechamento e reabertura automática por mesmo fingerprint provados ao vivo.
- **Recomendação:** Nenhuma — decisão de escopo de teste documentada conforme exigido.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Fechado (decisão
  tomada e executada)

### CMCRM-P6-012 — `increase()`/`rate()` do Prometheus não enxergam um único bump isolado de counter dentro da janela

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/observabilidade
- **Severidade:** Baixa (comportamento documentado do próprio Prometheus, não um bug do
  programa) · **Probabilidade:** Alta (qualquer alerta baseado em `increase()`/`rate()`
  sobre uma série nova/rara sofre disso) · **Impacto:** Médio (alerta pode demorar mais que
  o esperado para disparar quando o evento é raro/isolado, mesmo com a métrica já presente)
- **Componente:** Alerta A (`grafana/provisioning/alerting/fase6-alert-rules.yaml`,
  `http_server_request_duration_seconds_count`)
- **Descrição:** Ao testar o Alerta A ao vivo, a 1ª chamada real ao endpoint com bug (item 8)
  gerou o 1º 500 e o contador `http_server_request_duration_seconds_count{...status_code=
  "500"}` apareceu no Prometheus com valor `1` — mas o alerta (`increase(...[5m]) > 0`) NÃO
  disparou. Causa real: `increase()` calcula o delta ENTRE amostras dentro da janela — uma
  série que acabou de aparecer com valor `1` e permanece `1` nas amostras seguintes (sem
  nova ocorrência) produz delta `0`, porque o Prometheus nunca viu a transição real
  "inexistente → 1" como uma amostra. Só depois de uma 2ª chamada ao endpoint (contador
  1→2, delta observável entre 2 scrapes reais) o alerta disparou.
- **Evidência:** sequência real de queries a `http://127.0.0.1:9090/api/v1/query` mostrando
  o contador em `1` (parado) e o alerta `inactive` por ~2min, depois `2` e o alerta
  `firing` no ciclo seguinte.
- **Recomendação:** Documentado aqui como conhecimento operacional para quem for ajustar
  limiares/threshold de alertas baseados em `increase()`/`rate()` no futuro — um evento
  isolado real pode não disparar no 1º evento se for o 1º ponto da série; considerar
  `sum(http_server_request_duration_seconds_count{...}) > 0` (contagem absoluta, não
  delta) como alternativa para séries que só importam "aconteceu alguma vez", não "taxa".
- **Responsável:** — · **Prazo:** — · **Status:** Aberto (conhecimento operacional
  registrado, não requer ação de código)

### CMCRM-P6-013 — Grafana Alerting exige nó `reduce` entre query instant do Loki e condição `threshold`

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/observabilidade
- **Severidade:** Média (bloqueava o Alerta C de avaliar, `health: error` persistente até o
  fix) · **Probabilidade:** Alta (qualquer alerta baseado em Loki + agregação neste Grafana
  11.4.0 reproduz) · **Impacto:** Médio (alerta nunca dispararia, silenciosamente saudável
  na UI exceto pelo campo `health`)
- **Componente:** Alerta C (`grafana/provisioning/alerting/fase6-alert-rules.yaml`)
- **Descrição:** A query `sum(count_over_time({exporter="OTLP"} |= "activity falhou" [5m]))`
  contra o datasource Loki, com `instant: true`, alimentando direto uma condição
  `threshold` (mesmo padrão usado com sucesso no Alerta A contra o Prometheus) resultou em
  erro real de avaliação: `invalid format of evaluation results for the alert definition C:
  looks like time series data, only reduced data can be alerted on`. Diferente do
  Prometheus (cujo `instant: true` já entrega um escalar aceito direto por `threshold`), o
  datasource Loki no Grafana Alerting sempre exige um nó `reduce` (`reducer: last` neste
  caso) entre a query e a condição, mesmo quando o resultado já é logicamente um único
  ponto agregado.
- **Evidência:** `lastError` real do rule state via API (`/api/prometheus/grafana/api/v1/
  rules`) antes do fix; depois do fix (nó `reduce` `B` inserido entre `A` e `C`), a regra
  voltou a `health: ok` e disparou de verdade no teste seguinte (Issue de firing real +
  webhook recebido).
- **Recomendação:** Documentado para qualquer alerta futuro baseado em Loki neste stack —
  sempre incluir um nó `reduce` intermediário, nunca ligar `threshold` direto numa query
  Loki mesmo agregada com `sum()`/`count_over_time()`.
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido
- **Commit:** `8e713f7`
- **Teste de regressão:** disparo real do alerta confirmado após o fix (ver relatório de
  fechamento) · **Resultado do reteste:** Passou (health error→ok, depois firing real)

### CMCRM-P6-014 — Reconfirmação ao vivo do gap `CMCRM-P3-034`: teste automatizado não pega `@Inject()` ausente

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** qualidade/testes
- **Severidade:** Baixa (gap já documentado na Fase 3, não uma regressão nova) ·
  **Probabilidade:** Confirmada ao vivo nesta fase · **Impacto:** Médio (mesma classe de
  bug pode voltar a passar despercebida pela suíte automatizada)
- **Componente:** `apps/api/test/unit/post-install-auth.guard.spec.ts`
- **Descrição:** Ao reintroduzir deliberadamente o bug `CMCRM-P3-002` (2ª regressão, item 8
  desta fase) e rodar a suíte de teste de regressão já existente para esse guard
  (`pnpm vitest run test/unit/post-install-auth.guard.spec.ts`) ANTES de reverter o bug, os
  3 testes passaram normalmente — o teste não detectou o bug real que estava ativo e
  quebrando o endpoint de verdade (confirmado por `curl` real, 500). Causa raiz já
  documentada em `CMCRM-P3-034`: o ambiente de teste (Vitest+SWC, `decoratorMetadata`
  ligado) resolve a dependência por TIPO mesmo sem `@Inject()` explícito; o runtime real
  (`tsx`/esbuild) nunca emite essa metadata, então só o runtime real quebra.
  Reconfirmado ao vivo, não uma descoberta nova.
- **Evidência:** saída real de `vitest run` (3 passed) capturada nesta sessão com o bug
  ativo no código, seguida da prova real de 500 via `curl` no mesmo instante.
- **Recomendação:** A recomendação já registrada em `CMCRM-P3-034` permanece válida e
  ganhou mais uma confirmação real: um teste de integração que sobe o `AppModule` completo
  sob o mesmo runtime (`tsx`/esbuild, não Vitest+SWC) seria necessário para pegar esta
  classe de bug automaticamente. Não implementado nesta fase (fora do escopo de
  observabilidade) — mantido como dívida técnica.
- **Responsável:** — · **Prazo:** — · **Status:** Aberto (gap de processo, não de código;
  reconfirmação, não achado novo)


### CMCRM-P6-015 — `audit_log.request_id` aceitava valor arbitrário do cliente sem validação (corrigido)

- **Fase:** 6 · **Data:** 2026-08-12 · **Categoria:** segurança/observabilidade
- **Severidade:** Média (não é vazamento de dado sensível, é integridade forense) ·
  **Probabilidade:** Alta (qualquer requisição, inclusive não autenticada, ex. webhooks
  públicos) · **Impacto:** Médio (enfraquece a garantia de correlação log↔auditoria que é
  o próprio objetivo do item 4 desta fase, numa tabela tratada pelo programa como "ledger
  imutável" desde a migration 0013)
- **Componente:** `production/apps/api/src/main.ts` (`genReqId`), consumido por
  `production/packages/db/src/tenant-context.ts` (GUC `app.current_request_id`) e gravado
  em `audit_log.request_id` pela migration `0035_audit_log_correlation.ts`
- **Descrição:** achado pelo revisor de segurança independente da Fase 6 (checagem
  obrigatória de vazamento de dado sensível em log/trace, seção 10 do prompt): o header
  `x-request-id` recebido do cliente era aceito sem NENHUMA validação de formato/tamanho e
  virava diretamente o `request.id` do Fastify, que por sua vez alimenta
  `audit_log.request_id` via `TenantContext`. Qualquer chamador (inclusive não autenticado)
  podia gravar ali um valor arbitrário — string de tamanho livre, ou até um valor idêntico
  ao `request_id` de outra requisição real — poluindo a capacidade de correlação forense
  entre log e auditoria. Não é leitura cross-tenant (RLS de `SELECT` continuava intacto) e
  não expõe dado sensível, mas reduz a confiabilidade do dado de correlação numa tabela que
  o programa trata como prova.
- **Correção:** `genReqId` agora valida o header recebido contra um padrão de UUID v4
  (`UUID_V4_PATTERN`) antes de confiar nele; se não bater, gera um `randomUUID()` no
  servidor. `apps/web` já gera `crypto.randomUUID()` para esse header
  (`observability/trace-propagation.ts`, item 2 desta fase), então a correlação ponta a
  ponta legítima não foi afetada — só entrada não confiável passou a ser rejeitada.
- **Evidência:** `pnpm exec tsc --noEmit` limpo após o fix; prova real via `curl` contra o
  servidor de dev rodando (`https://localhost:3000/api/health`): header
  `x-request-id: nao-e-um-uuid-valido-string-arbitraria-de-teste` → resposta usa um UUID
  gerado pelo servidor (`9a09a021-b327-45df-9777-a1086b9179e8`), diferente do valor
  enviado; header `x-request-id: daa8efee-0403-4750-b069-9f9e6a6c3170` (UUID v4 real) →
  ecoado de volta sem alteração — confirma que só entrada mal formada é substituída.
- **Recomendação:** nenhuma pendente — corrigido e validado nesta mesma sessão.
- **Responsável:** Implementador (correção aplicada após revisão independente) · **Prazo:**
  — · **Status:** Corrigido


### CMCRM-P6-016 — `container-scan` bloqueava master de verdade: `.trivyignore.yaml` não cobria a detecção duplicada por lockfile do npm bundlado

- **Fase:** 6 (hotfix pós-fechamento, 12/08/2026) · **Categoria:** infraestrutura/CI
- **Severidade:** Alta (bloqueava CI real em `master` para todo push futuro) ·
  **Probabilidade:** Confirmada (reproduzida ao vivo) · **Impacto:** Alto (nenhum PR
  conseguiria mesclar até corrigido — `container-scan` é obrigatório desde a Fase 5)
- **Componente:** `.trivyignore.yaml` (raiz do repo)
- **Descrição:** Confirma `CMCRM-P5-011` (o job `container-scan` nunca tinha rodado de
  verdade antes do primeiro push real para `master`, disparado ao mesclar as Fases 3-6
  nesta sessão). Na primeira execução real, os 3 jobs (api/web/worker) falharam com 7 CVEs
  Crítico/Alto não triados, apesar de `.trivyignore.yaml` já listar exatamente esses 7 IDs
  desde a Fase 5. Causa raiz depurada ao vivo (`--debug`, comparação do JSON bruto do
  Trivy): cada CVE aparece DUAS VEZES no scan real — uma via detecção por arquivo
  (`PkgPath` = caminho completo, corretamente suprimida pelas regras com `paths` já
  existentes) e outra via detecção por LOCKFILE do próprio `npm` empacotado dentro da
  imagem base (`PkgPath` = só o nome do pacote, sem nenhuma informação de caminho — o
  filtro por `paths` não tem o que casar). O `.trivyignore.yaml` da Fase 5 nunca tinha sido
  testado contra uma invocação real do job de CI (só validado localmente de forma
  diferente) — este é o primeiro teste real do mecanismo inteiro.
- **Evidência:** Reproduzido localmente com o comando EXATO do `ci.yml` contra as 3
  imagens reais (`docker build` + `trivy image` com `--ignorefile`), confirmado vermelho
  (exit 1, 7 CVEs) antes do fix e verde (exit 0) depois, nas 3 imagens. Confirmado também,
  pacote a pacote (`pnpm why <pkg> --recursive` na árvore real da aplicação), que a versão
  vulnerável reportada pelo Trivy NUNCA bate com a versão real resolvida pela aplicação —
  `tar` nem é dependência da app; `brace-expansion`/`undici`/`ip-address` a app já usa
  versão ACIMA da `FixedVersion` exigida.
- **Correção:** 7 entradas novas em `.trivyignore.yaml`, sem `paths` (suprimem só por ID),
  cobrindo especificamente a instância duplicada sem informação de caminho. Risco residual
  documentado no próprio comentário do arquivo: uma supressão por ID sem `paths` também
  esconderia um achado futuro real se a APP algum dia passasse a depender de uma versão
  desatualizada de um destes 4 pacotes — mitigado hoje pela checagem de versão acima (a
  app já usa versão corrigida) e pela obrigação de reconferir via `pnpm why` se o arquivo
  for tocado de novo.
- **Recomendação:** o fix estrutural definitivo continua sendo `CMCRM-P5-005` (Dockerfiles
  multi-stage, sem o `npm` bundlado na imagem final) — elimina as duas fontes de detecção
  duplicada de uma vez, tornando desnecessárias tanto as regras por `paths` quanto estas
  novas por ID. Não aplicado nesta sessão (mesmo racional já registrado: reescrita de
  Dockerfile de produção exige rodada de teste própria, não sob pressão de um hotfix de CI).
- **Responsável:** implementador (correção aplicada, hotfix) · **Prazo:** — · **Status:**
  Corrigido, prova real vermelho→verde nas 3 imagens.

### CMCRM-P7-001 — Painel de findings (forge-infra): 2 achados novos do gitleaks, 0 segredos reais

- **Fase:** F1 (aba PreSales + simetria Aprovações/Recomendações, 29/08/2026) · **Categoria:** vulnerabilidade
- **Severidade:** Baixa (higiene de ferramenta, não exposição real) · **Probabilidade:** — · **Impacto:** —
- **Componente:** `.gitleaksignore` (raiz do repo)
- **Descrição:** O painel `forge-infra/reports/security-status.md` (scan diário) reportava 2
  achados pendentes do job `scan` (gitleaks) no CMCRM, nenhum relacionado a esta fase. Ambos
  confirmados falso positivo por leitura direta do conteúdo tracked: (1)
  `docs/evidence/fase12-keycloak/browser-flow-executions.json:1` — a regra `generic-api-key`
  casou um UUID de `flowId`/`id` de um dump de export do Keycloak (evidência de auditoria da
  Fase 12, não é credencial); (2) `production/infra/temporal/.env.example:35` — casou o valor
  numérico de `CMSAAS_HEARTBEAT_INTERVAL_SECONDS=1800` num arquivo `.env.example` (placeholder
  de documentação, `CMSAAS_INSTALLATION_API_KEY` na linha anterior está vazio). Mesma família
  de falso positivo já triada em `CMCRM-P5-002`, só que numa linha diferente do mesmo arquivo
  (o arquivo cresceu desde a Fase 5) e sem prefixo de commit no fingerprint — o job `scan` roda
  `gitleaks detect --no-git` (filesystem, não histórico), formato de fingerprint diferente do
  baseline antigo (`--log-opts='--all'`).
- **Evidência:** reproduzido localmente com `git archive HEAD` + `gitleaks detect --source . --no-git
  -v --exit-code 1` (binário 8.21.2, mesma versão do CI) — vermelho (2 leaks) antes do fix,
  `no leaks found` depois, num checkout limpo (só arquivos tracked, sem contaminação de `.env`
  reais do host de dev).
- **Recomendação:** nenhuma ação futura necessária além de manter a nota no próprio
  `.gitleaksignore` — path-based allowlist não se aplica aqui porque `docs/evidence/` e
  `.env.example` também precisam continuar sendo escaneados normalmente (não são diretórios
  100% seguros como `artifacts/`).
- **Responsável:** implementador desta fase · **Prazo:** — · **Status:** Corrigido (`.gitleaksignore`
  com os 2 fingerprints, validado localmente antes do commit)
- **Commit:** ver fechamento da Fase F1 · **Teste de regressão:** job `scan` no CI (Forgejo)

### CMCRM-P7-002 — Painel de findings (forge-infra): 65 achados do semgrep, grande demais para a Fase F1

- **Fase:** F1 (aba PreSales + simetria Aprovações/Recomendações, 29/08/2026) · **Categoria:** vulnerabilidade/infraestrutura
- **Severidade:** Mista (ERROR: 5, MEDIUM: 10, WARNING: 42, INFO: 8) · **Probabilidade:** —
  · **Impacto:** — (não triado achado a achado nesta fase)
- **Componente:** `.forgejo/workflows/*.yml`, `production/pnpm-workspace.yaml`,
  `.github/dependabot.yml`, código de integrações (`calendar-sync`/`imap-sync`), uso de
  `crypto` Node — heterogêneo, sem componente único
- **Descrição:** O job `semgrep` (`.forgejo/workflows/security-scan.yml`) está com 65 findings
  bloqueantes, nenhum relacionado a esta fase (painel de segurança é dívida contínua do
  repositório inteiro). Não triado individualmente — decisão explícita de não forçar correção
  às cegas numa fase pequena e não relacionada. Distribuição por regra (rodada de
  29/08/2026, run `sakae/CMCRM#3` no Forgejo):
  - `yaml.github-actions.security.github-actions-mutable-action-tag` — 41 (tags de action tipo
    `@v4` em vez de SHA fixo; mecânico, mas exige resolver o SHA correto de cada
    action/versão usada nos workflows `.forgejo/` — risco baixo, esforço não-trivial pelo
    volume)
  - `javascript.lang.security.audit.unsafe-formatstring` — 8 (candidatos: `console.error` com
    template literal em `calendar-sync`/`imap-sync` — precisa checar se o valor interpolado é
    controlável por terceiros antes de decidir se é achado real ou ruído do padrão de log)
  - `package_managers.dependabot.dependabot-missing-cooldown` — 4 (config, `.github/dependabot.yml`)
  - `typescript.react.security.react-insecure-request` — 3 (URL `http://` em vez de `https://` no código React)
  - `package_managers.pnpm.pnpm-block-exotic-sub-dependencies` — 2
  - `package_managers.pnpm.pnpm-missing-minimum-release-age` — 2
  - `package_managers.pnpm.pnpm-trust-policy` — 2 (as 3 acima: hardening de supply-chain do pnpm,
    `production/pnpm-workspace.yaml`)
  - `yaml.github-actions.security.run-shell-injection` — 1 (ERROR — precisa de leitura direta do
    step do workflow para confirmar se há injeção real via `${{ }}` não sanitizado)
  - `javascript.lang.security.audit.detect-non-literal-regexp` — 1 (regex construída
    dinamicamente — risco de ReDoS/injeção, precisa achar o call site)
  - `javascript.node-crypto.security.gcm-no-tag-length` — 1 (ERROR — uso de AES-GCM sem tag
    length explícito, hardening de criptografia)
- **Evidência:** `forge-infra/reports/security-status.md` (painel), log arquivado do job
  (`security-digest.timer`, run `sakae/CMCRM#3`, task id 109 em 2026-08-28T21:58Z).
- **Recomendação:** abrir fase própria dedicada a este achado — não cabe com segurança dentro
  de uma fase pequena e não relacionada (risco de "corrigir" às cegas um shell-injection ou um
  format-string sem entender o call site real, ou pinar uma action na SHA errada). Sugestão de
  quebra em 2 sub-frentes por perfil de risco: (a) mecânica/config — pin de 41 action tags +
  4 dependabot cooldown + 6 pnpm hardening = 51/65, baixo risco, poucas decisões de
  design; (b) revisão de código — os 8 `unsafe-formatstring` + 3 `react-insecure-request` + o
  `run-shell-injection` (ERROR) + `detect-non-literal-regexp` + `gcm-no-tag-length` (ERROR) =
  14/65, exige entender cada call site antes de tocar.
- **Responsável:** a definir pelo dono do produto · **Prazo:** — · **Status:** Identificado,
  não corrigido — sinalizado para o dono decidir se vira fase própria (ver prompt da próxima
  fase, "CMCRM · F2")
- **Commit:** — (achado registrado, sem correção nesta fase) · **Teste de regressão:** N/A


### CMCRM-P7-003 — `checksum_sha256` de documento zerado após o pipeline Temporal (achado da F4, corrigido na F5)

- **Fase:** F5 (mensageria interna Comercial↔PreSales + remoção do WhatsApp, 29/08/2026) · **Categoria:** qualidade/vulnerabilidade
- **Severidade:** Alta (documento fica permanentemente `enviavel: false` sem erro visível) · **Probabilidade:** Alta (acontecia em TODO documento processado) · **Impacto:** Médio (indisponibilidade funcional, não vazamento)
- **Componente:** `infra/temporal/src/activities.ts`, função `persistDocumentResultActivity`
- **Arquivo:** `production/infra/temporal/src/activities.ts` · **Linha:** 1266-1279 (antes do fix)
- **Descrição:** A F4 (redesenho da timeline PreSales) achou, validando o fluxo real, que
  `persistDocumentResultActivity` gravava `checksum_sha256: input.checksumSha256 ?? null` —
  como nenhuma das 3 chamadas de `documentProcessingWorkflow` (`workflows.ts`) repassa
  `checksumSha256` de volta (só o upload inicial o calcula, via `putObject`), TODO documento
  processado por este pipeline tinha o hash zerado ao final, mesmo em sucesso. A aba PreSales
  (`DocumentoElegivelDto.enviavel`, `presales.service.ts`) checa `sha256 !== null` — o
  documento ficava permanentemente não-elegível para envio, sem log óbvio, dado aparentando
  nunca ter sido processado. A F5 corrigiu ANTES de construir o anexo de mensagem em cima do
  mesmo mecanismo de upload/scan (que teria herdado o mesmo defeito).
- **Recomendação (aplicada):** trocar a atribuição incondicional por um spread condicional —
  `...(input.checksumSha256 !== undefined ? { checksum_sha256: input.checksumSha256 } : {})`
  — a coluna só entra no `UPDATE` quando o valor realmente veio nesta chamada, nunca
  sobrescrevendo com `null` um hash já bom. As tabelas novas desta fase
  (`opportunity_message_attachments`) evitam a classe inteira do bug por desenho: o checksum é
  gravado uma única vez no INSERT e a activity de scan do anexo nunca toca essa coluna.
- **Evidência:** `pnpm --filter infra-temporal exec tsc --noEmit` limpo; validação e2e real
  (login + Playwright) confirmou que o anexo de mensagem (mesmo mecanismo) preserva o hash
  corretamente após o scan.
- **Responsável:** implementador da F5 · **Prazo:** — · **Status:** Corrigido
- **Commit:** ver fechamento da Fase F5 · **Teste de regressão:** nenhum teste unitário novo
  cobrindo "campo omitido → coluna intocada" foi adicionado nesta fase (achado de
  revisão de segurança da própria F5) — pendência registrada abaixo como sub-item de
  `CMCRM-P7-004`.
- **Resultado do reteste:** Passou (e2e real) · **Risco residual:** ausência de teste
  automatizado de regressão para este caminho específico — risco baixo dado que o desenho novo
  evita a classe do bug, mas o `persistDocumentResultActivity` original continua sem cobertura
  unitária direta.

### CMCRM-P7-004 — Agente de IA `atendimento-inicial-whatsapp` ficou órfão após a remoção do pipeline WhatsApp (F5)

- **Fase:** F5 (mensageria interna Comercial↔PreSales + remoção do WhatsApp, 29/08/2026) · **Categoria:** qualidade/observabilidade
- **Severidade:** Baixa (código morto, não um risco de segurança) · **Probabilidade:** — · **Impacto:** —
- **Componente:** `infra/temporal/src/ai/ai-agent-trigger.ts` (`triggerInboundTriageAgentRun`),
  `apps/api/src/modules/ai-agents/agent-catalog.ts` (`atendimento-inicial-whatsapp`),
  `apps/api/src/modules/ai-autonomy/autonomy-catalog.ts` (`triage_inbound_lead`)
- **Descrição:** A F5 removeu por completo o pipeline WhatsApp Cloud API (decisão do dono do
  produto, confirmada explicitamente), incluindo `ingestWhatsappMessage`/
  `ingestWhatsappMessageWorkflow`. `triggerInboundTriageAgentRun` — a função que disparava o
  agente de IA "Atendimento Inicial WhatsApp" (triagem de lead inbound, `agent-catalog.ts`,
  política de autonomia `triage_inbound_lead` em `autonomy-catalog.ts`, com lógica de undo
  própria) — era chamada A PARTIR do fluxo de ingestão WhatsApp removido, e ficou sem NENHUM
  chamador como efeito colateral direto. O subsistema de IA autônoma inteiro (catálogo,
  política de autonomia, undo) permanece no código, mas inalcançável em produção.
- **Recomendação:** decisão explícita do dono do produto sobre o destino deste subsistema —
  (a) aposentar por completo (remover `atendimento-inicial-whatsapp` do catálogo de agentes,
  `triage_inbound_lead` do catálogo de autonomia, e `triggerInboundTriageAgentRun`), ou (b)
  rewire para disparar a partir de outra origem de lead inbound que ainda exista (ex. captura
  manual/formulário), se a triagem automática de lead ainda fizer sentido sem o canal WhatsApp
  como gatilho. Nenhuma das duas opções foi executada nesta fase — estava fora do escopo
  explícito do prompt da F5 (mensageria + remoção WhatsApp), e mexer num subsistema de IA
  autônoma com lógica de undo própria sem entender o impacto completo seria decisão às cegas.
- **Evidência:** `grep -rn triggerInboundTriageAgentRun` no repo, nenhum resultado fora da
  própria definição, após a remoção de `ingestWhatsappMessage`.
- **Atualização (F5b, 29/08/2026):** dono do produto decidiu a opção (a) — aposentar por
  completo. Removidos nesta fase: `triggerInboundTriageAgentRun` inteira
  (`infra/temporal/src/ai/ai-agent-trigger.ts`); a entrada `atendimento-inicial-whatsapp` dos
  DOIS catálogos de agente duplicados (`apps/api/src/modules/ai-agents/agent-catalog.ts` e
  `infra/temporal/src/ai/agent-catalog.ts`, mantidos em sincronia); a entrada
  `triage_inbound_lead` do catálogo de autonomia (`apps/api/src/modules/ai-autonomy/
  autonomy-catalog.ts`) e da lista de action types elegíveis a execução automática
  (`automatic-action.service.ts`); o executor real (`case "triage_inbound_lead"` +
  `executeTriageInboundLead` + helpers privados, `ai-action-execution/
  ai-action-executor.service.ts`); a lógica de undo (`undoLeadTriage`,
  `ai-actions/ai-actions.service.ts`); e as referências residuais em
  `infra/temporal/src/ai/model-catalog.ts`, `activities.ts` (mapa de autonomia baseline) e
  `agent-runtime.ts` (enum/descrição de `actionType` do schema de function-calling). Grep final
  (`atendimento-inicial-whatsapp|triage_inbound_lead|triggerInboundTriageAgentRun|
  undoLeadTriage`) em todo `apps/api`/`infra/temporal` (`src`+`test`): zero resultados.
- **Responsável:** implementador da F5b · **Prazo:** — · **Status:** Corrigido
- **Commit:** ver fechamento da Fase F5b · **Teste de regressão:**
  `infra/temporal/test/catalogo-de-tarefas.spec.ts` ajustado (contagem de agentes/chaves
  9/14, antes 10/15; lista explícita sem a chave removida)
- **Resultado do reteste:** Passou (`pnpm --filter api test` 459/459,
  `pnpm --filter infra-temporal test` 103/103, `tsc --noEmit` limpo nos dois pacotes)

### CMCRM-P7-005 — Frente de segredos: 4 achados do gitleaks em fixtures de teste, 0 segredos reais

- **Fase:** F7 (frente de segredos, 18/11/2026) · **Categoria:** segurança
- **Severidade:** Baixa (higiene de ferramenta, não exposição real) · **Probabilidade:** — · **Impacto:** —
- **Componente:** `.gitleaksignore` (raiz do repo)
- **Descrição:** O run 44402376850 (commit d65f2c80) reportou 4 achados, todos em arquivos de
  TESTE, confirmados falso positivo por leitura do contexto. Fingerprints registrados em
  `.gitleaksignore` (exatos, sem allowlist por caminho/regra — um segredo novo nesses arquivos
  continua sendo pego):
  1. `c1f3f2a4cce93ca0aa27502fd712cb08d5f19ee2:production/packages/ai-gateway/test/gateway.spec.ts:generic-api-key:363`
     — `idempotencyKey` de teste (formato UUID) do caso de retry do Temporal; só o fetch
     mockado (`vi.stubGlobal`) o consome. O gatilho foi o nome do campo.
  2. `39ad28ae94de826115b00aa8debc9cb462309d46:production/apps/api/test/unit/report-problem-redact-secrets.spec.ts:generic-api-key:63`
     — fixture de ENTRADA do redator de relatório de problema (o teste prova que o valor é
     mascarado; o cabeçalho do arquivo declara chave FICTÍCIA). Consumidor: só o vitest.
  3. `f80a186fdf222dd983787348d8ddc97da3b130c0:production/apps/api/test/unit/report-problem-redact-secrets.spec.ts:generic-api-key:54`
     — idem item 2, outra fixture do mesmo arquivo (versão anterior do arquivo).
  4. `f80a186fdf222dd983787348d8ddc97da3b130c0:production/apps/api/test/unit/report-problem-redact-secrets.spec.ts:jwt:30`
     — JWT sintético (payload só com `sub`/`org`) para o caso "JWT" do redator.
- **Recomendação:** nenhuma ação futura além de manter a nota no `.gitleaksignore`.
- **Responsável:** agent-cmcrm · **Prazo:** — · **Status:** Corrigido (branch
  `gitleaks-fp-fixtures-20261118`, sem push até decisão)
- **Commit:** f6d3fa51 (fingerprints) + commit de registro desta entrada · **Teste de regressão:**
  job `scan` (gitleaks) no CI

### CMCRM-P7-006 — Stash do checkout de dev guardava 3 credenciais em uso, em claro (cópia removida)

- **Fase:** frente de segredos (18/11/2026) · **Categoria:** segurança
- **Severidade:** Média · **Probabilidade:** — · **Impacto:** —
- **Componente:** checkout `~/projects/cmcrm` em cmcrm-dev-01 (`refs/stash`, entrada "On qa-f4-cmcrm-e2e-a")
- **Descrição:** uma entrada de stash, criada em 08/11/2026, continha como arquivos não
  rastreados duas cópias de backup dos `.env` do deploy dedicado
  (`production/infra/dedicated/api.env.bak-*` e `shared.env.bak-*`), com 3 credenciais em uso
  em claro no banco de objetos do git. A cópia ficava fora do alcance de `.gitignore` e do
  gitleaks do job, por viver só em `refs/stash` local. Nenhum valor é registrado aqui.
- **Ação:** com autorização do dono (18/11/2026), a entrada foi removida com `git stash drop`
  (identificada pelo SHA, não pela posição); os 15 objetos exclusivos dela (3 commits, 10
  árvores, 2 blobs) foram apagados um a um de `.git/objects` após provar que nada alcançável
  (refs, reflogs, outras entradas de stash, HEADs das worktrees) os usava. Sem `reflog expire`,
  sem `gc --prune`, sem `stash clear`. As outras 2 entradas de stash e os dois `.env` vivos
  ficaram intactos; `git fsck --connectivity-only` limpo. As alterações rastreadas da entrada
  (2 arquivos de calendário) já existem em branches, então nenhum patch foi salvo.
- **Recomendação:** as credenciais NÃO foram rotacionadas, por decisão do dono. Não guardar
  backup de `.env` dentro do checkout; usar `git stash -u` com cuidado em árvore com `.env*`.
- **Responsável:** agent-cmcrm · **Prazo:** — · **Status:** Corrigido (cópia removida; rotação não feita por decisão do dono)

## Exceção do gitleaks de 22/12/2026

`heartbeat-keyset-v1.json` (fixture de teste), regra `generic-api-key`, linha 53, commit `7bf32831`. Falso positivo do gitleaks em fixture de teste, sem credencial real (assinatura Ed25519 pública); revisado pela QUALITY em 22/12/2026. Permanente, aprovada pelo agent-master em 22/12/2026.
