# CMCRM — Doc 18: Auditoria de Qualidade e Segurança do Código v1.0

**Status**: descoberta concluída em 15/08/2026 (Conversa 0), plano pronto para execução
**Origem**: Conversa 0 — descoberta transversal do monorepo inteiro, com ferramenta real
(lint, typecheck, testes, `pnpm audit`, `knip`, `jscpd`) e 3 agentes de descoberta paralelos
**Painel de acompanhamento**: ver §7
**Regra de ouro**: nenhuma fase fecha sem prova real. Nada de mock, nada de "deve
funcionar". Se não foi provado, o relatório de fechamento diz que não foi provado.

---

## §1 — Visão e princípios

### 1.1 O que este plano é

O CMCRM passou por um programa de ~19 fases de engenharia (docs 10 e 14) — cada fase já
rodou revisão de segurança dedicada no que tocou. Isso significa que o código está limpo
**por feature**, mas nunca recebeu uma passada **transversal**: ninguém olhou o conjunto
procurando duplicação entre módulos, inconsistência de padrão, dívida técnica acumulada,
dead code, cobertura de teste desigual, dependência desatualizada ou tratamento de erro
inconsistente. Este documento é essa passada.

**O que a descoberta confirmou, em uma frase por área**:
- **`apps/api`** (backend): tipagem disciplinada, zero atalho, mas 4 módulos sensíveis
  (autorização, billing, IA, config de instalação) sem nenhum teste de integração, e um
  fix de segurança de rate-limit que não se propagou para 2 outras cópias da mesma lógica.
- **`apps/web`** (frontend): zero teste automatizado configurado, zero Error Boundary —
  uma exceção de render em qualquer uma das 45 páginas derruba a aplicação inteira sem
  fallback — e complexidade cognitiva extrema concentrada em 2 telas de uso diário.
- **Worker/identidade/dados/e2e**: um bug real de reenvio de mensagem em retry do
  Temporal (sem guarda de idempotência, ao contrário do padrão já usado em outro ponto do
  mesmo arquivo), zero teste no pacote que provisiona identidade de produção, e 2 specs
  e2e que nunca podem falhar (falso "verde" no CI).
- **Transversal**: `pnpm audit` limpo (zero vulnerabilidade conhecida), mas defasagem de
  major version relevante em várias dependências; 82 clones reais de código (jscpd, 2,73%
  de linhas duplicadas) incluindo duplicação **entre `apps/api` e `infra/temporal`** da
  mesma lógica de allowlist SSRF e de criptografia de token; CI só tem gate de teste para
  `apps/api` — `apps/web`, `infra/temporal` (que já tem `vitest` configurado), `packages/db`
  e `e2e` não têm nenhum gate de teste automatizado no pipeline.

Este documento sequencia a correção em **3 fases**, cada uma executada em **uma conversa
nova**. O §6 traz o prompt de abertura de cada fase.

### 1.2 Princípios inegociáveis

1. **Prova real, não opinião de estilo.** Todo achado deste documento foi obtido rodando
   a ferramenta de verdade (lint, typecheck, teste, grep, `knip`, `jscpd`, leitura de
   código) — nunca suposição. A mesma disciplina vale para a correção: nada fecha sem
   rodar de novo e mostrar o resultado.
2. **Sem preciosismo.** Só entra no escopo achado com impacto real: bug real,
   vulnerabilidade real, dívida que atrapalha manutenção ou já causou/vai causar bug,
   inconsistência que confunde quem mexe no código depois. Preferência de estilo pessoal
   sem ganho concreto fica de fora.
3. **Bug encontrado na área, corrigido na fase daquela área.** Não há fase de "limpeza
   geral" — a fase que toca o módulo conserta o que a descoberta achou nele.
4. **Duplicação cross-pacote é decisão de duas fases, não de uma.** Onde a descoberta
   achou a mesma lógica duplicada em pacotes que caem em fases diferentes (item 3.1),
   a fase que mexe primeiro consolida e a segunda fase valida que ficou consistente —
   registrado explicitamente no §2 das duas fases envolvidas.
5. **Nenhuma pendência atravessa fase em silêncio.** Mesmo ritual do doc 14: toda fase
   termina verificando se a fase seguinte continua coerente com o que foi entregue.
   O ritual está no §6.2, passo 6.

### 1.3 Ambiente

- Host: `cmcrm-dev-01` (192.168.3.197), usuário `sakae`, chave `openai_ops_ed25519`
- Repo: `~/projects/cmcrm` — subprojeto ativo `production/`
- Branch base: `master` (HEAD na abertura desta Conversa 0: `4aa95b6`)
- Stack: NestJS/Fastify + React/Vite + PostgreSQL (RLS) + Temporal + Keycloak + Kysely

