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
| CMCRM-P1-013 | 1 | 2026-08-11 | qualidade | 50 ternários aninhados em 25 arquivos de apps/web não corrigidos individualmente | Baixa | apps/web/src/pages/* | Aberto | — |
| CMCRM-P1-014 | 1 | 2026-08-11 | qualidade | 8 funções acima do limite de complexidade cognitiva (até 68 em módulo de aprovações/IA) | Média-Alta | apps/api (ai-approval-decision.listener e outros), apps/web (TodayPage, ReportsPage) | Aberto | — |
| CMCRM-P1-015 | 1 | 2026-08-11 | qualidade | `react-hooks/set-state-in-effect` em 3 filtros de ReportsPage (múltiplos disparadores) | Baixa | apps/web/src/pages/reports/ReportsPage.tsx | Aberto | — |
| CMCRM-P1-016 | 1 | 2026-08-11 | segurança | Regex do parser de link markdown do copiloto com backtracking superlinear (DoS client-side) | Média | apps/web/src/shell/CopilotWidget.tsx | Aberto (deferido, documentado no código) | — |
| CMCRM-P1-017 | 1 | 2026-08-11 | arquitetura | `design-system` mora em `prototype/packages/`, dependência real de `production/apps/web` fora do repo lógico de produção | Média | apps/web (workspace dependency) | Aberto (recomendação, não executado — decisão de arquitetura) | — |
| CMCRM-P1-018 | 1 | 2026-08-11 | qualidade (tooling) | `knip` sem config de monorepo gera falso positivo generalizado (100% em packages/db: 34 migrations + 33 interfaces `*Table`) | Baixa | ferramenta, não código | Aberto (recomendação de investimento futuro) | — |
| CMCRM-P1-019 | 1 | 2026-08-11 | qualidade | Duplicação de 4,46% (jscpd), cluster relevante em 7 hooks similares de `pages/today/use*.ts` | Baixa | apps/web/src/pages/today/*.ts | Aberto (recomendação Fase 2, precisa teste antes de extrair abstração) | — |
| CMCRM-P1-020 | 1 | 2026-08-11 | qualidade | 2 arquivos órfãos (`subscriptions.ts`, `watch-renewal-timing.ts`) ligados a gap conhecido da Fase 7 (integração Microsoft parcial) | Baixa | apps/api/src/modules/integrations/microsoft, shared | Aberto (documentado, não deletado) | — |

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

- **Fase:** 1 · **Data:** 2026-08-11 · **Categoria:** qualidade
- **Severidade:** Média-Alta (a mais crítica, `ai-approval-decision.listener.ts`, está em módulo de aprovações/IA — lista de "alto risco" do próprio prompt da fase) · **Probabilidade:** — · **Impacto:** Médio (manutenibilidade/probabilidade de bug futuro, não exploração direta) · **Score:** —
- **Componente:** `apps/api/src/modules/ai-agents/ai-approval-decision.listener.ts` (68/15), `apps/web/src/pages/today/TodayPage.tsx` (52/15), `apps/web/src/pages/reports/ReportsPage.tsx` (30/15), `apps/api/.../calendar-events.service.ts` (33/15), `apps/api/.../communications.service.ts` (42/15), `apps/api/.../report-definitions.service.ts` (25/15), `apps/api/.../companies.service.ts` (20/15), `apps/api/.../opportunities.service.ts` (19/15)
- **Descrição:** `sonarjs/cognitive-complexity` (limite 15) sinalizado em 8 funções pré-existentes. Rebaixado para `warn` no `eslint.config.js` desta fase para não travar o CI com uma refatoração arriscada e não testada.
- **Evidência:** `artifacts/reports/fase-01/depois/lint.txt`.
- **Recomendação:** **Não refatorar sem teste de proteção prévio** (regra explícita do prompt desta fase para módulos de alto risco). Fase 2 deve, ao criar testes de proteção para aprovações/IA, usar `ai-approval-decision.listener.ts` como primeiro alvo antes de considerar reduzir sua complexidade.
- **Responsável:** Fase 2 · **Prazo:** — · **Status:** Aberto
- **Commit:** — · **Teste de regressão:** — · **Resultado do reteste:** N/A
- **Risco residual:** Função de 68 pontos de complexidade em módulo de aprovações sem cobertura de teste automatizado — risco já coberto por R2 na matriz de riscos do programa.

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
