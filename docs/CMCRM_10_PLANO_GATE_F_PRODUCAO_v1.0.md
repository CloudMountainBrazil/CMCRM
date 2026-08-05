# CMCRM — Plano de Implementação do Gate F (Produção) v1.0

**Status:** autorizado diretamente pelo proprietário do produto em 05/08/2026 — ver §0 (nota de autorização)
**Objetivo:** construir o backend e o frontend de PRODUÇÃO do CMCRM, em 15 fases executáveis uma por vez (Fase 0 a 14), cada uma numa conversa nova, sobre a stack já decidida (doc 06) e provada pelos 12 spikes do Gate E (ADRs 0001-0012). Ao final: um CMCRM real, com login real, dado real, rodando em `cmcrm-dev-01`, testável de ponta a ponta.
**Painel de acompanhamento:** Artifact publicada em `https://claude.ai/code/artifact/37fa219e-3008-492c-9e3e-51ae070c8ce2` (`design/gate-f-painel-fases.html`, favicon 🏗️, distinto do Gate D `◆`/Gate E `🧪`). Cada fase concluída atualiza o painel (progresso da fase + progresso geral do projeto) e gera o prompt de handoff da fase seguinte.

---

## 0. Nota de autorização (por que este plano existe antes do fechamento formal do Gate E)

O critério de saída do Gate E (doc 09 §5) e a "Definição de pronto para iniciar o PRD executável" (doc 00 §6) **não foram auditados item a item antes deste plano ser produzido** — os 12 spikes estão tecnicamente concluídos (ADRs 0001-0012 registrados), mas a revisão formal de fechamento (backend-first nos spikes exigidos, encerramento do Gate D — Fase 12 de UI + aprovação visual final —, e as 5 pendências cross-project do doc 09 §4) segue pendente, registrada como próximo passo no painel do Gate E.

**Decisão explícita do proprietário do produto (05/08/2026):** autorizar a produção deste plano e o início do Gate F diretamente, sem esperar essa auditoria formal — a urgência declarada é "o CMCRM precisa virar um produto". Isto substitui, por decisão humana explícita (topo da precedência normativa, doc 00 §3 item 1), o encadeamento burocrático doc 00 §3 regra 1 / doc 09 §5 para este caso específico. A auditoria de fechamento do Gate E não é descartada — fica como trabalho paralelo recomendado (mesma trilha já registrada no painel do Gate E), não bloqueante para o Gate F.

**Achado adicional registrado aqui, não corrigido nesta versão:** o doc 00 §6 lista 8 critérios para "pronto para iniciar o PRD executável", diferente dos 4 bullets do doc 09 §5 — mais uma divergência de governança entre documentos do próprio pacote (mesma natureza da divergência doc 09 §1/§5 já registrada no ADR 0011/0012), não resolvida aqui por não bloquear a autorização explícita acima.

**Achado corrigido nesta versão:** doc 00 §4 "Gate D — Protótipo navegável" dizia "não construído" — desatualizado, o Gate D foi concluído tecnicamente em 01/08/2026 (doc 08 v1.16, 16/16 fases, `VALIDATION_REPORT.md`), só falta a aprovação visual final (decisão humana). Corrigido no próprio doc 00 como parte deste plano.

---

## 1. Contexto

O CMCRM tem hoje: (a) um protótipo navegável completo mas **descartável e mockado** (Gate D, `prototype/apps/web` + `packages/mock-data`, sem backend real, dados via MSW); (b) 12 validações técnicas isoladas e **efêmeras** (Gate E, `prototype/packages/spike-*`, cada uma provando uma peça da stack sozinha, a maioria dos ambientes de teste já derrubada depois de provar o ponto). Nenhum dos dois é o produto — é exatamente o que os Gates D/E foram desenhados para não ser (doc 05 §18, doc 09 §3: protótipo e spikes são descartáveis por design).

O Gate F é onde as duas coisas se encontram: o backend de produção real (NestJS 11 + Fastify 5 adapter, Kysely, Postgres 18 + RLS, Keycloak, Temporal — doc 06 §6/§7/§9/§10) é construído módulo por módulo (doc 06 §3.1, 27 módulos), e o frontend do Gate D é evoluído — não reescrito do zero — trocando cada mock do `mock-data` por uma chamada real à API, um módulo de cada vez. Isso significa que, diferente do Gate D (onde "concluir uma fase" = uma tela nova com dado mockado), aqui "concluir uma fase" = **a mesma tela, agora com dado real, backend real, banco real** — o critério de "é um produto" é literal: dá para logar de verdade, criar uma empresa de verdade, e ela persiste.

