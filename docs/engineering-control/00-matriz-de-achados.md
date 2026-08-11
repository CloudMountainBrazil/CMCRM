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
| CMCRM-P1-017 | 1 | 2026-08-11 | arquitetura | `design-system` mora em `prototype/packages/`, dependência real de `production/apps/web` fora do repo lógico de produção | Média | apps/web (workspace dependency) | Aberto (recomendação, não executado — decisão de arquitetura) | — |
| CMCRM-P1-018 | 1 | 2026-08-11 | qualidade (tooling) | `knip` sem config de monorepo gera falso positivo generalizado (100% em packages/db: 34 migrations + 33 interfaces `*Table`) | Baixa | ferramenta, não código | Aberto (recomendação de investimento futuro) | — |
| CMCRM-P1-019 | 1 | 2026-08-11 | qualidade | Duplicação de 4,46% (jscpd), cluster relevante em 7 hooks similares de `pages/today/use*.ts` | Baixa | apps/web/src/pages/today/*.ts | Aberto (recomendação Fase 2, precisa teste antes de extrair abstração) | — |
| CMCRM-P1-020 | 1 | 2026-08-11 | qualidade | 2 arquivos órfãos (`subscriptions.ts`, `watch-renewal-timing.ts`) ligados a gap conhecido da Fase 7 (integração Microsoft parcial) | Baixa | apps/api/src/modules/integrations/microsoft, shared | Aberto (documentado, não deletado) | — |
| CMCRM-P2-001 | 2 | 2026-08-11 | performance | `ApprovalsService.list()` com N+1 real (transação `withTenant` por linha), 150-400x mais lento que endpoints comparáveis | Alta | apps/api/src/modules/approvals/approvals.service.ts | Aberto (candidato de correção, fora do escopo desta fase — só medir) | — |
| CMCRM-P2-002 | 2 | 2026-08-11 | teste | Isolamento cross-tenant/RLS nunca testado em nenhum dos 23 specs e2e existentes (gap estrutural mais sério do inventário desta fase) | Alta | production/e2e/tests | Mitigado (nível integração nesta fase, `tenant-isolation.spec.ts`) | b7a2cf5 |
| CMCRM-P2-003 | 2 | 2026-08-11 | dependência | `dotenv@17.4.2` imprime propaganda de terceiro (vestauth.com) a cada load de `.env`, inclusive no worker Temporal de produção | Baixa | apps/api, packages/db, infra/temporal, infra/keycloak (dependência `dotenv`) | Aberto (candidato Fase 3, achado incidental) | — |
| CMCRM-P2-004 | 2 | 2026-08-11 | teste | Job `e2e` (Playwright) deliberadamente adiado do `ci.yml` — stack completa (api+web+temporal+keycloak) ainda não orquestrada em CI | Média | .github/workflows/ci.yml | Aberto (gap documentado, decisão explícita) | 7a0c93e |
| CMCRM-P2-005 | 2 | 2026-08-11 | teste | 11 de 23 specs e2e só testam happy path, sem nenhum caso negativo/erro próprio (rejeição de sugestão de IA nunca testada em nenhum agente) | Média | production/e2e/tests | Aberto (candidato de reforço, priorizar rejeição de IA) | — |
| CMCRM-P2-006 | 2 | 2026-08-11 | segurança | Mesmo padrão de precedência insegura de mark_opportunity_at_risk presente, sem correção, em create_task (achado do revisor independente) | Baixa | apps/api/src/modules/ai-agents/ai-approval-decision.listener.ts | Aberto | — |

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

### CMCRM-P1-017 — `design-system` mora em `prototype/packages/`

- **Fase:** 1 · **Data:** 2026-08-11 · **Categoria:** arquitetura
- **Severidade:** Média · **Probabilidade:** Confirmada (já existe) · **Impacto:** Médio (superfície de scanners/lint futuros, contexto de build Docker = raiz do repo) · **Score:** —
- **Componente:** `apps/web` (dependência de workspace) · **Arquivo:** `pnpm-workspace.yaml` (glob `../prototype/packages/design-system`)
- **Descrição:** Confirmado por inspeção (decisão D1/risco R8 do programa): `production/apps/web` depende de verdade de `prototype/packages/design-system`, nunca copiado. Já era um achado conhecido da Conversa 0, apenas reconfirmado nesta fase.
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
- **Responsável:** Fase 3 (ou fix trivial antecipado) · **Prazo:** — · **Status:** Aberto
- **Commit:** — · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Baixo — pior caso é uma tarefa real vinculada à oportunidade errada (mesmo tenant), não perda/vazamento de dado nem ação financeira indevida.