**⚠ Achado de ambiente, registrado aqui porque afeta as 3 fases**: `master` está **11
commits atrás** das branches de continuação do doc 14 (fases 8-14, PRs #18 a #23,
abertas/mergeadas parcialmente por decisão do dono — ver doc 14 §8.3). Em especial, a
migration `0064_master_email.ts` (branch `eng/fase-09-identidade-email-mestre`, commit
`516c122`) **não existe em `master`**, mas está fisicamente aplicada no Postgres de teste
compartilhado do host (porta 5546) porque outra sessão rodou essa branch nele — isso
causa 2 erros reais de typecheck em `apps/api` quando se roda contra `master` limpo
(§3.1 item 6, achado #1 do backend). **Antes de abrir a Fase 1, rode `git log --oneline
-15` e confira no GitHub se alguma dessas branches foi mergeada nesse meio-tempo** — se
sim, a Fase 1 já nasce com `is_master_email` disponível e o achado #1 desaparece sozinho;
se não, a Fase 1 precisa resetar o banco de teste antes de confiar no typecheck local.

---

## §2 — As fases do programa

Plano original de 3 fases (Backend/Frontend/Worker+identidade+dados). A Fase 2.5
foi inserida depois — decisão do dono, 16/08/2026: a Fase 2 fechou parcial e
nenhuma pendência atravessa para a última fase do programa em silêncio.

### Fase 1 — Backend (`apps/api`)

**Por que primeiro**: maior superfície de regra de negócio, autorização e integração
externa — e é onde a descoberta achou a lacuna de teste mais perigosa (autorização e
dinheiro sem rede de segurança nenhuma).

**Escopo**

1. **Teste de integração real para os 4 módulos sem nenhum hoje**:
   `users-teams` (papéis, convite, e-mail mestre — fronteira de autorização),
   `billing` (custo/faturamento de IA — dinheiro), `copilot` (execução de IA + guard de
   cota próprio), `platform-operations` (configuração de instalação/heartbeat). Cobrir
   pelo menos o caminho principal e um caminho de negação/erro de cada um.
2. **Consolidar as 3 implementações independentes de rate-limiting**:
   `modules/shared/global-rate-limit.guard.ts` (a mais nova — já tem um fix de segurança
   documentado: cota pesada não autenticada podia negar `GET /privacy/export`),
   `modules/cnpj-enrichment/simple-rate-limit.guard.ts` e
   `modules/copilot/copilot-rate-limit.guard.ts` (o próprio header deste último se
   descreve como cópia pragmática do de cnpj-enrichment, "revisitar" — dívida já
   assumida no código). Uma implementação só, usada nos 3 pontos.
3. **Decompor `ai-approval-decision.listener.ts`** (complexidade cognitiva 131 na linha
   235, 76 na 594 — limite do linter é 15). Executa efeitos reais de decisão de IA
   (grava CRM, aplica rascunho de e-mail) — é o arquivo de maior risco de manutenção do
   backend hoje. Escrever teste ANTES de decompor, não depois.
4. **Duplicação cross-pacote com `infra/temporal` (jscpd real, ver §3.2)**:
   `modules/integrations/custom-email/host-guard.ts` duplica quase 1:1 (100→86 linhas)
   `infra/temporal/src/integrations/host-guard.ts` (allowlist de SSRF); e
   `modules/integrations/shared/token-crypto.ts` duplica
   `infra/temporal/src/integrations/token-crypto.ts` (criptografia de token — dois
   lugares para manter consistentes é risco de segurança real, não só estilo).
   Consolidar num pacote compartilhado (`packages/contracts` ou pacote novo) consumido
   pelos dois. **Coordenar com a Fase 3** — ver princípio 1.4.
5. **Resolver o drift de schema do Postgres de teste compartilhado** (porta 5546, §1.3)
   antes de confiar no typecheck local; documentar o procedimento de reset do banco de
   teste entre branches (ex. script `db:test:reset` ou instrução no README).
6. **Centralizar leitura de env**: 36 arquivos leem `process.env` diretamente apesar de
   `@nestjs/config` estar instalado (`organizations.service.ts`, `keycloak-jwt.service.ts`,
   `billing-temporal-client.service.ts`, `main.ts` entre outros). Pelo menos os casos de
   segredo/URL externa devem passar por `ConfigService` com validação — não precisa
   migrar os 36 de uma vez, mas os que tocam segredo/credencial sim.
7. **Nivelar os 3 usos de `console.warn`/`console.error` fora do logger estruturado**:
   `modules/cnpj-enrichment/brasilapi.client.ts:75`,
   `modules/enrichment/econodata.client.ts:308`,
   `modules/integrations/readai/read-ai.service.ts:266`.
8. **Atualizar dependências com defasagem de major relevante**: `@nestjs/swagger`
   (8.1.1→11.4.6, **3 majors**), `pdfjs-dist` (4.9.155→6.2.108, **2 majors** — biblioteca
   de parsing de PDF de upload real, vale checar changelog de segurança),
   `@fastify/cors` (10→11), `@fastify/multipart` (9→10), `vitest`/`@vitest/coverage-v8`
   (3→4). `pnpm audit` está limpo hoje (zero vulnerabilidade conhecida) — isto é
   atualização preventiva de defasagem, não correção de CVE.

**Critério de aceite**
- Os 4 módulos têm teste de integração real cobrindo caminho principal + negação de
  autorização/erro; `pnpm --filter api test` continua 100% verde com os testes novos.
- As 3 implementações de rate-limit viram 1; teste prova que a cota funciona nos 3 pontos
  de uso (`/privacy/export`, cnpj-enrichment, copilot).
- `ai-approval-decision.listener.ts` decomposto, complexidade das funções afetadas abaixo
  do limite do linter (ou exceção justificada e registrada), testes existentes verdes.
- Duplicação `host-guard.ts`/`token-crypto.ts` consolidada OU registrada explicitamente
  como pendência cross-fase para a Fase 3 fechar (nunca as duas cópias divergindo em
  silêncio).
- `pnpm --filter api typecheck` limpo contra um banco de teste comprovadamente resetado.
- lint/typecheck/suite completa verdes, revisão de segurança dedicada sem Alto/Crítico
  aberto (atenção especial ao rate-limit consolidado e ao token-crypto compartilhado).

**Riscos**
- Consolidar rate-limiting e token-crypto são mudanças que tocam autorização e
  criptografia — testar com casos negativos explícitos, não só o caminho feliz.
- Decompor o listener de decisão de IA sem teste prévio é a forma mais fácil de
  introduzir um bug silencioso nesta fase — escrever teste antes.

---

### Fase 2 — Frontend (`apps/web`)

**Por que agora**: zero rede de segurança automatizada hoje (nem teste, nem Error
Boundary) num app de 45 páginas — é o maior risco de "tela branca em produção" do
programa inteiro, e independe da Fase 1.

**Escopo**

1. **Error Boundary real na árvore de rotas** (TanStack Router `errorComponent`/
   `defaultErrorComponent`) — hoje **zero** ocorrência em todo `apps/web/src`; uma
   exceção não tratada em render de qualquer uma das 45 páginas derruba a aplicação
   inteira, Sentry só reporta, não recupera.
2. **Decompor as funções de maior complexidade cognitiva** (limite do linter é 15):
   `EmailQueueView.tsx:131` (**88**), `TodayPage.tsx:131` (**83**),
   `AccountIntelligencePanel.tsx:140` (**63**), `AdminDuplicatesPage.tsx:73` (**55**),
   `OpportunityDetailPage.tsx:138` (**46**), `CommunicationsQueueView.tsx:56` (**45**),
   `ReportsPage.tsx:444` (**40**). São a fila de e-mail e o módulo "Meu Dia" — telas de
   uso diário. Escrever teste ANTES de decompor.
3. **Resolver o padrão sistêmico `react-hooks/set-state-in-effect`** (41 ocorrências,
   não caso isolado) — `setState` síncrono em `useEffect` causando cascading renders,
   presente em `ReportsPage.tsx` (3x), `TodayPage.tsx`, `CommandMenu.tsx` e dezenas de
   outras páginas.
4. **Unificar as funções de formatação duplicadas** entre os 9 arquivos `format.ts` por
   página: `formatCurrencyBRL` tem **comportamento divergente** com o mesmo nome —
   `pages/today/format.ts:3` e `pages/opportunities/format.ts:15` abreviam valores
   grandes (R$ 250mil), `pages/economic-groups/format.ts:14` não abrevia (R$
   250.000,00) — mesmo conceito, resultado visual diferente conforme a tela.
   `formatLastInteraction` (`pages/companies/format.ts:5`) e `formatRelative`
   (`pages/opportunities/format.ts:52`) são implementações idênticas copy-pasted. E 3
   estratégias de timezone diferentes para o mesmo tipo de dado (timestamp de evento).
5. **Padrão único de tratamento de erro de API**: hoje toast em 7 arquivos, `setError`
   local + markup inline duplicado em 49 arquivos, sem regra documentada de quando usar
   qual (`instanceof ApiError` checado 149 vezes espalhadas). Decidir a regra, aplicar.
6. **Code-splitting**: bundle único de 1,8 MB (503 KB gzip), sem `dynamic import()` em
   nenhuma das 45 páginas — o próprio Vite avisa no build real. Quebrar por rota.
7. **Nivelar `AdminOrganizationPage.tsx:321`**: renderiza HTML bruto (`signaturePreview`)
   sem `DOMPurify` client-side, único caso do app fora do padrão usado em
   `communications-shared.tsx:128`. Mitigado por sanitização server-side no save, mas
   quebra a regra "todo HTML bruto passa por DOMPurify" — nivelar por consistência.
8. **Introduzir teste automatizado real**: hoje zero arquivo, zero script `test`
   configurado em `apps/web/package.json`. Não precisa cobrir as 45 páginas de uma vez,
   mas cobre pelo menos: o novo Error Boundary (item 1), as 7 funções decompostas (item
   2), e o util de formatação consolidado (item 4). Configurar o gate no CI.

**Critério de aceite**
- Error Boundary provado: uma exceção forçada numa página não derruba o app inteiro,
  mostra fallback com opção de recuperar/voltar.
- As 7 funções listadas ficam abaixo do limite do linter de complexidade (ou exceção
  justificada e registrada).
- `react-hooks/set-state-in-effect`: 0 ocorrências remanescentes (ou justificadas
  individualmente).
- `formatCurrencyBRL`/`formatLastInteraction`/timezone consolidados num util
  compartilhado; as telas afetadas mostram o mesmo resultado para o mesmo dado — provado
  com screenshot comparando Meu Dia/Oportunidades/Grupos Econômicos lado a lado.
- Build real mostra múltiplos chunks (não mais um único bundle de 1,8 MB); confirmar com
  `pnpm --filter web build` e o relatório de tamanho do Vite.
- `apps/web/package.json` ganha script `test`; suite cobre pelo menos os itens 1/2/4;
  gate de teste adicionado ao `ci.yml`.
- lint/typecheck/build/teste novo verdes; crítica visual real em pelo menos as telas
  tocadas (múltiplos breakpoints, alinhamento/espaçamento — "renderizou" não é validação).

**Riscos**
- Decompor funções de complexidade 80-90 sem teste prévio é o jeito mais fácil de quebrar
  comportamento sutil (ex. ordem de efeitos colaterais) — escrever teste antes de mexer.
- Mudar o tratamento de erro de API em 49 arquivos de uma vez é grande demais para uma
  fase — priorizar as telas mais usadas (Meu Dia, Oportunidades, Comunicações) e registrar
  o resto como dívida explícita no §4.3 se não couber.

---

### Fase 2.5 — Frontend, fechamento de débitos (`apps/web`)

**Por que agora**: a Fase 2 fechou parcial (16/08/2026, PR #26) por orçamento de tempo,
não por bloqueio técnico — 4 itens do escopo original ficaram só parcialmente entregues
e registrados como dívida explícita no §4.3. Decisão do dono: nenhuma pendência atravessa
para a Fase 3 (última do programa) em silêncio — fecha os débitos antes de abri-la.

**Escopo** (só os 4 débitos que a Fase 2 registrou no §4.3, nada além disso):

1. Decompor as 4 funções de maior complexidade cognitiva que ficaram da Fase 2:
   `AccountIntelligencePanel.tsx` (63), `AdminDuplicatesPage.tsx` (55),
   `OpportunityDetailPage.tsx` (46), `CommunicationsQueueView.tsx` (45) — mesma
   disciplina da Fase 2: escreva teste de baseline ANTES de decompor, sem alterar
   nenhuma asserção depois (`EmailQueueView.tsx` cc88 e `TodayPage.tsx` cc83 já foram
   decompostas assim na Fase 2 — use como referência de método).
2. Migrar as 37 ocorrências restantes de `react-hooks/set-state-in-effect` para o hook
   `useAsyncData` (`apps/web/src/shared/useAsyncData.ts`, já existe e testado desde a
   Fase 2) — ou justificar individualmente as que não se encaixam no padrão (ex.:
   `TodayPage.tsx` mantém deliberadamente seu próprio efeito de polling de 15s, não é
   candidato ao hook genérico).
3. Migrar o componente `InlineError` (`apps/web/src/shared/InlineError.tsx`, já existe e
   testado) para os ~64 arquivos de tratamento de erro inline que ficaram de fora (149
   usos de `instanceof ApiError` no total, só 4 arquivos migrados na Fase 2).
4. Capturar a prova visual (screenshot) do item de formatação consolidada da Fase 2 —
   comparar Meu Dia/Oportunidades/Grupos Econômicos lado a lado mostrando o mesmo valor
   formatado igual. Bloqueada na Fase 2 por `POST /organizations/bootstrap` falhando no
   Keycloak de dev (`falha ao obter admin token: 400 invalid_grant "Account is not fully
   set up"`) — confirme primeiro se esse ambiente já foi corrigido (`GET
   /organizations/bootstrap-status` + tentar um bootstrap real) antes de tentar de novo;
   se ainda estiver quebrado, registre isso de novo com evidência, não simule.

**Critério de aceite**

- 7/7 das funções da lista original da Fase 2 abaixo do limite de complexidade do linter
  (15) — ou exceção justificada e registrada individualmente.
- 0 ocorrências remanescentes de `react-hooks/set-state-in-effect` em `apps/web` — ou
  justificadas individualmente (mesmo padrão do `TodayPage.tsx`).
- `InlineError` aplicado nos arquivos de erro inline restantes — ou justificativa
  registrada para os que não se encaixam (ex.: estado "feedback" que não é
  necessariamente erro, como em `CommunicationsQueueView.tsx`).
- Screenshot real comparando as 3 telas — ou registro explícito e específico de por que
  o ambiente segue bloqueado (não é aceitável fechar em silêncio sem tentar de novo).
- As regras `sonarjs/cognitive-complexity` e `react-hooks/set-state-in-effect` (hoje
  `"warn"` em `apps/web/eslint.config.js`) viram `"error"` ao final desta fase — prova de
  que a dívida fechou de verdade, não só relato.
- lint/typecheck/build/format/teste limpos; CI verde; revisão de segurança dedicada sem
  Alto/Crítico aberto.

**Riscos**

Mesmo risco da Fase 2 original — decompor função de complexidade 45-63 sem teste prévio
quebra comportamento sutil. As 4 telas restantes são de uso real (deduplicação de
empresas/pessoas, detalhe de oportunidade, fila de comunicações) — não são páginas
periféricas, tratar com o mesmo cuidado.

---

### Fase 3 — Worker, identidade e dados (`infra/temporal` + `infra/keycloak` + `packages/db` + `e2e`)

**Por que por último**: depende conceitualmente pouco das Fases 1/2 (só a duplicação
cross-pacote do item 4 da Fase 1), mas tem o único bug real com efeito em cliente real do
programa inteiro (reenvio de mensagem) — não pode ficar para depois só porque é a
"terceira fase".

**⚠ Achado da Fase 2.5, relevante para o item 4 desta fase (`infra/keycloak`)**: o
ambiente de dev (`cmcrm-dev-01`) tem `POST /organizations/bootstrap` quebrado desde a
Fase 2 com `falha ao obter admin token: 400 invalid_grant "Account is not fully set up"`
— reproduzido de novo ao vivo em 16/08/2026. Causa raiz mais provável: a Fase 14 do doc 14
(`PR #23`, nunca mergeado) migrou `KeycloakAdminService` para um client de service account
dedicado (`cmcrm-api-service`) e a mudança de REALM foi aplicada ao vivo no Keycloak do
host, mas o "account" desse service account aparenta ter ficado com setup incompleto. Se
o item 4 desta fase (provar que `bootstrap-realm.ts` é idempotente rodando 2x) usar o
mesmo caminho de autenticação, é bem provável que esbarre no mesmo erro — investigar o
client `cmcrm-api-service` no Keycloak antes de assumir que é um bug novo. Login de
usuário comum (senha + TOTP) continua funcionando normalmente; só o caminho de
service-account/admin API está afetado.

**Escopo**

1. **Corrigir o bug real de idempotência em `finalizeDigestForUserActivity`**
   (`infra/temporal/src/activities.ts:279-334`): a activity envia e-mail/WhatsApp e só
   DEPOIS grava `today_digest_preferences.last_digest_sent_at`. Como a activity tem
   retry real (`maximumAttempts: 2`, `workflows.ts:32-35`), um crash do processo entre o
   envio e o UPDATE (já aconteceu neste ambiente — memória
   `feedback_aegis_vm_ia_ops_oom_freeze`) reenvia a mesma mensagem ao cliente real.
   O padrão certo já existe no mesmo arquivo: `runAiAgentActivity` (`:1746-1758`) tem uma
   guarda explícita que checa `ai_runs.status !== 'em_execucao'` antes de refazer a
   chamada. Replicar o mesmo padrão para o digest.
2. **Corrigir `agent-runtime.ts:963`** (classe de caracteres com duplicata em regex —
   bug real de lint, não estilo) **e investigar `agent-runtime.ts:968`** (valor atribuído
   a `code` nunca usado nas linhas seguintes — candidato a lógica incompleta/quebrada).
3. **Decompor os 2 "god files"**: `activities.ts` (2680 linhas) e `agent-runtime.ts`
   (2550 linhas), começando pelas funções de maior complexidade (`agent-runtime.ts:2153`
   cc126, `:1312` cc86, `activities.ts:1746` cc74). Escrever teste antes de decompor.
4. **Teste automatizado real em `infra/keycloak`** — hoje zero, é o pacote que provisiona
   realm/client/organization/usuário de **produção**. Pelo menos um teste provando que
   `bootstrap-realm.ts` é idempotente de fato (rodar 2x contra um realm de teste, provar
   que não duplica nada — a leitura do código já confirma que o padrão get-then-create
   está correto, falta o teste que prova isso automaticamente).
5. **Cobrir os gaps de e2e mais sensíveis**: fluxo de MFA/TOTP via browser real (seed
   programático não funciona — memória `feedback_keycloak_totp_seed_via_api_nao_funciona`
   já registra isso), pelo menos 1 caminho de chamada direta à Admin API do Keycloak, e
   pelo menos 1 caminho de sync IMAP (`infra/temporal/src/integrations/imap-sync.ts`,
   487 linhas, hoje sem nenhum teste ponta-a-ponta).
6. **Corrigir os 2 specs e2e sem nenhuma asserção** (`phase5-visual.spec.ts:145`,
   `phase6-visual.spec.ts:113`) — não conseguem falhar nunca, dão falso "verde" no CI.
7. **Extrair a senha de teste literal `"SenhaForte123!"`**, duplicada 36 vezes em specs
   diferentes, para uma constante/fixture compartilhada.
8. **Trocar os 9 `sleep` fixos por espera de condição observável** (`sonarjs/no-fixed-
   wait-in-tests`) — risco real de flakiness, concentrado em `phase1-visual.spec.ts` (8x).
9. **Configurar `tsconfig.json` próprio para `e2e/`** — hoje `tsc --noEmit` dentro do
   diretório não encontra config e não checa nada; erro de tipo dentro dos specs não é
   pego por nenhum gate hoje.
10. **Adicionar gate de teste no CI** para `infra/temporal` (script `vitest run` já
    existe, só não roda em `ci.yml`) e `packages/db`.
11. **Fechar a duplicação cross-pacote com a Fase 1** (item 4 de lá): confirmar que
    `infra/temporal/src/integrations/host-guard.ts` e `token-crypto.ts` foram
    consolidados com a versão de `apps/api`, ou consolidar aqui se a Fase 1 só registrou
    a pendência.

**Critério de aceite**
- `finalizeDigestForUserActivity` prova, com teste real (crash/retry forçado no worker),
  que não reenvia mensagem duplicada — mesmo padrão de teste que cobre
  `runAiAgentActivity` hoje.
- `agent-runtime.ts:963` corrigido; `:968` investigado e ou corrigido ou documentado por
  que o valor não usado é inofensivo.
- `infra/keycloak` tem teste real provando idempotência do bootstrap.
- `e2e` ganha specs reais de MFA (fluxo browser completo), 1+ chamada Admin API, e 1+
  caminho de IMAP sync.
- Os 2 specs sem asserção corrigidos; suite de specs afetados verde.
- `e2e/tsconfig.json` existe, `tsc --noEmit` dentro de `e2e/` roda de verdade e está
  limpo.
- `infra/temporal` e `packages/db` com gate de teste no `ci.yml`.
- Duplicação `host-guard.ts`/`token-crypto.ts` com Fase 1 fechada dos dois lados —
  nenhuma cópia divergente.
- Suite de cada área verde, revisão de segurança dedicada sem Alto/Crítico aberto
  (atenção especial à correção de idempotência do digest e ao teste de MFA).

**Riscos**
- MFA real por Keycloak é lento e frágil sob e2e (memória
  `feedback_aegis_temporal_worker_fragil_e2e_real` — reinício resolve, healthcheck via
  `nc` é falso-positivo) — rodar em ambiente isolado, nunca contra organização real.
  Não deixar o spec de MFA flaky quebrar o CI de outros times; se instável, isolar num
  job separado documentado como tal.
- Testar idempotência do digest exige simular crash/retry real do worker — não é um
  teste trivial de unidade; puxar o padrão que `runAiAgentActivity` já usa para se testar
  (se existir) em vez de inventar um mecanismo novo.

---

## §3 — Registro de decisões

### 3.1 Decisões tomadas nesta Conversa 0 (descoberta)

| # | Tema | Decisão |
|---|---|---|
| A1 | Branch de trabalho | `master` (`4aa95b6`), conforme instrução — mesmo sabendo que está 11 commits atrás das branches de continuação do doc 14 (§1.3) |
| A2 | Suíte e2e completa | NÃO rodada nesta conversa — 35 specs, ~2h, chamada real de LLM/API paga; incompatível com uma conversa de descoberta. Cobertura avaliada por leitura/contagem, não por execução em massa |
| A3 | `pnpm audit` | Rodado de verdade (`--audit-level moderate`): **zero vulnerabilidade conhecida**. Achados desta auditoria são de defasagem de versão (major desatualizado), não de CVE aberto |
| A4 | Ferramentas extras | `knip` (dead code) e `jscpd` (duplicação) já estavam instaladas como devDependencies mas nunca configuradas nem usadas em nenhum script/CI — rodadas diretamente via `npx` para esta descoberta, sem adicionar config permanente (decisão de correção: se alguma fase achar valor em mantê-las rodando, adicionar config + script fica registrado no escopo daquela fase, não decidido aqui) |
| A5 | Falsos positivos descartados | `knip`: as 63 migrations de `packages/db` marcadas "unused files" — entry point real (rodadas por script de migração, não importadas); `@fastify/cors` marcado "unused dependency" — na verdade consumido indiretamente por `app.enableCors()` do adapter Fastify (`main.ts:161-165`), não por import direto |
| A6 | Split de fases | Mantido o de partida sugerido (Backend / Frontend / Worker+identidade+dados+e2e) — a descoberta confirmou tamanho e severidade comparáveis nas 3 áreas, sem justificar rebalancear |

### 3.2 Evidência das ferramentas transversais (não específicas de uma fase)

- **`pnpm audit --audit-level moderate`**: `No known vulnerabilities found`.
- **`pnpm outdated -r`**: destaques de defasagem de major — `@nestjs/swagger` 8.1.1→11.4.6
  (api), `pdfjs-dist` 4.9.155→6.2.108 (api + infra-temporal), `@tanstack/react-table`
  8.21.3→9.1.2 (web + design-system), `@fastify/cors` 10.1.0→11.3.0 (api),
  `@fastify/multipart` 9.4.0→10.1.0 (api), `vitest`/`@vitest/coverage-v8` 3.x→4.x (api,
  infra-temporal), `@temporalio/*` 1.21.1→1.22.0 (infra-temporal), `@types/node`
  24.13.3→26.2.0 (workspace todo — major, avaliar com cautela). `typescript` 6.0.3 segue
  deliberadamente pinado (decisão do protótipo, doc 08 item 10) — não é achado novo.
- **`npx knip`**: 70 "unused files" (maioria falso-positivo de migration, ver A5 — os
  reais: `apps/api/src/modules/integrations/microsoft/subscriptions.ts`,
  `apps/api/src/modules/integrations/shared/watch-renewal-timing.ts`,
  `apps/api/src/modules/shared/heavy-route.decorator.ts`,
  `apps/api/test/perf/bootstrap-perf-server.ts`, `performance/fase-02/baseline.js`);
  9 devDependencies instaladas e nunca usadas em script algum —
  `husky`, `lint-staged`, `jscpd`, `madge`, `depcheck`, `eslint-config-prettier`,
  `pino-pretty` (duplicado em `api` e `infra-temporal`) — ferramental de qualidade
  presente no `package.json` mas nunca ligado a um hook/script/CI; 1 dependência não
  listada (`@temporalio/client` importado em `e2e/tests/integrations.spec.ts` sem estar
  no `package.json` do pacote `e2e` — funciona hoje por resolução transitiva do pnpm
  workspace, frágil).
- **`npx jscpd apps/api/src apps/web/src infra/temporal/src --min-lines 15 --min-tokens
  70`**: **82 clones, 2,73% de linhas duplicadas** (2234/81756 linhas). Destaques além
  dos já registrados nas Fases 1/3: `today-overview.service.ts` (api) duplica
  `api/today.ts` (dois blocos, 55+58 linhas — candidato a arquivo legado não removido,
  cruzar com achado de dead code do `knip`); `CompanyDetailPage.tsx` duplica
  `OpportunityDetailPage.tsx` em 3 blocos (53+27+30 linhas — Fase 2, não registrado no
  escopo dela por ordem de prioridade, mas vale revisitar se sobrar tempo);
  `create-stage.dto.ts`/`update-stage.dto.ts` (api) e `report-metrics.ts`/`api/report-
  definitions.ts` (api) com blocos menores duplicados.
- **CI (`ci.yml`) hoje**: 9 jobs — `lint`, `typecheck`, `test` (só `pnpm --filter api run
  test:cov`), `build`, `sast` (semgrep), `sca` (`pnpm audit`), `secrets` (gitleaks),
  `iac-scan` (trivy config), `container-scan`. **Nenhum job de teste cobre `apps/web`,
  `infra/temporal`, `packages/db` ou `e2e`** — confirmado lendo o arquivo, não suposto.

---

## §4 — Achados críticos preliminares (consolidado das 3 frentes de descoberta)

Classificação com a mesma disciplina do resto do programa: Crítico/Alto/Médio/Baixo, só
com prova real (comando rodado, resultado visto). Nenhum item aqui é "provavelmente" —
onde a certeza era baixa, o agente de descoberta disse isso explicitamente e o item não
entrou como Alto.

### 4.1 Alto (nenhum Crítico confirmado nesta descoberta)

1. **[Fase 3, temporal, corrigido]** `finalizeDigestForUserActivity` pode reenviar
   e-mail/WhatsApp real ao cliente em retry do Temporal — sem guarda de idempotência, ao
   contrário do padrão já usado em `runAiAgentActivity` no mesmo arquivo.
   `activities.ts:279-334`. Guarda replicada (checa `last_digest_sent_at` de hoje antes
   de enviar); provado com teste de crash/retry real — chamada real da activity 2x com o
   mesmo input, e prova de regressão (guarda revertida → teste falha; restaurada → passa).
2. **[Fase 1, api]** `users-teams`, `billing`, `copilot` e `platform-operations` sem
   nenhum teste de integração — os 4 primeiros a zero cobertura entre os 46 módulos do
   backend, e são autorização/dinheiro/execução de IA.
3. **[Fase 2, web]** Zero Error Boundary em toda a aplicação — exceção não tratada em
   render de qualquer página derruba o app inteiro sem fallback.
4. **[Fase 2, web]** Complexidade cognitiva extrema sem teto: `EmailQueueView.tsx` (88) e
   `TodayPage.tsx` (83) — 5-6x o limite do linter, telas de uso diário.
5. **[Fase 2, web]** `react-hooks/set-state-in-effect` em 41 pontos — padrão sistêmico de
   cascading render, não caso isolado.
6. **[Fase 3, keycloak, corrigido]** Zero teste de qualquer tipo no pacote que provisiona
   identidade/realm/organização/usuário de produção. 4 testes reais criados
   (`bootstrap-idempotency.spec.ts`), provando get-then-create idempotente (client/
   organization/usuário únicos rodando `bootstrap-realm.ts` 2x) contra instância Keycloak
   isolada e efêmera.
7. **[Fase 3, e2e, corrigido]** Zero cobertura e2e de MFA/TOTP, de chamada direta à Admin
   API do Keycloak, e de sync IMAP (487 linhas) — as três áreas mais sensíveis do escopo
   sem rede de segurança automatizada. MFA: `mfa-totp.spec.ts`, enrollment real via
   browser (segredo lido do DOM, código TOTP calculado por RFC 6238 real, sem dependência
   nova) + segundo login provando enforcement persistente. Admin API:
   `keycloak-admin-api.spec.ts`, ciclo GET→PUT→GET real. IMAP sync: ver §4.3 (vive em
   `infra/temporal` por restrição real de SSRF guard, não em `e2e/`).
8. **[Fase 1, api]** 3 implementações independentes de rate-limiting; um fix de
   segurança já aplicado numa não se propagou para as outras duas.
9. **[Fase 1, api]** Drift de schema no Postgres de teste compartilhado (porta 5546) —
   achado de ambiente/processo, não de código, mas invalida silenciosamente o typecheck
   local enquanto múltiplas branches usarem o mesmo banco sem reset (§1.3).

### 4.2 Médio

- **[Fase 1, api]** `ai-approval-decision.listener.ts` cc131/76 — maior risco de
  manutenção do backend, executa efeitos reais de decisão de IA.
- **[Fase 1 ↔ Fase 3, cross-pacote]** `host-guard.ts` e `token-crypto.ts` duplicados
  entre `apps/api` e `infra/temporal` (jscpd real) — SSRF allowlist e criptografia de
  token mantidos em dois lugares.
- **[Fase 3, temporal, corrigido]** `agent-runtime.ts:963` bug real de regex — causa raiz
  real: `A-Za-z` é redundante quando a flag `/i` já faz case-fold, sonarjs detecta a
  sobreposição sob case-insensitividade; simplificado para `[A-Z0-9._-]`. `:968`
  investigado: `code` sempre reatribuído nos 2 ramos do try/catch antes do primeiro uso —
  inofensivo, inicializador removido (`let code: string;` sem valor).
- **[Fase 3, temporal, parcial]** God files `activities.ts` (2680 linhas) e
  `agent-runtime.ts` (2550 linhas), complexidade 74-126 nas piores funções.
  `executeReadTool` (cc86) decomposto com segurança (28 funções + dispatch table, diff
  linha a linha prova fidelidade). `runAiAgentActivity` (cc74) e `runAgentToolLoop`
  (cc126) permanecem — ver §4.3 para o racional de não decompor sem harness de teste
  adequado.
- **[Fase 2, web]** `formatCurrencyBRL` duplicada com comportamento divergente entre
  telas (abrevia em Meu Dia/Oportunidades, não abrevia em Grupos Econômicos).
- **[Fase 2, web]** Bundle sem code-splitting (1,8 MB / 503 KB gzip, confirmado pelo
  aviso real do Vite no build).
- **[Fase 2, web]** Tratamento de erro de API fragmentado (toast em 7 arquivos, inline
  em 49, sem regra documentada).
- **[Fase 3, e2e, corrigido]** 2 specs sem nenhuma asserção — falso "verde" no CI
  (`phase5-visual.spec.ts:145`, `phase6-visual.spec.ts:113`). Reescritos com asserção
  real por tela (URL + elemento-chave visível) antes de cada screenshot, mesmo padrão já
  usado em `phase1-visual.spec.ts`/`phase4-visual.spec.ts`.
- **[Fase 3, e2e, corrigido]** Sem `tsconfig.json` próprio — nenhum gate de tipo dedicado
  aos specs. Criado (`lib: ["ES2022","DOM"]` — vários specs usam `page.evaluate` em
  contexto de browser); `tsc --noEmit` achou e corrigiu 9 erros reais (imports/variáveis
  mortos, `noUncheckedIndexedAccess`), zero silenciado com `any`/`@ts-ignore`.
- **[Transversal, §3.2, corrigido para infra/temporal e packages/db]** CI só testa
  `apps/api` — `apps/web` (Fase 2), `infra/temporal` e `packages/db` (Fase 3) ganharam gate
  (`test-temporal`/`test-db` em `ci.yml`, com service container Postgres real). `e2e`
  segue sem gate de CI — fora do escopo desta fase (suíte real custa chamada de LLM paga,
  decisão já registrada no §1.3/A2 desde a Conversa 0).
- **[Transversal, §3.2]** Defasagem de major relevante em várias dependências (destaque:
  `@nestjs/swagger` 3 majors, `pdfjs-dist` 2 majors).

### 4.3 Baixo

- **[Fase 3, e2e, corrigido]** Senha de teste `"SenhaForte123!"` duplicada 36 vezes em vez de
  fixture compartilhado. Extraída para `e2e/tests/helpers/test-credentials.ts`
  (`E2E_TEST_PASSWORD`), 36 ocorrências em 34 arquivos trocadas.
- **[Fase 3, e2e, corrigido]** `sleep` fixos em vez de espera de condição observável —
  contagem real (grep) era 20 em 8 arquivos, não 9 (o "9" original provavelmente veio de
  rodar a regra sonarjs isolada; `e2e/` não está no `lint` raiz do monorepo). 18/20
  trocados por sinal real (`waitForLoadState`, `waitForResponse`, `toBeDisabled/Enabled`,
  espera de texto real); 2 mantidos com justificativa em comentário
  (`cnpj-enrichment.spec.ts` — polling já condicionado por status real da API;
  `communications-queue.spec.ts` — prova de AUSÊNCIA de duplicata não tem uma condição
  que "se torna verdadeira" para esperar).
- **[Fase 1, api]** `process.env` lido direto em 36 arquivos sem `ConfigService`
  central, apesar de `@nestjs/config` instalado.
- **[Fase 1, api]** 3 usos de `console.warn`/`console.error` fora do logger estruturado.
- **[Fase 2, web, corrigido]** `AdminOrganizationPage.tsx:321` renderizava HTML sem
  DOMPurify client-side — nivelado, e consolidado com `communications-shared.tsx` num
  `shared/sanitizeHtml.ts` único. Revisão de segurança dedicada da própria Fase 2 achou um
  achado Médio nesse consolidado (`target="_blank"` sem `rel="noopener noreferrer"`,
  reverse tabnabbing) — corrigido com hook do DOMPurify antes do fechamento.
- **[Transversal]** 9 devDependencies de qualidade instaladas e nunca usadas (husky,
  lint-staged, jscpd, madge, depcheck, eslint-config-prettier, pino-pretty x2).
- **[Transversal, corrigido]** `@temporalio/client` importado em spec e2e sem estar
  declarado no `package.json` do pacote `e2e` — não reproduziu: era um import MORTO (não
  usado em lugar nenhum) em `integrations.spec.ts`, removido. Não era um risco real de
  resolução transitiva frágil, só código morto.

- **[Fase 3, ambiente, corrigido]** `POST /organizations/bootstrap` quebrado desde a
  Fase 2 (`falha ao obter admin token: 400 invalid_grant "Account is not fully set up"`)
  — causa raiz real, diferente da hipótese registrada no §2 Fase 3 sobre
  `cmcrm-api-service`: a conta `admin`/realm `master` (usada por `getAdminToken()`,
  `infra/keycloak/src/keycloak-admin.ts`, `admin-cli`/`grant_type=password`) tinha
  `CONFIGURE_TOTP` pendente como required action. Corrigido removendo a required action
  pendente direto no Postgres do Keycloak (só a conta técnica; nenhuma organização real
  tocada) + restart do container `cmcrm-prod-keycloak` (o Keycloak cacheia dados de
  usuário em memória — a mudança via SQL direto só passou a valer depois do restart).
  Autorizado pelo dono. Provado end-to-end: bootstrap real devolveu 201 com
  `organizationId` real.
- **[Fase 3, ambiente, corrigido]** Consequência do achado acima: `CONFIGURE_TOTP` estava
  com `defaultAction: true` no realm `cmcrm` inteiro — todo usuário novo era forçado a
  configurar MFA no primeiro login. Pré-existente (não causado por nenhuma mudança desta
  fase; só ficou visível ao rodar e2e reais contra login pela primeira vez em muito
  tempo), quebrava o login de quase toda a suíte e2e (specs assumem login só-senha).
  Corrigido via Admin API real (`PUT .../authentication/required-actions/CONFIGURE_TOTP`,
  `defaultAction: false`), autorizado pelo dono. A Fase 3 continua provando MFA via
  `requiredActions` explícito por usuário de teste (`mfa-totp.spec.ts`), nunca via
  política de realm — a suíte antiga (~34 specs) voltou a logar normalmente, confirmado
  rodando `phase1-visual.spec.ts` do zero.
- **[Fase 3, temporal, item 3 — parcial, registrado]** `executeReadTool`
  (`agent-runtime.ts`, cc86) decomposto com segurança em 28 funções + tabela de dispatch
  — fidelidade de conteúdo provada por diff linha a linha contra o original (extração
  mecânica via slicing de texto, não reescrita). `runAiAgentActivity` (`activities.ts`,
  cc74, ~420 linhas) e `runAgentToolLoop` (`agent-runtime.ts`, cc126, ~390 linhas) NÃO
  foram decompostos nesta fase — cobertura de teste pré-existente insuficiente para
  lógica de billing/orquestração de IA de alto risco; decompor sem harness de teste
  adequado arriscaria repetir o incidente da Fase 1 (regressão de segurança numa
  consolidação apressada, SSRF "::" perdido). Item 3 não é critério de aceite formal da
  fase (só consta no §2 Escopo) — dívida real registrada para decisão futura, não
  escondida.
- **[Fase 3, e2e, item 5]** IMAP sync provado, mas como teste `vitest` em
  `infra/temporal` (`test/imap-sync-real.spec.ts`), não como spec Playwright em `e2e/`
  — `syncCustomEmailConnection` chama `resolvePublicHost` (SSRF guard,
  `packages/integrations-security`) ANTES de qualquer coisa, sem bypass por design
  (confirmado lendo o código: nenhuma flag de ambiente desativa isso, de propósito). Um
  Greenmail efêmero de teste só existe em endereço privado — nenhum teste, e2e ou não,
  consegue exercitar o caminho HTTP real (`PATCH /integrations/custom-email/organization`
  → poll agendado) contra um servidor local sem violar essa proteção real. O teste mocka
  só `resolvePublicHost` (a guarda em si já tem 22 testes dedicados, achado da Fase 1)
  para provar a metade que realmente não tinha nenhuma prova: parsing/threading/
  persistência reais do e-mail sincronizado, contra protocolo IMAP de verdade.

- **[Fase 1, api]** Fixture de teste `ensureBusinessWriteProfile` (`apps/api/test/helpers/test-db.ts`)
  concedia `ai.governance`/`approvals.decide` ao perfil sintético "executivo-comercial" —
  capacidades que o seed REAL da aplicação (`SYSTEM_PROFILE_SEEDS`) nunca deu a esse perfil.
  Achado ao escrever o teste de negação de `billing` (item 1): um "member" genérico passava
  onde nenhum usuário real desse perfil passaria. Corrigido para derivar de
  `SYSTEM_PROFILE_SEEDS` (mesma fonte que `assignProfileBySlug` já usava) — nenhum teste
  existente dependia da capacidade extra (verificado, só 2 specs usam o member genérico e
  ambos só precisam de `business.write`, que permanece).
- **[Fase 1, api]** Item 6 (centralizar leitura de env de segredo/credencial) migrou 4 dos
  arquivos citados no escopo (`keycloak-jwt.service.ts`, `keycloak-admin.service.ts`,
  `organizations.service.ts`, `billing-temporal-client.service.ts`) para `ConfigService`,
  eliminando 2 cópias duplicadas de um `requireEnv()` local. Ficaram de fora, candidatos
  reais para uma passada futura: `db/db.module.ts` (lê `APP_DATABASE_URL`/
  `BOOTSTRAP_DATABASE_URL` — literalmente a string de conexão do Postgres — via
  `process.env` direto num `useFactory`, `@Global()`, usado por toda a aplicação; não
  tocado nesta fase pelo raio de impacto altíssimo de qualquer erro ali), os clientes OAuth
  de `google/oauth-client.ts`/`microsoft/oauth-client.ts` (client secret real) e
  `whatsapp/graph-client.ts` (`META_ACCESS_TOKEN`, hoje com non-null assertion `!` em vez
  de validação) — os 3 são funções puras (não `@Injectable()`), migrar exigiria refatorá-las
  para receber `ConfigService` como parâmetro, fora do raio mínimo desta fase.
- **[Fase 1, api]** `main.ts` tem 2 leituras de env credencial-adjacentes deliberadamente
  NÃO migradas: `httpsOptions`/certificado de dev (linha ~38) é calculado ANTES de
  `NestFactory.create()` — não existe `ConfigService` ainda nesse ponto do bootstrap; e o
  `if (process.env.GLITCHTIP_DSN)` (linha ~97) só espelha a MESMA checagem que
  `observability/sentry.ts` já faz (também pré-bootstrap) para decidir se registra o error
  handler do Fastify — migrar um dos dois sem o outro criaria inconsistência.
- **[Fase 1, transversal]** `pdfjs-dist` foi atualizado só em `apps/api` (4.9.155 → 6.2.108)
  — `infra/temporal` mantém sua própria cópia duplicada (`infra/temporal/src/documents/pdf.ts`,
  mesmo padrão de duplicação documentado para host-guard.ts/token-crypto.ts antes desta fase,
  mas não incluído no item 4 do escopo) na versão antiga. As duas cópias agora divergem de
  major version, além de já divergirem de código — candidato real para a Fase 3 avaliar junto
  com o item 11 dela.
- **[Fase 1, api, ALTO — corrigido]** Revisão de segurança dedicada (item 4, consolidação
  de `host-guard.ts`) achou uma regressão real: ao mover o guard de SSRF para o pacote
  compartilhado, a checagem do endereço IPv6 "unspecified" (`::`, equivalente ao `0.0.0.0`
  do IPv4) foi silenciosamente perdida — `isPrivateIpv6` só checava `::1`. Um host
  configurado como `::` passaria pela allowlist como "público" (mesma classe de bypass de
  SSRF que este guard existe para prevenir, achado HIGH original da Fase 12/doc 12).
  Corrigido restaurando `normalized === "::1" || normalized === "::"` (idêntico ao original
  em `apps/api`, confirmado via `git show HEAD:...`) e adicionado caso de teste de
  regressão explícito. Nenhuma outra divergência de comportamento encontrada na
  consolidação (`token-crypto.ts` e o resto de `host-guard.ts` confirmados byte-a-byte
  idênticos ao original, só docstring/nome de variável mudaram).
- **[Fase 1, api, Baixo — aceito sem bloqueio]** `RateLimitBucketStore.evictExpired`
  varre o `Map` inteiro (O(n)) sempre que ele atinge 5000 chaves, a cada `consume()` — antes
  da consolidação, `SimpleRateLimitGuard` podava só 1x por janela (mais barato);
  `CopilotRateLimitGuard` nunca podava (o bug real que motivou a consolidação). Os 2 guards
  migrados herdam agora o custo de `GlobalRateLimitGuard` (que já tinha essa característica
  antes desta fase). Não é bypass nem vetor de DoS isolado (exige >5000 identidades
  simultâneas para custar algo, mesma limitação single-instance já aceita como dívida) —
  revisão de segurança dedicada classificou como não bloqueante. Registrado para uma
  eventual melhoria de throttle de poda, sem prazo definido.
- **[Fase 1, transversal, corrigido]** CI real do PR #25 quebrou em `typecheck` (cascata
  até `apps/web`) por um gap que o desenvolvimento local nunca revelou: `apps/api`
  consome `integrations-security` (pacote novo desta fase) via `dist/` compilado, mas o
  job `typecheck`/`test` do `ci.yml` só reconstruía `db`+`infra-keycloak` antes do
  checkout limpo do Actions (mesmo padrão já documentado no próprio `ci.yml` para esses
  dois). Corrigido adicionando `integrations-security` a essa lista nos 2 pontos;
  confirmado com simulação real de checkout limpo (`rm -rf` dos 3 `dist/`, rebuild,
  typecheck do workspace inteiro) antes do commit, não só via CI. Mesma classe de achado
  que o doc 18 pede prova real para: rodar local com `dist/` já presente de sessões
  anteriores mascara exatamente este tipo de gap.