**Achado de pré-requisito técnico, não decidido em nenhum spike**: doc 06 §21.2 já recomenda "NestJS + adapter Fastify" (não Fastify puro, não Express) com uma tabela de critérios — mas nenhum dos 12 spikes do Gate E chegou a subir um servidor NestJS real (todos usaram scripts TypeScript standalone `tsx`, nunca uma API HTTP). A Fase 0 deste plano é onde essa recomendação é finalmente exercitada com código real pela primeira vez — mesmo padrão que a Fase 0 do Gate D usou para confirmar/ajustar decisões de bootstrap (ex. TypeScript 6.0.3) com evidência real, não uma decisão a mais adiada para spike.

## 2. Decisões estruturais (valem para todas as fases)

1. **Localização:** novo diretório de topo `production/` em `/home/sakae/projects/cmcrm/`, irmão de `docs/`, `design/` e `prototype/` — não dentro de `prototype/` (que continua existindo como protótipo descartável, doc 00 §5 regra 11) nem substituindo-o.
2. **Estrutura interna** (doc 06 §16, monólito modular):
   ```text
   production/
     pnpm-workspace.yaml, package.json, tsconfig.base.json
     apps/api/                 (NestJS 11 + Fastify 5 adapter — o backend)
     apps/web/                 (evolução do prototype/apps/web — mesma base, dado real)
     packages/design-system/   (reaproveitado do protótipo por referência de dependência, não copiado)
     packages/db/              (schema Kysely, migrations, RLS — base do Spike 2/ADR 0002)
     packages/contracts/       (tipos OpenAPI gerados da API real — mesmo padrão do Spike 11/ADR 0011)
     e2e/                      (Playwright contra API real, substitui progressivamente o e2e do protótipo)
   ```
3. **Monólito modular com limites obrigatórios** (doc 06 §3.1, ADR pendente #1 da lista de 20 — fechado nesta fase 0, não com spike separado): cada módulo (`apps/api/src/modules/<nome>`) tem `application/domain/infrastructure/contracts` próprios; acesso direto a tabela de outro módulo é proibido (só via serviço do módulo dono); dependências verificadas no CI (regra de import lint, ex. `eslint-plugin-boundaries`); eventos internos versionados; integrações externas atrás de adapters (reaproveitando os clients já escritos nos Spikes 7-9); domínio nunca importa SDK de provedor direto.
4. **Multi-tenancy:** RLS por `organization_id` em toda tabela de negócio (ADR 0002), aplicado via `withTenant()` (padrão já provado no Spike 2) em toda query — nenhuma query de módulo de negócio roda fora desse wrapper. Mesmo modelo serve dedicado (1 tenant) e SaaS (N tenants) — doc 00 §5 regra 10, ADR 0012.
5. **Identidade:** Keycloak real (ADR 0004) desde a Fase 0 — nenhuma fase usa login mockado; claim `org_id` do token valida contra RLS de ponta a ponta, mesmo mecanismo provado no Spike 3.
6. **Execução durável:** todo job/execução longa (sync de e-mail, processamento de reunião, execução de agente, follow-up) roda via Temporal (ADR 0003) desde que o módulo correspondente entrar em cena — critério backend-first (doc 09 §1) validado explicitamente a cada fase que introduzir uma execução longa nova, não só nas listadas no doc 09 (a divergência §1/§5 não resolvida vira, na prática deste plano, a união das duas listas mais qualquer módulo novo que a introduza).
7. **Frontend evolutivo, não reescrito:** `apps/web` começa como um fork por referência do `prototype/apps/web` (mesmos componentes de `design-system`, mesma estrutura de rotas) e, fase a fase, troca o data layer (hoje MSW) por chamadas reais à API via o cliente gerado em `packages/contracts` — nenhuma tela nova é desenhada do zero; a paridade visual já aprovada no Gate C/D é o contrato.
8. **Nenhuma integração externa conta como concluída só por mock** (doc 00 §5 regra 7): toda fase que reativa um scaffold do Gate E (WhatsApp/Google/Microsoft 365/Documentos) precisa do teste real contra a credencial, não só o scaffold já existente.
9. **Cada fase entrega produto navegável de verdade, não só API:** uma fase só é considerada concluída quando a tela correspondente do protótipo está religada e mostra dado real — backend sem frontend religado não fecha a fase (evita a armadilha de "backend pronto, produto ainda não existe").

## 3. Fases

### Fase 0 — Bootstrap de produção: NestJS + Postgres/RLS + Keycloak real, login funcional
**Módulos:** `identity` (parcial — só autenticação, sem organizations/users-teams/permissions completos ainda)
**ADRs reaproveitados:** 0002 (Postgres/RLS), 0004 (Keycloak), doc 06 §21.2 (NestJS+Fastify, confirmado aqui com código real)
**Entrega:** `production/` criado; `apps/api` NestJS 11 + Fastify 5 real, conectado a um Postgres real (novo, não o efêmero do Spike 2) com RLS aplicado desde a primeira migration; Keycloak real (nova instância de produção, não o `cmcrm-spike03-*` descartável) com o realm/Organizations já modelado no Spike 3; `apps/web` clonado do protótipo, tela de Login religada ao Keycloak real (fluxo OIDC completo, não mock); depois do login, um App Shell vazio mas real (sem dado de negócio ainda, só a prova de que sessão/tenant funcionam de ponta a ponta).
**Valida:** logar de verdade com um usuário real criado no Keycloak; token JWT real decodificado no backend; uma query trivial (`SELECT 1`) rodando sob RLS de um tenant real; `pnpm --filter api dev` e `pnpm --filter web dev` sobem; nenhum mock de autenticação em lugar nenhum do código.

### Fase 1 — Identity, Organizations, Users & Teams, Permissions
**Módulos:** `identity` (completo), `organizations`, `users-teams`, `permissions`
**ADRs reaproveitados:** 0002, 0004
**Entrega:** módulos de fundação completos — criar organização real, convidar usuário real, atribuir papel/perfil de acesso real (4 perfis do doc 01 §13.3-13.6, já modelados no protótipo Fase 11 do Gate D); telas de Setup (organização/equipes/usuários) e Administração (Usuários e equipes, Perfis de acesso) do protótipo religadas.
**Valida:** um tenant novo criado do zero pela UI de Setup real persiste no Postgres; permissões aplicadas de verdade (usuário sem permissão recebe 403 real do backend, não só esconder botão no frontend — doc 00 §5 regra 3).

### Fase 2 — Companies & People
**Módulos:** `companies`, `people`
**ADRs reaproveitados:** 0002 (busca FTS/trgm já incorporada no schema do Spike 2)
**Entrega:** CRUD real de Empresas e Pessoas; Empresa 360 do protótipo religada, cada uma das 9 abas com dado real (ou vazio real, nunca mock) — reaproveita a decisão do Gate D de nunca fabricar dado genérico (item 37 do doc 08), agora com dado real em vez de fixture.
**Valida:** criar/editar/buscar uma empresa real (busca full-text real, não filtro em array em memória); import de lista respeitando o limite/permite do plano.

### Fase 3 — Leads, Opportunities, Pipelines
**Módulos:** `leads`, `opportunities`, `pipelines`
**ADRs reaproveitados:** 0002, 0003 (Temporal para SLA/reatribuição automática de lead parado — doc 07 §2.19, regra determinística leve ao lado da IA)
**Entrega:** funil de vendas real — Kanban/tabela de Oportunidades do protótipo religado a dado real, incluindo movimentação de etapa com validação de campos obrigatórios (item 43 do doc 08, agora contra regra real de backend, não só front); reatribuição de lead parado e alerta de SLA rodando via Temporal, não frontend.
**Valida:** criar uma oportunidade real, movê-la pelo funil, fechá-la — tudo persistido; regra determinística de SLA dispara mesmo com a aba fechada (critério backend-first).

### Fase 4 — Activities & Tasks
**Módulos:** `activities`, `tasks`
**Entrega:** atividades e tarefas reais vinculadas a empresas/oportunidades/pessoas; tela de Tarefas e os painéis de Meu Dia (Aguardando/Agenda/Tarefas) do protótipo religados a dado real.
**Valida:** completar uma tarefa real reflete em Meu Dia sem recarregar a página (SSE ou polling real, doc 06 §3.2 restrição "estados de job consultados por API/SSE").

### Fase 5 — Communications (núcleo) + WhatsApp Cloud API real
**Módulos:** `communications`
**ADRs reaproveitados:** 0007 (WhatsApp, ADR fechado, credencial real ainda não testada — teste real acontece aqui, não antes)
**Entrega:** fila de comunicações real (não mais `Communication`/`ThreadMessage` de fixture); webhook real do WhatsApp Cloud API recebendo mensagem de verdade; handoff automatizado→humano (já provado no Spike 7 contra o AgentRuntime) ligado à fila real.
**Pré-requisito externo:** Meta App provisionado com credencial real (lote de testes consolidado do Gate E, doc 09 — se ainda não aconteceu, é pré-requisito desta fase, não do Gate F inteiro).
**Valida:** enviar/receber uma mensagem real via WhatsApp Cloud API, aparecer na fila real da UI.

### Fase 6 — Meetings & Documents
**Módulos:** `meetings`, `documents`
**ADRs reaproveitados:** 0010 (storage/scan/PDF/embeddings/transcrição, maior parte já validada com credencial real no Spike 10)
**Entrega:** upload de documento real (storage + ClamAV real, reaproveitando quase 1:1 o scaffold do Spike 10), processamento de reunião real (transcrição + briefing) via Temporal; abas Documentos/Reuniões do protótipo religadas.
**Valida:** subir um PDF real, ver o resultado da extração/embeddings persistido; processar uma gravação de reunião real de ponta a ponta com cliente morto no meio (backend-first).

### Fase 7 — Google Workspace & Microsoft 365 real
**Módulos:** `integrations` (parcial — conectores de e-mail/agenda), alimenta `communications`/`meetings`
**ADRs reaproveitados:** 0008, 0009 (ADRs fechados, credencial real ainda não testada)
**Pré-requisito externo:** credencial Google Workspace e Microsoft 365/Entra ID real (mesmo lote consolidado do Gate E).
**Entrega:** OAuth real, sync de e-mail/agenda real via Pub/Sub (Google) e Graph subscriptions (Microsoft) rodando via Temporal; tela de Integrações do Setup/Administração religada com status real de conexão.
**Valida:** conectar uma conta real, receber um e-mail real, ver renovação de watch/subscription sobreviver a um restart do worker.

### Fase 8 — Products & Proposals
**Módulos:** `products`, `proposals`
**Entrega:** catálogo de produtos real; proposta real vinculada a uma oportunidade; aba Propostas da Oportunidade 360 religada.
**Valida:** criar uma proposta real, anexá-la a uma oportunidade, ver o resumo real na 360 (não mais o diálogo fixo do protótipo).

### Fase 9 — Approvals
**Módulos:** `approvals`
**Entrega:** fila de aprovações real (descontos, exceções), aprovação parcial real (já desenhada no protótipo, agora com efeito real no dado); ligação com regras determinísticas do Spike 5 (aprovação automática abaixo de limite, escalonamento acima).
**Valida:** uma aprovação real muda o estado real da oportunidade/proposta associada.

### Fase 10 — AI runtime, Agents, Knowledge, Memory, Runs
**Módulos:** `ai-agents`, `ai-knowledge`, `ai-memory`, `ai-runs`
**ADRs reaproveitados:** 0005 (AI runtime), 0006 (MCP) — os dois já validados contra chamada real de IA, agora ligados a dado real do CRM em vez de dado sintético.
**Entrega:** os 7 agentes especializados do doc 01 rodando contra dado real (empresa/oportunidade real, não fixture); trace/dry-run real na tela de administração de IA (as 8 rotas hoje `StubPage`, doc 09 §2, ganham conteúdo real aqui — fecha também essa pendência do Gate D); aprovação humana e budget reais.
**Valida:** um agente real sugere uma ação sobre um lead real, com evidência/confiança/ação/resultado registrados (doc 00 §5 regra 8); produto funciona sem nenhum provedor de IA configurado (doc 00 §5 regra 9, já provado estruturalmente no Spike 5).

### Fase 11 — Analytics & Audit
**Módulos:** `analytics`, `audit`
**ADRs reaproveitados:** 0002 (tabela de auditoria já no schema desde o Spike 2)
**Entrega:** Relatórios do protótipo religados a agregação real (não mais métricas pré-computadas de fixture); trilha de auditoria real navegável.
**Valida:** uma ação real gera uma linha de auditoria real, visível na UI; relatório reflete dado real, não estático.

### Fase 12 — Billing & Platform Operations (deploy real dedicado + CMSaaS)
**Módulos:** `billing`, `platform-operations`
**ADRs reaproveitados:** 0011 (cliente de governança CMSaaS), 0012 (topologia Docker Compose dedicada)
**Entrega:** instalação registrada de verdade no CMSaaS (credencial de instalação real — pendência administrativa já identificada no Spike 11/12, resolvida aqui); heartbeat/ai-proxy reais rodando contra `saasmanager-01`; deploy real da instalação dedicada usando o `docker-compose.yml` do Spike 12 como base, agora com o backend de produção real dentro dele (não mais só a infraestrutura vazia).
**Valida:** heartbeat real aceito pelo CMSaaS (200, não mais 401); instalação dedicada real sobe via `docker compose up` num host limpo, com o produto de verdade dentro, não só Postgres/Keycloak/Temporal vazios.

### Fase 13 — PreSales Bridge
**Módulos:** `presales-bridge`
**ADRs reaproveitados:** 0011 (spec de Propostas desenhada, sem teste fim-a-fim)
**Pré-requisito externo:** PreSales expor o endpoint de máquina para Propostas (fora do repositório do CMCRM — mesma pendência já registrada no ADR 0011 §7; se ainda não existir quando esta fase começar, ela fica bloqueada e o Gate F segue para a Fase 14 em paralelo).
**Entrega:** integração bidirecional real Propostas↔PreSales.
**Valida:** uma proposta real do CMCRM aparece no PreSales e vice-versa.

### Fase 14 — Hardening e release
**Entrega:** revisão de segurança completa (secrets, RLS sob carga, autorização em todos os módulos); testes E2E do protótipo (Playwright, Gate D Fase 14) migrados para rodar contra a API real, não mais MSW; checklist de release-readiness; runbook de deploy dedicado e SaaS; declaração formal de "CMCRM é um produto" — primeira versão instalável e operável de verdade.
**Valida:** suíte E2E completa verde contra backend real; checklist de segurança sem pendência crítica; instalação dedicada limpa (Spike 12) sobe o produto completo do zero.

## 4. Dependências entre fases

| Fase | Depende de |
|---|---|
| 0 | — |
| 1 | 0 |
| 2 | 1 |
| 3 | 2 |
| 4 | 2, 3 |
| 5 | 1 (fila precisa de organização/permissão) |
| 6 | 3 (documentos/reuniões vinculados a oportunidades) |
| 7 | 5 (e-mail alimenta a mesma fila de Communications) |
| 8 | 3 |
| 9 | 3, 8 |
| 10 | 2, 3, 4 (agentes precisam de dado real para agir sobre) |
| 11 | 2–9 (relatórios agregam o que já existe) |
| 12 | 0 (infra), pode rodar em paralelo com 2–11 |
| 13 | 8 (Propostas) — bloqueada por pré-requisito externo, independente do resto |
| 14 | 0–13 |

## 5. Protocolo de execução por fase

Mesmo protocolo do Gate D (doc 08), com um acréscimo a partir da Fase 1 (decisão do proprietário do produto, 05/08/2026, registrada no doc 10 §6 v1.2 — ver item "push+dependabot" abaixo): os passos 5 e 6 do item 3 não existiam no protocolo do Gate D/E, que paravam em commit local.

1. O usuário abre uma conversa nova e cola o prompt de handoff fornecido ao final da fase anterior (ou o prompt da Fase 0, gerado junto com este plano).
2. O agente executa **apenas** a fase indicada no prompt, sem adiantar fases seguintes.
3. Ao concluir (todos os critérios de validação da fase atendidos, incluindo o frontend religado — §2 item 9), o agente:
   - atualiza este documento se alguma decisão nova tiver sido tomada durante a fase;
   - atualiza a Artifact do painel de fases (mesmo `file_path`, mantendo a mesma URL), marcando os entregáveis da fase concluída (barra de progresso da fase) e recalculando o progresso geral do projeto;
   - commita as mudanças locais (`git commit`);
   - **empurra o commit para `origin/master`** (`git push`) — não basta commit local, a fase só fecha de verdade com o código no remoto;
   - **checa vulnerabilidades reais**: roda `gh api repos/ASFKM/CMCRM/dependabot/alerts --paginate -q '.[] | select(.state=="open")'` depois do push e corrige o que aparecer (mesmo padrão do achado real da Fase 1, doc 10 §6 v1.2 — `overrides:` em `pnpm-workspace.yaml` para forçar versão de dependência transitiva, nunca `pnpm.overrides` em `package.json`, que o pnpm 11.x ignora silenciosamente; se o alerta persistir, checar se o pacote também está declarado direto em algum `package.json` do workspace com range antigo); revalida a suíte e2e depois de qualquer bump de dependência, e empurra a correção também;
   - informa ao usuário, no chat, a URL do painel e o prompt da próxima fase.
4. Se a fase não puder ser concluída integralmente (ex. pré-requisito externo ausente, como Fases 5/7/13), o agente registra o que falta, marca os entregáveis parciais no painel (progresso da fase reflete o real, não 0% nem 100%) e não marca a fase inteira como concluída.

---

## 6. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 05/08/2026 | Primeira versão. Plano autorizado diretamente pelo proprietário do produto, sem aguardar a auditoria formal de fechamento do Gate E (nota de autorização, §0). Achado corrigido: doc 00 §4 Gate D desatualizado ("não construído"). Achado registrado, não corrigido: doc 00 §6 (8 critérios) diverge do doc 09 §5 (4 critérios) para "pronto para o PRD executável". 15 fases (0-14) cobrindo os 27 módulos do doc 06 §3.1, reaproveitando os 12 ADRs do Gate E. Painel publicado em `https://claude.ai/code/artifact/37fa219e-3008-492c-9e3e-51ae070c8ce2`. |
| 1.1 | 05/08/2026 | Fase 0 concluída e validada de ponta a ponta com infraestrutura real (não simulada): `production/` criado em `/home/sakae/projects/cmcrm` (cmcrm-dev-01); Postgres real (`cmcrm-prod-postgres`, porta 5545) com RLS forçado desde a migration `0002_organizations_users` e `withTenant()` copiado tal qual do Spike 2; Keycloak real (`cmcrm-prod-keycloak`, porta 8280, realm `cmcrm`) com client público `cmcrm-web` (PKCE) e organization/usuário reais, bootstrap reaproveitado do Spike 3; `apps/api` (NestJS 11 + Fastify 5, primeira vez exercitado com código real) valida JWT via JWKS e expõe `GET /api/session` (SELECT 1 sob RLS de tenant real); `apps/web` com Login OIDC real (Authorization Code + PKCE) e App Shell pós-login; teste Playwright real (`e2e/tests/login.spec.ts`) dirige o navegador pelo fluxo completo e passa verde. **Decisões/achados novos registrados aqui (doc 06/09/ADRs não previam nenhum destes, por serem a primeira execução real da stack de produção):** (1) execução via `tsx watch` com `@Inject()` explícito em todo construtor Nest, não `@nestjs/cli`/tsc-build — esbuild (usado por `tsx`) não emite `design:paramtypes`, então todo módulo Nest futuro do Gate F precisa injetar dependências explicitamente, nunca depender de inferência implícita por tipo; (2) `packages/db` precisa de `pnpm --filter db build` (tsc → `dist/`) antes de `apps/api` rodar — não é consumido como fonte TS direta entre workspaces heterogêneos (ESM Nest vs. scripts `tsx`); (3) `packages/design-system` não existe como diretório físico em `production/` — é referenciado via glob externo no `pnpm-workspace.yaml` (`../prototype/packages/design-system`), dependência de workspace, nunca cópia; (4) bug real corrigido no `AdminClient` copiado do Spike 3 (`infra/keycloak/src/keycloak-admin.ts`): `request()` lançava erro em qualquer 404, mas `ensureRealm` depende de um GET que 404 quando o realm ainda não existe — no Spike 3 isso nunca aparecia porque o realm vinha pré-importado via `realm-export.json`; corrigido para tratar 404 como "não encontrado", não erro; (5) `KC_HOSTNAME` do Keycloak real precisa bater exatamente com a URL usada por `apps/api`/`apps/web` (`127.0.0.1`, não `localhost`) — divergência causa `iss` do token diferente do esperado e todo request falha com 401 ("unexpected iss claim value"); (6) marcar o client-scope `organization` como default via `PUT .../default-client-scopes/{id}` devolve 204 mas não persiste neste Keycloak 26.4 — a garantia real de que o token carrega `org_id` é pedir `scope=organization` explicitamente na authorization request do frontend (`apps/web/src/auth/oidc.ts`), não depender do default do client; (7) o realm com `organizationsEnabled=true` usa fluxo de login identity-first (usuário → botão → só então senha), não um formulário único — relevante para qualquer teste E2E futuro contra telas de login; (8) React 19 `StrictMode` dispara o `useEffect` da tela de callback OIDC duas vezes em dev, e a segunda chamada reusa o mesmo `code` de autorização (uso único) e falha — corrigido com guarda via `useRef`; (9) biblioteca `oidc-client-ts` adotada para o fluxo Authorization Code + PKCE no navegador (não implementação própria via fetch, diferente dos scripts de teste do Spike 3) — padrão a reaproveitar nas fases seguintes de `apps/web`. Todos os 9 itens acima ficam registrados para não serem redescobertos nas Fases 1-14. |
| 1.2 | 05/08/2026 | Fase 1 concluída e validada de ponta a ponta com infraestrutura real: `identity` completo + `organizations`/`users-teams`/`permissions` novos, todos em `production/apps/api/src/modules`. Migration `0003_teams_permissions` estende `organizations` (legal_name/tax_id/country/timezone/currency), cria `teams` (RLS por tenant) e `permission_profiles` (catálogo global fixo dos 4 perfis do doc 01 §13.3-13.6, seedado na própria migration a partir de `prototype/packages/mock-data/src/fixtures/organization.ts`), estende `users` (team_id/permission_profile_id/status, `role` normalizado para `org_admin`\|`member`). `POST /organizations/bootstrap` (sem guard — não há sessão possível antes do primeiro tenant existir) cria organização+admin+equipes reais no Keycloak e no Postgres numa única chamada; `apps/web` religou o wizard de Setup do protótipo (`/setup/welcome`, `/setup/organization`) e a tela de Administração (`AdminUsersPage`, abas Usuários/Perfis de acesso/Equipes) a dado real via `fetch` direto (não `packages/contracts`, ver achado 1 abaixo); convite real de usuário cria conta no Keycloak com senha temporária + linha `users.status='convite-pendente'`, que vira `'ativo'` sozinha no primeiro `GET /session` bem-sucedido. `OrgAdminGuard` aplica 403 real (só `org_admin` passa em ações de escrita de Administração) — provado por teste Playwright real (`e2e/tests/setup-and-permissions.spec.ts`) que cria um tenant do zero pela UI, convida um segundo usuário como "Visualizador", loga como ele (resolvendo a troca de senha temporária forçada do Keycloak via seletor genérico `input[type="password"]`, não ids de tema) e confirma 403 numa escrita administrativa + 200 numa leitura — verde. **Decisões/achados novos registrados aqui (nenhum ADR/doc 06/09 previa, primeira vez que produção cria organização/usuário via API, não script standalone):** (1) `@nestjs/swagger` depende do MESMO mecanismo de reflect-metadata que a Fase 0 já tinha flagueado para DI (achado 1.1 item 1) — sem `emitDecoratorMetadata` (esbuild/tsx), a geração automática de schema de request/response de DTO também falha silenciosamente (`packages/contracts` gera `content?: never`/`requestBody?: never` mesmo com `@ApiProperty()` nos DTOs); corrigir exigiria `@ApiBody`/`@ApiOkResponse` explícitos com DTOs de resposta em cada handler — não feito nesta fase (ganho marginal); `apps/web` usa `fetch` cru + interfaces TS manuais (`apps/web/src/api/*.ts`), mesmo padrão que `AppShellPage.tsx` já usava para `/session` na Fase 0 — decisão consciente, não um mock, mas registrada para a próxima fase decidir se vale investir nos decorators; (2) criar um tenant novo não tem `organization_id` de contexto para `withTenant()`/RLS escopar — a migration 0003 cria uma role mínima nova `cmcrm_bootstrap` (só INSERT em organizations/users/teams via GRANT + policy `to cmcrm_bootstrap`, nunca a `cmcrm_migrator` inteira) usada por um SEGUNDO pool de conexão dedicado (`KYSELY_BOOTSTRAP_DB`, `db.module.ts`) só na rota de bootstrap; (3) `INSERT ... RETURNING` exige privilégio SELECT no Postgres além de INSERT — `cmcrm_bootstrap` só tem INSERT (privilégio mínimo, de propósito), então `insertAdminUser` não pode usar `.returning()` (erro real em runtime: "permission denied for table users", não óbvio a partir do schema de grants sozinho); (4) bug real no `OrgAdminGuard`: `tenantContext.userId` é o `sub` do Keycloak, um espaço de UUID totalmente diferente de `users.id` (gerado por `gen_random_uuid()` no Postgres) — comparar os dois direto faz até o próprio `org_admin` levar 403 na própria organização; corrigido para buscar por e-mail (`request.authClaims.email`), mesmo padrão já usado por `IdentityController.getSession` desde a Fase 0 — não existe hoje nenhuma FK real entre usuário Keycloak e `users.id`, e-mail é o único vínculo, frágil se o e-mail mudar (não endereçado nesta fase); (5) `AdminClient.addOrganizationMember`/`isOrganizationMember` exigem o id INTERNO da Organization no Keycloak, nunca o alias (`organizations.id` de negócio) — `KeycloakAdminService` ganhou `findOrganizationInternalIdByAlias()`; usar o alias direto (erro cometido uma vez em `UsersTeamsService.inviteUser`) falha com `TypeError: json?.some is not a function`, mensagem que não aponta pra causa real; (6) o perfil de usuário deste realm exige `lastName` — criar um usuário Keycloak só com `firstName` (nome completo inteiro) prende o primeiro login no required action "Update Account Information" antes de qualquer coisa, inclusive antes da troca de senha temporária; corrigido com split ingênuo de `nomeCompleto`/`name` no primeiro espaço (não há campo separado de sobrenome em nenhum formulário desta fase); (7) o domínio da Keycloak Organization criada em `bootstrap()` vem do domínio do e-mail do administrador (`dto.admin.email.split("@")[1]`) — Keycloak exige domínio único por organization no realm inteiro, então 2 tenants diferentes cujos administradores usem e-mail do MESMO domínio (ex. dois admins em `@gmail.com`) colidem com "Domain X is already linked to another organization"; aceitável para o modelo dedicado desta fase (empresa real com domínio próprio), registrado como limitação a endereçar na Fase 12 (SaaS/multi-tenant real); (8) escopo de enforcement do `OrgAdminGuard` é binário e só cobre a categoria "Administração" (criar equipe, convidar usuário, atribuir perfil) — o recorte fino "Gestor Comercial: usuários/pipelines da EQUIPE" (doc 01 §13.3, nível intermediário, não binário) fica para quando um módulo com dado de negócio real dependente de equipe existir pra testar contra (Fase 3+), não fabricado aqui sem caso de uso real; (9) o wizard de Setup do protótipo (12 etapas, 6 rotas) foi religado só nas 2 rotas que esta fase é dona (`/setup/welcome`, `/setup/organization`) — Pipeline/Usuários/IA/Integrações/Revisão saem do stepper até os módulos donos existirem (Fases 3/1-convite avulso/10/7), mesma disciplina já usada por `AdminLayout` no Gate D; ao fim de "Equipes" o wizard chama a API real direto (não avança para uma etapa sem backend) e encerra em `/login`, não com login automático; (10) `AdminOrganizationPage` continua somente leitura ("Gerenciado pelo CMSaaS"), decisão já fechada no protótipo (Gate D, Fase 11) e reaproveitada tal qual — Fase 1 religou a leitura a `GET /organizations/me`, não construiu edição; "Novo perfil"/"Editar permissões" (toasts fora de escopo no protótipo) foram removidos da tela em vez de virarem toast, mesma disciplina do item 9. Todos os 10 itens acima ficam registrados para não serem redescobertos nas Fases 2-14. |
| 1.3 | 05/08/2026 | Achado de segurança pós-Fase-1, não ligado a nenhum módulo específico: o push do commit `fc6c15c` (Fase 1) revelou 15 alertas Dependabot abertos em `ASFKM/CMCRM` (5 high, 10 moderate) — `@fastify/static` (declarado direto em `apps/api/package.json` desde a Fase 0, `^8.1.0`, nunca importado no código de fato), `js-yaml`/`find-my-way`/`lodash` (transitivos via `@nestjs/swagger`/`@nestjs/platform-fastify`/`openapi-typescript`). Corrigidos em 2 commits no mesmo dia (`541f054`, `600c20d`): (1) `overrides:` em `pnpm-workspace.yaml` (não `pnpm.overrides` em `package.json` — o pnpm 11.17.0 ignora esse campo silenciosamente, só com warning; a home nova do override é o `pnpm-workspace.yaml`) forçando as 4 dependências para a primeira versão corrigida de cada CVE, independente do que os pacotes intermediários pedirem — reduziu de 15 para 4 alertas; (2) os 4 alertas remanescentes apontavam o range DECLARADO em `apps/api/package.json`, não a versão resolvida (Dependabot sinaliza os dois separadamente) — como `@fastify/static` não é importado em lugar nenhum de `apps/api/src`, a dependência direta foi removida (continua chegando transitivamente, já na versão segura do override). `gh api repos/ASFKM/CMCRM/dependabot/alerts` confirmou 0 alertas abertos depois do segundo push. **Decisão de protocolo (proprietário do produto, mesma data):** a partir desta versão, o protocolo de fechamento de fase (§5) passa a incluir push do commit para `origin/master` (não só commit local) e checagem de `gh api .../dependabot/alerts` depois do push, corrigindo o que aparecer — antes o protocolo (herdado do Gate D/E) parava em commit local. |