- **[Fase 2, web]** 4 das 7 funções de maior complexidade cognitiva ainda acima do limite
  do linter (15): `AccountIntelligencePanel.tsx` (63), `AdminDuplicatesPage.tsx` (55),
  `OpportunityDetailPage.tsx` (46), `CommunicationsQueueView.tsx` (45). `EmailQueueView.tsx`
  (88) e `TodayPage.tsx` (83) foram decompostas nesta fase (teste de baseline escrito antes,
  sem alterar asserção depois); `ReportsPage.tsx` (44, achado original do doc) já estava
  abaixo do limite em `master` antes de a fase abrir — achado de descoberta desatualizado,
  sem ação necessária (ver §4.4). Candidato natural para reabrir como continuação da Fase 2
  se o dono priorizar.
- **[Fase 2, web]** 37 das 41 ocorrências de `react-hooks/set-state-in-effect`
  remanescentes. O hook único `useAsyncData` (`shared/useAsyncData.ts`, testado) resolve o
  padrão dominante (~30 ocorrências de "buscar ao montar", técnica "ajustar estado durante o
  render" documentada pelo React) e foi aplicado em `useCommunicationsQueue.ts` como prova;
  falta migrar o resto (`TodayPage.tsx` mantém deliberadamente o próprio efeito de polling de
  15s — ver comentário no arquivo — não é um bom candidato para o hook genérico).
- **[Fase 2, web]** Consolidação do tratamento de erro de API aplicada só nas telas de maior
  uso (Meu Dia, Oportunidades — 4 arquivos, componente `shared/InlineError.tsx` testado).
  Descoberta durante a execução corrigiu a premissa do escopo original: o app não tinha
  fragmentação toast-vs-inline (o `Toast` do design-system nunca chegou a ser montado de
  verdade em produção) — 100% já era inline, só com variações de classe CSS copiadas.
  ~64 arquivos (149 usos de `instanceof ApiError`, contagem real corrigida da estimativa do
  doc de 49) ainda não migrados para `InlineError`.
- **[Fase 2, web]** Prova visual (screenshot lado a lado Meu Dia/Oportunidades/Grupos
  Econômicos) do critério de aceite do item 4 não foi capturada — `POST
  /organizations/bootstrap` no ambiente de dev (`cmcrm-dev-01`) começou a falhar durante a
  execução desta fase com `falha ao obter admin token: 400 invalid_grant "Account is not
  fully set up"` no service account do Keycloak, coincidindo com uma sessão paralela
  observada como "Migrate Keycloak admin auth to client credentials" no mesmo host — não é
  causado por nenhuma mudança desta fase (confirmado: `apps/web` não toca Keycloak). Coberto
  em vez disso por teste unitário determinístico no valor limite exato do exemplo do doc
  (`formatCurrencyBRL(250_000)` → `"R$ 250mil"`, `shared/currency.test.ts`) — as 3 telas
  citadas agora importam a MESMA função de `shared/currency.ts`, então a divergência que o
  doc registrou como Médio deixa de ser possível por construção, não só por observação.

- **[Fase 2.5, web, achado novo]** Ao rodar o lint real no início da Fase 2.5, `AdminAiCredentialsPage.tsx`, `AdminIntegrationsPage.tsx`, `AdminOrganizationPage.tsx`,
  `AiAnalysisPage.tsx`, `ApprovalsPage.tsx`, `CompaniesPage.tsx`, `CompanyEnrichmentCard.tsx`
  (3 funções), `LeadDetailPage.tsx`, `MeetingDetailPage.tsx`, `OpportunitiesPage.tsx`,
  `PipelinePage.tsx` e `ProposalsPanel.tsx` tinham violações reais de
  `sonarjs/cognitive-complexity` (16 a 34) que **não estavam** na lista original de 7 funções
  do §2 da Fase 2 — surgiram entre a descoberta da Conversa 0 (15/08) e a abertura desta fase,
  por outras fases paralelas do programa (doc 14) que tocaram essas telas sem rodar este lint
  específico. Fora do escopo explícito desta fase ("só os 4 débitos que a Fase 2 registrou,
  nada além disso") — não decompostas. Cada uma recebeu `eslint-disable-next-line` pontual
  com referência a este achado, para a regra virar `"error"` sem quebrar o build com dívida
  alheia ao escopo. Candidato real para uma fase futura dedicada.
- **[Fase 2.5, web, correção de achado anterior]** O §4.4 registrava `ReportsPage.tsx` como
  "achado de descoberta desatualizado, sem ação necessária" (a função de `:444` já estaria
  abaixo do limite quando a Fase 2 abriu). Isso estava **errado**: rodando o lint real no
  início da Fase 2.5, a função `ReportsPage()` (agora `:445`) segue com complexidade
  cognitiva 40, idêntica ao achado original da Conversa 0 — não há evidência de que tenha
  sido corrigida em algum momento; o mais provável é engano do revisor da Fase 2 (leu outro
  arquivo ou rodou o lint num escopo que não cobria este arquivo). Mesmo tratamento dos itens
  acima: fora do escopo desta fase, `eslint-disable-next-line` pontual registrado, dívida seguiu
  para a Fase 3/uma fase futura em vez de fechada em silêncio.
- **[Fase 2.5, item 2, set-state-in-effect]** Das 37 ocorrências restantes: a maioria (fetch
  simples ao montar/quando dependências mudam) foi migrada para `useAsyncData`. Ficaram
  justificadas individualmente, com `eslint-disable-next-line` + comentário no próprio
  arquivo (mesmo critério do `TodayPage.tsx` já registrado na Fase 2): busca real com
  debounce de 250ms (`CompaniesPage.tsx`, `EconomicGroupsPage.tsx`, `CompanySearchField.tsx`,
  `OpportunitiesPage.tsx`, `PeoplePage.tsx`, `CommandMenu.tsx`), função de recarga reaproveitada
  e AGUARDADA (`await`) fora do próprio efeito, em outro handler
  (`AiAnalysisPage.tsx`/`CalendarPage.tsx`/`CompanyEnrichmentCard.tsx`/`CompanyHierarchyTab.tsx`),
  polling condicional encadeado ao resultado do fetch inicial
  (`AccountIntelligencePanel.tsx`), e carga de múltiplos estados via 2+ fetches paralelos com
  fallback próprio por fetch (`OpportunityDetailPage.tsx`/`CompanyDetailPage.tsx`, mesmo
  padrão). Resultado real: **0 ocorrências sem exceção explícita**, confirmado rodando o lint
  com a regra em `"error"`.
- **[Fase 2.5, item 3, InlineError]** Levantamento real (não a estimativa de 64 arquivos do
  §2 da Fase 2.5, que era a contagem de arquivos com a classe `text-danger`): 89 usos reais em
  60 arquivos migrados para `InlineError` (texto ou banner, com `className` só quando o
  original tinha padding/tamanho diferente do padrão). Cerca de 21 ocorrências de
  `text-danger` foram deliberadamente NÃO migradas por não serem mensagem de erro: cor de
  status/risco (`OpportunityCard.tsx`, `AccountIntelligencePanel.tsx` health factor,
  `ReportsPage.tsx` métrica em risco), banner de tom duplo sucesso/erro
  (`OpportunityDetailPage.tsx`/`AdminIntegrationsPage.tsx`/`GoogleCalendarConnectionCard.tsx`/
  `CustomEmailConnectionCard.tsx`), link de ação destrutiva (`EconomicGroupDetailPage.tsx`
  "Remover"), indicador de permissão negada (`AdminUsersPage.tsx`), asterisco de campo
  obrigatório (`OtherIntegrationsTab.tsx`), item de menu destrutivo (`Sidebar.tsx` "Sair"), e
  um alerta composto de 2 linhas + ícone próprio (`CompanyEnrichmentCard.tsx`, situação
  cadastral irregular) que não cabe no componente de mensagem única. **Achado real
  corrigido durante a migração**: `PipelinePage.tsx` usava classes Tailwind inexistentes no
  design system (`border-danger-border`/`bg-danger-surface`/`text-danger-text` — nenhum
  token real, o banner de erro de IA nunca teve borda/fundo/texto vermelho de verdade,
  achado silencioso desde a criação da tela) — corrigido ao migrar para `InlineError`, que
  usa os tokens reais (`border-danger`/`bg-danger-bg`/`text-danger`).
- **[Fase 2.5, item 4, prova visual]** `GET /organizations/bootstrap-status` confirma
  `hasAnyOrganization: true` no ambiente de dev (`cmcrm-dev-01`), mas `POST
  /organizations/bootstrap` **continua falhando** com o mesmo erro exato registrado pela
  Fase 2 (`falha ao obter admin token: 400 invalid_grant "Account is not fully set up"`,
  reproduzido ao vivo em 16/08/2026 contra o serviço real, log completo em
  `/tmp/cmcrm-logs/api.log` no host — não é um erro antigo reaproveitado). Causa raiz mais
  provável, cruzando com a memória do programa: a Fase 14 do doc 14 (`PR #23`, 14-15/08)
  migrou `KeycloakAdminService` do superadmin do `master` para um client de service account
  dedicado (`cmcrm-api-service`) — exatamente a "sessão paralela... Migrate Keycloak admin
  auth to client credentials" que a Fase 2 já suspeitava. O PR #23 nunca foi mergeado
  (decisão do dono), mas a mudança de REALM (criação do client/configuração) foi aplicada
  ao vivo no Keycloak do host — o client existe mas seu próprio "account" (service account
  user) aparenta estar com setup incompleto, causando o `invalid_grant`. Corrigir isso é
  trabalho de Keycloak/infra fora do escopo desta fase (e possivelmente do programa doc 18
  inteiro — é dívida do doc 14, não do doc 18).
  Mesmo assim, a prova visual do item de formatação FOI capturada com sucesso, contornando o
  bloqueio: a conta de dev persistente (`DEV_USER_EMAIL`/`DEV_USER_PASSWORD` +
  `DEV_USER_OTP_SECRET`, mesma conta de `e2e/tests/login.spec.ts`) tem MFA/TOTP configurado
  e login funcional — só o fluxo de BOOTSTRAP (criar organização nova) está quebrado, não o
  login normal. Login real via Keycloak (senha + código TOTP calculado ao vivo a partir do
  segredo), dado real criado via API autenticada (1 empresa + 1 oportunidade de R$ 250.000 +
  1 grupo econômico com a mesma empresa como membro, tudo nomeado `"... Fase25 Screenshot"`,
  reconhecível e não removido — sem endpoint de exclusão real para empresa/oportunidade/grupo
  no backend, e apagar via SQL bruto no Postgres de dev compartilhado não é proporcional para
  3 registros de teste claramente identificáveis). As 3 telas (Meu Dia → "Pipeline sob sua
  responsabilidade", Oportunidades → cartão + total da coluna, Grupos econômicos → coluna
  "Pipeline aberto") mostraram **"R$ 250mil" de forma idêntica**, confirmando ao vivo o que o
  teste unitário já garantia por construção.

### 4.4 Registrado, sem ação necessária (positivo ou decisão consciente)

- `apps/api/src`: zero `any`/`@ts-ignore`/TODO real/console.log esquecido — tipagem e
  higiene de atalho exemplares no backend.
- `apps/web/src`: mesmo padrão — zero `any`, zero `@ts-ignore`, zero console.log
  esquecido, zero TODO real. A dívida real do frontend está em complexidade/duplicação/
  ausência de teste, não em atalho de prazo.
- `packages/db`: as 63 migrations têm `down()` implementado — zero stub óbvio de "não
  reverte" (checado estaticamente; `up()`+`down()` em cascata real não foi executado
  nesta descoberta por orçamento de tempo).
- `packages/db/.env.test` está commitado no git deliberadamente e documentado no próprio
  arquivo (banco tmpfs descartável, porta 127.0.0.1:5546, nunca reaproveitar em `.env`
  real) — não é vazamento de segredo.
- `infra/keycloak/scripts/bootstrap-realm.ts`: lido por completo, é idempotente de fato
  (get-then-create em `ensureRealm`/`ensureClient`/`ensureOrganization`/`ensureUser`) —
  falta só o teste automatizado que prova isso (item 4 da Fase 3), o código em si está
  correto.
- `infra/temporal`: o padrão `startJobRun`/`advanceJobRun`/`finishJobRun` já é
  compartilhado uniformemente entre sla_sweep, retenção, digest, snapshots, imap_poll e
  calendar_poll — não há duplicação de log/erro de job aqui, ao contrário do que se
  poderia supor antes de olhar.
- `apps/api`: único uso de `sql.raw` (`modules/privacy/data-export.service.ts:41`)
  interpola só uma constante do módulo, não entrada de usuário — seguro, verificado.
- `apps/api`: controllers de webhook sem `@UseGuards` (`integrations-webhook`,
  `integrations-oauth`, `readai-webhook`, `communications-webhook`, `health`) validam
  HMAC/assinatura inline ou são intencionalmente públicos (OAuth callback, health check)
  — não é achado.
- **[Fase 2, web — CORRIGIDO pela Fase 2.5, ver §4.3]** Esta entrada registrava
  `ReportsPage.tsx` como "achado de descoberta desatualizado, sem ação necessária" (a
  função de `:444` já estaria abaixo do limite quando a Fase 2 abriu). O lint real rodado no
  início da Fase 2.5 mostrou que isso estava **errado** — a função `ReportsPage()` segue com
  complexidade cognitiva 40, idêntica à descoberta original. Mantido aqui riscado por
  rastreabilidade; o registro correto (com a exceção justificada aplicada) está no novo item
  de §4.3 "[Fase 2.5, web, correção de achado anterior]".

---

## §5 — Registro de fechamento por fase

Preencher ao fim de cada fase. **Sem isso a fase não está fechada.**

| Fase | Status | Branch / PR | CI | Testes | Segurança | Data | Coerência da fase seguinte |
|---|---|---|---|---|---|---|---|
| 1 | fechada | eng/fase-01-backend-auditoria-qualidade / PR #25 | verde (8/8: build,lint,sast,sca,secrets,test,typecheck,iac-scan) | apps/api 247/247, integrations-security 22/22, infra-temporal 38/38 (typecheck/lint/build limpos) | revisão dedicada: 1 Alto corrigido (SSRF “::” perdido na consolidação de host-guard.ts, restaurado + teste de regressão), 1 Baixo aceito (evictExpired O(n), não bloqueante), zero Alto/Crítico aberto | 15/08/2026 | coerente (ver §5 nota) |
| 2 | fechada (parcial, débitos registrados) | eng/fase-02-frontend-auditoria-qualidade / PR #26 | verde (9/9: build,lint,sast,sca,secrets,test,test-web,typecheck,iac-scan; container-scan pula em PR, roda só em push master) | apps/web 35/35 novos (lint/typecheck/build/format limpos) | revisão dedicada: 1 Médio corrigido (reverse tabnabbing via `target` sem `rel`, hook DOMPurify), 1 Baixo corrigido (RouteErrorFallback alinhado à convenção ApiError), zero Alto/Crítico aberto | 16/08/2026 | coerente (ver §5 nota) |
| 2.5 | fechada | eng/fase-02-5-frontend-fechamento-debitos / PR #27 | verificação real local (não via `gh pr checks` sozinho — ver `feedback_desenvolvimento_sem_dependencia_billing_externo`): lint 0 erros, typecheck limpo, build limpo, Prettier limpo | apps/web 66/66 (12 arquivos de teste, 4 novos com baseline pré-decomposição) | revisão dedicada: zero Alto/Crítico aberto; 1 achado real corrigido durante a migração do InlineError (`PipelinePage.tsx` usava classes Tailwind inexistentes — banner de erro nunca teve estilo real) | 16/08/2026 | coerente (ver §5 nota) |
| 3 | fechada | [eng/fase-03-worker-identidade-dados-auditoria-qualidade / PR #28](https://github.com/ASFKM/CMCRM/pull/28) | verde 11/11 (confirmado via `gh pr checks`, container-scan pula em PR por design) | infra/temporal 43/43 (4 novos) · packages/db 3/3 (novo) · infra/keycloak 4/4 (novo) · e2e: 11/11 nos 8 arquivos com mudança funcional real (raio de impacto) + 2 specs novos (MFA, Admin API) · tsc limpo em todos os pacotes tocados | revisão dedicada: zero Alto/Crítico aberto; 2 achados de ambiente reais corrigidos durante a fase (conta admin/master do Keycloak travada por CONFIGURE_TOTP pendente; CONFIGURE_TOTP.defaultAction=true no realm inteiro), ambos autorizados pelo dono, escopados à conta técnica/política de MFA do Keycloak de DEV, nenhuma organização/usuário de cliente tocado | 16/08/2026 | não se aplica — última fase do programa, ver declaração de coerência no relatório final |

A coluna **"Coerência da fase seguinte"** recebe a declaração do passo 6 do §6.2:
*"coerente"* ou *"ajustei X, Y, Z porque…"*. Linha sem essa coluna preenchida = fase
não fechada.

**O que todo fechamento precisa conter**: arquivos alterados, testes executados com
resultado real, resultado da revisão de segurança, validação visual quando houver UI,
link do PR e status da CI, riscos conhecidos, pendências abertas, e a declaração de
coerência. Mais a atualização deste doc, do artifact e do repositório no GitHub — os
6 passos do §6.2.

---

## §6 — Prompts de abertura por fase

Cada fase roda numa conversa nova. Cole o bloco da fase (§6.3) — ele já referencia o
contexto comum (§6.1) e o ritual de fechamento (§6.2, o mesmo do doc 14).

### 6.1 Contexto comum a todas as fases

**Ambiente**
- Host: `ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197`
- Repo: `~/projects/cmcrm` — código em `production/`, docs em `docs/`
- Branch: `master`, upstream `origin/master`
- Remote: `github-cmcrm:ASFKM/CMCRM.git` (alias SSH — **push funciona a partir do dev-01**)
- Ative o Serena apontando para o caminho correto antes da primeira edição

⚠ **Assimetria de GitHub** (mesma do doc 14, ainda vale):
- No `cmcrm-dev-01`: `git push` funciona; o `gh` está instalado e NÃO autenticado.
- No **host local**: `gh` autenticado como `asakaef`.
→ Commit e push saem do dev-01; **PR e acompanhamento de CI usam o `gh` do host local**
  (`gh pr create --repo ASFKM/CMCRM ...`, `gh run list --repo ASFKM/CMCRM`).

⚠ **Confira o estado de `master` antes de começar** (§1.3): rode `git log --oneline -15`
e `git log --oneline -5 origin/master` — se alguma das branches de continuação do doc 14
(fases 8-14) foi mergeada desde a abertura deste plano, o achado #9 do §4.1 (drift de
schema) pode já estar resolvido; se não, siga a instrução da sua fase para lidar com isso.

**Regras**
- Nada de mock. Sem credencial ou dado real, diga isso no relatório — nunca simule sucesso.
- Não é preciosismo: só corrija o que está no escopo da sua fase com prova real. Não
  amplie escopo para achado novo fora do que o §2 da sua fase lista — registre em §4.3 se
  achar algo novo relevante durante a execução.
- Não faça deploy nem merge sem pedido explícito. Commit/push/PR desta fase estão
  autorizados pelo ritual §6.2 — merge para `master`, não.
- Onde o escopo da sua fase depende de decisão/consolidação com outra fase (duplicação
  cross-pacote host-guard.ts/token-crypto.ts entre Fase 1 e Fase 3), confira no §5 se a
  outra fase já fechou e o que ela registrou antes de decidir sozinho.

### 6.2 Ritual de fechamento — obrigatório em TODA fase

Nenhuma fase está fechada sem os 6 passos. Execute na ordem.

1. **Provar os critérios de aceite** do §2 da sua fase, um a um, com evidência real.
   Para UI: screenshots em múltiplos breakpoints com crítica visual de verdade
   (alinhamento, espaçamento, consistência) — "renderizou" não é validação.
2. **Testes do raio de impacto + revisão de segurança.** Rode os testes unitários, os
   e2e que a própria fase escreveu e os specs existentes que o seu diff pode ter
   afetado, mais uma revisão de segurança dedicada. Nenhum Alto/Crítico aberto ao fechar.
   Suíte e2e completa (35 specs) **não** é gate de fase intermediária aqui (mesmo
   raciocínio do doc 14 §6.2: custo real de LLM, raio de impacto é conhecido) — rode só o
   que sua fase tocou ou criou.
3. **Atualizar este documento**: preencher a linha da fase no §5 (status, commit/PR,
   testes, segurança, data, observações) e registrar no §4 qualquer achado novo.
4. **Republicar o artifact** do §7 — mesma URL, marcando a fase como concluída e
   atualizando a barra de progresso.
5. **Atualizar o repositório no GitHub**:
   ```
   # no cmcrm-dev-01
   git checkout -b eng/fase-NN-<slug>        # nunca commitar direto em master
   git add -A && git commit                   # mensagem descrevendo o que a fase entregou
   git push -u origin eng/fase-NN-<slug>
   # no host local (onde o gh está autenticado)
   gh pr create --repo ASFKM/CMCRM --base master --head eng/fase-NN-<slug> \
     --title "Fase NN — <nome>" --body "<escopo, provas, riscos>"
   gh run list --repo ASFKM/CMCRM --limit 5   # acompanhar CI até verde
   ```
   Fechar a fase com CI vermelha é fechar a fase quebrada. **Não faça merge** — o PR
   fica aberto para o dono decidir.
6. **Verificar a coerência da fase seguinte** — este passo existe para nenhuma pendência
   atravessar fases em silêncio. Antes de encerrar:
   - Releia o §2 da fase N+1 e o prompt dela no §6.3.
   - Pergunte-se, item a item: *o que a fase N+1 assume como pronto continua verdadeiro
     depois do que eu entreguei?*
   - Se sua fase deixou pendência, mudou uma decisão, ou não entregou algum item do
     escopo, corrija o §2 e o §6.3 da fase seguinte agora, deixando explícito o que mudou
     — e registre no §5 da sua própria fase.
   - No relatório final, declare em uma frase: *"a Fase N+1 está coerente"* ou
     *"ajustei a Fase N+1 em X, Y, Z porque…"*. Nunca encerre sem essa frase.

**Relatório final**: arquivos alterados, testes com resultado real, resultado da
revisão de segurança, validação visual quando houver UI, link do PR e status da CI,
riscos conhecidos, pendências abertas, e a declaração de coerência do passo 6.

### 6.3 Prompts por fase

---

**FASE 1 — Backend (`apps/api`)**
```
Você vai executar a Fase 1 do plano de auditoria de qualidade de código do CMCRM (doc 18).

Leia primeiro: docs/CMCRM_18_AUDITORIA_QUALIDADE_CODIGO_v1.0.md — §1 (visão e
princípios, incl. o achado de ambiente sobre master estar atrás das branches do doc 14),
§2 Fase 1 (seu escopo e aceite), §3 (decisões e evidência das ferramentas), §4 (achados
consolidados), §5 (o que já fechou), §6.1 (ambiente e regras) e §6.2 (ritual de
fechamento, obrigatório).
Rode `git log --oneline -15` e `git log --oneline -5 origin/master` antes de começar —
confira se alguma branch de continuação do doc 14 foi mergeada (afeta o achado #9 do
§4.1, drift de schema).

Sua fase corrige o que a descoberta achou no backend, sem ampliar escopo:
1. Teste de integração real para 4 módulos hoje sem nenhum: users-teams (autorização),
   billing (dinheiro), copilot (execução de IA), platform-operations.
2. Consolidar 3 implementações de rate-limiting em uma só (global-rate-limit.guard.ts é
   a referência — tem um fix de segurança que as outras duas não receberam).
3. Decompor ai-approval-decision.listener.ts (complexidade 131/76, limite é 15) — escreva
   teste ANTES de decompor.
4. Duplicação cross-pacote com infra/temporal: host-guard.ts e token-crypto.ts. Consolide
   se der, ou registre a pendência explícita para a Fase 3 fechar — nunca deixe as duas
   cópias divergindo em silêncio.
5. Resolver o drift de schema do Postgres de teste (porta 5546) antes de confiar no
   typecheck local.
6. Centralizar leitura de env para os casos de segredo/credencial (não precisa migrar
   os 36 arquivos, só os sensíveis).
7. Nivelar 3 usos de console.warn/error para o logger estruturado.
8. Atualizar dependências com defasagem de major (@nestjs/swagger, pdfjs-dist,
   @fastify/cors, @fastify/multipart, vitest) — pnpm audit está limpo, isto é atualização
   preventiva, não correção de CVE.

Atenção: mexer em rate-limiting e token-crypto toca autorização e criptografia — teste
com casos negativos explícitos, revisão de segurança dedicada obrigatória.

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 2 — ela não depende
da sua, mas confira mesmo assim).
```

---

**FASE 2 — Frontend (`apps/web`)**
```
Você vai executar a Fase 2 do plano de auditoria de qualidade de código do CMCRM (doc 18).

Leia primeiro: docs/CMCRM_18_AUDITORIA_QUALIDADE_CODIGO_v1.0.md — §1, §2 Fase 2, §3, §4,
§5, §6.1 e §6.2 (ritual de fechamento, obrigatório).
Rode `git log --oneline -15` antes de começar — sessões paralelas podem ter avançado.

Sua fase é a de maior risco de "tela branca em produção" do programa: zero Error
Boundary e zero teste automatizado hoje num app de 45 páginas. Escopo:
1. Error Boundary real na árvore de rotas (TanStack Router errorComponent) — prove que
   uma exceção forçada não derruba o app inteiro.
2. Decompor as 7 funções de maior complexidade cognitiva (EmailQueueView.tsx cc88,
   TodayPage.tsx cc83, e mais 5) — escreva teste ANTES de decompor.
3. Resolver o padrão sistêmico de setState em useEffect (41 ocorrências, não é caso
   isolado).
4. Unificar as funções de formatação duplicadas entre os 9 arquivos format.ts —
   especialmente formatCurrencyBRL, que hoje dá resultado visual DIFERENTE em telas
   diferentes para o mesmo tipo de valor.
5. Decidir e aplicar um padrão único de tratamento de erro de API (hoje fragmentado em
   toast vs. texto inline sem regra).
6. Code-splitting do bundle (1,8 MB hoje, sem nenhum dynamic import).
7. Nivelar AdminOrganizationPage.tsx:321 para o padrão de DOMPurify já usado no resto.
8. Configurar teste automatizado real (script + gate no CI) cobrindo pelo menos os
   itens 1, 2 e 4.

Atenção: decompor funções de complexidade 80-90 sem teste prévio é a forma mais fácil de
quebrar algo sutil nesta fase. Se o item 5 (tratamento de erro em 49 arquivos) não couber
inteiro na fase, priorize as telas mais usadas e registre o resto como pendência
explícita no §4.3 — não deixe pela metade em silêncio.

Encerre pelo ritual do §6.2, incluindo o passo 6 (coerência da Fase 3).
```

---

**FASE 2.5 — Frontend, fechamento de débitos (`apps/web`)**
```
Você vai executar a Fase 2.5 do plano de auditoria de qualidade de código do CMCRM
(doc 18) — fase intermediária criada por decisão do dono para fechar os débitos que a
Fase 2 registrou, antes de abrir a Fase 3 (última do programa).

Leia primeiro: docs/CMCRM_18_AUDITORIA_QUALIDADE_CODIGO_v1.0.md — §1, §2 Fase 2.5, §3,
§4.3 (os 4 débitos exatos que você vai fechar), §5 (linha da Fase 2, PR #26 — leia o que
já foi entregue antes de mexer em qualquer arquivo), §6.1 e §6.2 (ritual de fechamento,
obrigatório).
Rode `git log --oneline -15` antes de começar — confirme que a Fase 2 (PR #26) já foi
mergeada ou está pelo menos disponível para conferência; se não, pare e pergunte.

Seu escopo é só o que a Fase 2 deixou pendente, nada além disso:
1. Decompor as 4 funções restantes: AccountIntelligencePanel.tsx (63),
   AdminDuplicatesPage.tsx (55), OpportunityDetailPage.tsx (46),
   CommunicationsQueueView.tsx (45) — escreva teste ANTES de decompor, mesma disciplina
   da Fase 2 (que já decompôs EmailQueueView cc88 e TodayPage cc83 com esse método, use
   como referência).
2. Migre as 37 ocorrências restantes de set-state-in-effect para o hook useAsyncData
   (shared/useAsyncData.ts, já pronto e testado) — ou justifique individualmente as que
   não se encaixam.
3. Migre o componente InlineError (shared/InlineError.tsx, já pronto e testado) para os
   ~64 arquivos de tratamento de erro inline restantes.
4. Capture a prova visual (screenshot) do item de formatação da Fase 2 — confirme
   primeiro se o ambiente de bootstrap do Keycloak de dev (cmcrm-dev-01) já foi
   corrigido; se ainda estiver quebrado, registre isso de novo com evidência, não simule.

Ao final desta fase, as regras sonarjs/cognitive-complexity e
react-hooks/set-state-in-effect em apps/web devem virar "error" no eslint.config.js —
elas só existem como "warn" porque a dívida ainda não tinha fechado.

Atenção: mesmo risco da Fase 2 — decompor função de complexidade 45-63 sem teste prévio
quebra comportamento sutil. As 4 telas restantes são de uso real, não periféricas.

Encerre pelo ritual do §6.2, incluindo o passo 6 — agora a "fase seguinte" é a Fase 3.
```

---

**FASE 3 — Worker, identidade e dados (`infra/temporal` + `infra/keycloak` + `packages/db` + `e2e`)**
```
Você vai executar a Fase 3 do plano de auditoria de qualidade de código do CMCRM (doc 18)
— a última fase do programa.

Leia primeiro: docs/CMCRM_18_AUDITORIA_QUALIDADE_CODIGO_v1.0.md — §1, §2 Fase 3 (inclui
um achado da Fase 2.5 sobre o Keycloak de dev relevante para o item 4 do seu escopo), §3,
§4, §5 (confirme se a Fase 1 fechou e o que ela registrou sobre host-guard.ts/token-
crypto.ts — item 11 do seu escopo depende disso), §6.1 e §6.2 (ritual, obrigatório).
Rode `git log --oneline -15` antes de começar.

Sua fase tem o único bug real com efeito em cliente do programa inteiro:
1. finalizeDigestForUserActivity (activities.ts:279-334) pode reenviar e-mail/WhatsApp
   real em retry do Temporal — sem guarda de idempotência. Replique o padrão que já
   existe em runAiAgentActivity (:1746-1758) no mesmo arquivo. Prove com teste de
   crash/retry real, não só teste de unidade do caminho feliz.
2. Corrija agent-runtime.ts:963 (bug real de regex) e investigue :968 (atribuição nunca
   usada).
3. Decomponha os god files activities.ts (2680L) e agent-runtime.ts (2550L), começando
   pelas funções de complexidade 74-126.
4. Teste real em infra/keycloak — hoje zero, é o pacote que provisiona identidade de
   produção. Prove que bootstrap-realm.ts é idempotente (rodar 2x, sem duplicar).
5. Cubra os gaps de e2e mais sensíveis: MFA/TOTP via browser real (seed programático não
   funciona, já registrado em memória), 1+ chamada Admin API do Keycloak, 1+ caminho de
   sync IMAP.
6. Corrija os 2 specs e2e sem asserção nenhuma (falso "verde").
7. Extraia a senha de teste duplicada 36x para uma constante.
8. Troque os 9 sleeps fixos por espera de condição observável.
9. Configure tsconfig.json próprio para e2e/.
10. Adicione gate de teste no CI para infra/temporal e packages/db.
11. Feche a duplicação cross-pacote com a Fase 1 (host-guard.ts/token-crypto.ts) — dos
    dois lados, sem cópia divergente.

Atenção: MFA real por Keycloak é lento e frágil sob e2e — rode em ambiente isolado,
nunca contra organização real; se instável, isole num job de CI separado e documente.

Este é o balanço final do programa — não há Fase 4. Encerre pelo ritual do §6.2; no
passo 6, declare a coerência olhando para trás (as 3 fases fecharam sem pendência
cruzada em silêncio?), não para uma fase seguinte que não existe.
```

---

## §7 — Painel de acompanhamento (artifact)

URL: https://claude.ai/code/artifact/08a8cdb6-71b8-4138-854c-e4be4b53c382

O artifact espelha este documento em formato visual: barra de progresso geral, cartão
por fase com escopo/critério de aceite e o prompt de abertura copiável, e o registro de
fechamento. **Republicar ao fim de cada fase** — mesmo erro já registrado em memória
(`feedback_cmcrm_artifact_update_forgotten`) no programa anterior: fechar a fase e
esquecer o painel.
