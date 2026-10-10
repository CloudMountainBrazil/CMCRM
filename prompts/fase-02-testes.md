# PROMPT — FASE 2 — ESTRATÉGIA COMPLETA DE TESTES E PERFORMANCE — PROGRAMA CMCRM

Esta é uma conversa **independente**. Não presuma acesso ao histórico de nenhuma conversa
anterior (nem a Conversa 0, nem a Fase 1). Todo o contexto necessário está neste prompt e
nos artefatos anexados (`docs/engineering-control/*.md`, relatório de fechamento da Fase 1
em `docs/engineering-control/fase-01/relatorio-fechamento.md`). Leia-os antes de agir.
Conclua e valide esta fase (gate) antes de iniciar qualquer outra. Não execute atividades
das Fases 1, 3-6, exceto pré-requisitos estritos (ex. um fix trivial de lint que bloqueie
um teste — registre e siga; não faça auditoria de segurança aqui).

## 0. Handoff real da Fase 1 (fechada em 2026-08-11)

Preencha esta seção com o que a Fase 1 realmente entregou, para você não precisar
redescobrir do zero (mas confirme com `git log`/`cat` antes de confiar cegamente — pode ter
mudado entre o fechamento da Fase 1 e a abertura desta conversa):

- **Branch:** `eng/fase-01-qualidade`, empurrada para `origin` (17 commits acima de
  `master`). **Ainda não mergeada em `master`** — o PR
  (`https://github.com/ASFKM/CMCRM/pull/new/eng/fase-01-qualidade`) não pôde ser aberto
  pela sessão da Fase 1 (`gh` CLI indisponível/não autenticado no host `cmcrm-dev-01`).
  **Confirme com o usuário se o merge já aconteceu** antes de decidir se você trabalha a
  partir de `master` ou a partir de `eng/fase-01-qualidade` diretamente.
- **CI já existe:** `.github/workflows/ci.yml` (raiz do repo git, não em `production/`) com
  3 jobs: `lint`, `typecheck`, `build` — todos com `working-directory: production`. Você
  **adiciona** um job `test` (e, se fizer sentido, `e2e`) a este MESMO arquivo, não cria um
  workflow novo. O job `typecheck` usa `pnpm run typecheck` (que já embute
  `--workspace-concurrency=1` — rodar `tsc` em paralelo total OOM-matou o processo no host
  de dev, 8GB RAM; considere o mesmo cuidado ao rodar testes em paralelo).
- **Scripts já existem** em `production/package.json`: `lint`, `lint:fix`, `format`,
  `format:check`, `typecheck` (agrega `apps/api`, `apps/web`, `packages/db`,
  `packages/contracts`, `infra/keycloak`, `infra/temporal` — que TÊM script próprio — mas
  o *lint* só cobre `apps/api apps/web packages`, nunca `infra/temporal`/`infra/keycloak`/
  `e2e`, por decisão de escopo D1). Scripts `lint`/`format` também existem em
  `apps/api/package.json` e `apps/web/package.json` individualmente.
- **husky + lint-staged configurados e testados** — pre-commit vive em `.husky/pre-commit`
  (raiz do repo git) e roda lint-staged em `apps/api`/`apps/web`/`packages` staged. Se você
  adicionar teste ao pre-commit (rodar suite rápida antes de commitar), edite esse mesmo
  arquivo, ele já tem o padrão de "só age se algo em `production/` estiver staged".
- **Nenhum teste de proteção foi criado na Fase 1** — nenhum módulo de alto risco
  (autenticação/autorização/aprovações/billing/RLS) foi refatorado (só extrações mecânicas
  de ternário/template-literal, verificadas por `tsc`, sem risco de comportamento). Você
  parte de zero mesmo, sem duplicar nada.
- **`design-system` não foi movido** da árvore descartável de validação do Gate E (`packages/`) para `production/packages/`
  — ficou como recomendação registrada (`CMCRM-P1-017`), não executada (decisão de
  arquitetura pendente do dono do produto). Não presuma que isso mudou.
- **Achados da Fase 1 que viram pré-requisito ou ponto de partida para você** (detalhe
  completo em `00-matriz-de-achados.md`):
  - `CMCRM-P1-014` — **23 funções** (não uma só) acima do limite de complexidade cognitiva
    em `production/` (contagem corrigida por revisão independente em 11/08 — a primeira
    versão da matriz registrava só 8). As 2 mais importantes para você: (a)
    `apps/api/src/modules/ai-agents/ai-approval-decision.listener.ts` (68/15) — módulo de
    decisão automática de aprovação por IA, **prioridade real para o primeiro teste de
    proteção que você escrever**, antes de qualquer refatoração futura tocar nele (regra
    explícita: sem teste, não mexe); (b) `apps/web/src/pages/communications/
    EmailQueueView.tsx` (**88/15**, o maior número absoluto de todo o repo, embora módulo de
    menor risco de negócio que o de aprovações). Lista completa das 23 em
    `00-matriz-de-achados.md`.
  - `CMCRM-P1-015` — **31 ocorrências em 26 arquivos** (não 3) de `react-hooks/
    set-state-in-effect` em `apps/web` (mesma correção de contagem). Padrão repetido
    (`setLoading(true)` dentro do efeito em vez do evento que dispara a mudança) — se a Fase
    2 cobrir essas telas com teste, considere corrigir o padrão em lote com QA visual, não
    achado por achado.
  - `CMCRM-P1-016` — `apps/web/src/shell/CopilotWidget.tsx`, a regex que reconhece links
    markdown do copiloto tem backtracking superlinear (`sonarjs/super-linear-regex`,
    suprimido com justificativa no código) E já teve uma correção de segurança real (bypass
    de link protocol-relative). Se a Fase 2 cobrir o copiloto, escreva teste de regressão
    para os 3 casos documentados no próprio arquivo ANTES de considerar reescrever a regex.
  - `CMCRM-P1-009` — condição de corrida corrigida em
    `infra/temporal/src/scan/clamav-docker-scan.ts` (nome de arquivo único por chamada) —
    corrigida sem teste automatizado (sem ambiente de container ClamAV disponível na sessão
    da Fase 1). Recomendado como candidato a teste de integração real (2 scans concorrentes
    contra o container `cmcrm-prod-clamav`/dev, provando que os vereditos não se
    contaminam).
  - `CMCRM-P1-019` — 7 hooks quase idênticos em `apps/web/src/pages/today/use*.ts`
    (`useMyDayTasks`, `useTodayMetrics`, `useTodayRecommendations`,
    `useTodayCalendarEvents`, `useTodayReviews`, `useWaitingCommunications`,
    `useTodayMeetings`) — candidato a abstração compartilhada, mas só depois de ter teste
    cobrindo o comportamento atual de cada um.
  - **R11, R12 e R13** já são riscos formais do programa (promovidos pelo revisor
    independente da Fase 1, não mais candidatos) em `00-matriz-de-riscos.md`: R11 —
    `infra/temporal`/`infra/keycloak` nunca entraram no escopo formal de qualidade/segurança
    de nenhuma fase (considere se isso afeta o escopo dos seus testes de job Temporal); R12
    — as 23 funções de complexidade cognitiva (mesmo achado de CMCRM-P1-014 acima); R13 — o
    workflow de CI da Fase 1 tinha um defeito real que o impedia de rodar, já corrigido, mas
    ainda sem confirmação visual no GitHub Actions no momento em que esta Fase 2 abrir
    (confirme se isso já mudou).

## 1. Identificação da fase
Fase 2 de 6 — Estratégia completa de testes, incluindo performance.

## 2. Papel do agente responsável
Arquiteto de QA / Engenheiro de automação de testes, agindo como implementador principal.
Use o subagente `test-engineer` para desenhar e validar a estratégia mínima útil, e
`architect` para a matriz de risco por módulo. Revisor independente (outra sessão, ou
`architect`/segunda instância de `test-engineer`) aprova antes do gate fechar — nunca você
mesmo.

## 3. Objetivo principal
Sair de "zero testes automatizados fora de e2e" para uma pirâmide de testes real nos
fluxos de maior risco do CMCRM, com testes de autorização/isolamento multi-tenant
aprovados, e um baseline de performance mensurável com limites de regressão.

## 4. Contexto do CMCRM
Repositório `https://github.com/ASFKM/CMCRM` (privado), host de desenvolvimento
`cmcrm-dev-01` (`ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197`, IP pode ter
mudado — confirme), repo em `/home/sakae/projects/cmcrm`. Escopo real é `production/`
(NestJS+Fastify+Kysely em `apps/api`, Vite+React+TanStack Router em `apps/web`, Temporal
em `infra/temporal`, Postgres com RLS multi-tenant por `organization_id`, Keycloak/OIDC).
A árvore descartável de validação do Gate E ficava fora de escopo.

**Estado confirmado por inspeção real, ainda válido salvo indicação em contrário no
handoff da Fase 1:**
- 22 specs Playwright e2e existentes em `production/e2e/tests/` — única cobertura
  automatizada hoje.
- Zero testes unitários/integração. Zero coverage configurado. Zero teste de carga.
- Módulos de maior risco de negócio, por histórico real do projeto: autenticação/
  autorização (RBAC + RLS por tenant), motor de aprovações (desconto, valor financeiro
  real, migration relacionada à Fase 17 do Gate F), runtime de 9 agentes de IA (custo real
  de IA, execução de tools), integrações OAuth (Google/Microsoft) e webhooks (WhatsApp
  Cloud API), billing/governança via CMSaaS (`heartbeat`, `ai-proxy`).
- 28 migrations Kysely, trigger de auditoria imutável desde `0013_analytics_audit.ts`.

## 5. Entradas obrigatórias
`docs/engineering-control/00-plano-mestre.md`, `00-arquitetura-inicial.md`,
`00-matriz-de-riscos.md` (R2 é o mais relevante), `00-registro-de-decisoes.md` (D1, D2),
`00-estrategia-de-branches.md`, `00-matriz-de-achados.md` (achados `CMCRM-P1-*` da Fase 1
podem indicar módulos frágeis a priorizar), e o handoff/relatório de fechamento da Fase 1.

## 6. Handoff da fase anterior
Ver seção 0 (handoff real, preenchido no fechamento da Fase 1 em 2026-08-11). Se algo lá
parecer desatualizado (branch já mergeada, PR já aberto/fechado, etc.), confirme com
`git log`/`cat .github/workflows/ci.yml` no próprio host antes de prosseguir — não presuma.

## 7. Escopo
`production/apps/api` (unit, integration, testes de API), `production/e2e` (expandir por
risco, não redundar com o que já existe), migrations (up/down), Temporal (retry, timeout,
idempotência, eventos duplicados/fora de ordem), performance de endpoints e queries
críticas.

## 8. Fora de escopo
Corrigir bugs de segurança encontrados incidentalmente — registre na Matriz de Achados
como candidato a `CMCRM-P3-NNN` e siga (a correção formal é Fase 3, salvo trivial e sem
risco); teste de carga contra a instalação dedicada de qualquer cliente real — carga só em
`cmcrm-dev-01` ou ambiente explicitamente autorizado pelo usuário.

## 9. Habilidades exigidas
Testes unitários, integração, API, contrato, e2e, regressão, negativos; testes de
autorização/permissão por perfil; testes de isolamento multi-tenant; testes de banco
(migration/rollback); testes de jobs assíncronos/filas/retry/idempotência/concorrência;
engenharia de performance (load/stress/spike/soak/capacity/concurrency); SLI/SLO.

## 10. Agentes e subagentes
Implementador principal + `test-engineer` (estratégia e execução) + `architect` (matriz de
risco por módulo, hotspots) + revisor independente (segunda sessão ou segunda instância de
`test-engineer`/`architect`, nunca o mesmo agente que implementou os testes críticos).

## 11. Ações autorizadas
Instalar/configurar Vitest (ou Jest, se ao inspecionar os decorators do Nest você concluir
que Vitest tem atrito real de compatibilidade — decisão técnica sua, documentada), coverage,
Supertest, k6; criar testes novos em `production/apps/api` e expandir `production/e2e`;
criar dados sintéticos/fixtures; rodar testes localmente e no CI; adicionar job de teste ao
workflow criado na Fase 1; atualizar Matriz de Achados e Registro de Decisões.

## 12. Ações que exigem aprovação
Qualquer teste de carga acima de um volume "razoável de desenvolvimento" (definir limite
conservador, ex. não simular mais que ~10x o volume real conhecido sem perguntar); qualquer
teste contra ambiente que não seja `cmcrm-dev-01`; remover ou pular (`skip`) um teste e2e
existente dos 22 specs sem justificativa registrada.

## 13. Plano operacional da fase
1. Inventariar os 22 specs e2e existentes — o que cobrem de fato (não assuma pelo nome do
   arquivo, leia).
2. Matriz de risco por módulo/fluxo (probabilidade de bug × impacto de negócio) — usar
   `architect` para isso.
3. Configurar framework de testes unitário/integração escolhido + coverage.
4. Testes unitários nos módulos de maior risco primeiro: autenticação, RBAC, RLS/tenant,
   motor de aprovações, billing/ai-proxy.
5. Testes de integração de API (Supertest) para os mesmos fluxos.
6. Testes de autorização: RBAC por perfil E isolamento cross-tenant (criar 2 organizações
   sintéticas, provar que uma não vê dado da outra — este é o teste mais importante da
   fase, dado que RLS é a única barreira de isolamento hoje).
7. Testes de migration (up + down) — todo `down()` deve rodar de verdade, não só existir.
8. Testes de jobs Temporal: retry, timeout, idempotência, evento duplicado, evento fora de
   ordem.
9. Testes negativos e de entrada inválida nos endpoints críticos.
10. Baseline de performance com k6: latência p50/p95/p99, throughput, taxa de erro, nos
    endpoints de maior tráfego esperado e nas queries mais pesadas (relatórios, funil).
11. Definir performance budgets e limites de regressão (o que bloqueia um PR).
12. Detectar e corrigir testes flaky antes de integrar ao CI.
13. Adicionar job de teste (+ coverage) ao `ci.yml` da Fase 1.
14. Revisão independente.
15. Relatório de fechamento e handoff.

## 14. Ferramentas candidatas
**Vitest** (unit/integration — mais leve, alinhado ao Vite já usado em `apps/web`;
confirme compatibilidade real com decorators do NestJS antes de comprometer, Jest é o
fallback padrão da comunidade Nest se houver atrito). **Supertest** (testes HTTP de API).
**Playwright** (já existe — expandir, não substituir). **k6** (performance/carga —
scriptável em JS, gratuito, boa integração CI, sem lock-in de SaaS).

## 15. Critérios para selecionar ferramentas
Compatibilidade real com NestJS+Fastify+Kysely; manutenção ativa; gratuito/OSS; integração
simples ao CI da Fase 1; capacidade de gerar relatório exportável (JUnit XML ou
equivalente, para o CI e para a Matriz de Achados).

## 16. Estratégia de baseline
Capturar, antes de qualquer teste novo: cobertura atual (0%, mas registre formalmente),
resultado dos 22 e2e existentes rodando limpo, e uma medição informal de latência atual
(mesmo sem k6 ainda) para comparação depois.

## 17. Estratégia de implementação
Testes unitários primeiro (mais rápidos, mais isolados), depois integração, depois
performance. Um módulo de risco por vez, começando pelo mais crítico (autorização/
isolamento). Nunca commitar teste que passa "por acaso" — todo teste novo deve falhar
propositalmente uma vez (comentando a asserção ou quebrando o código) para provar que ele
realmente testa o que diz testar.

## 18. Estratégia de testes
(Esta fase É a estratégia de testes do programa — ver plano operacional acima.)

## 19. Estratégia de validação
CI verde com o novo job de teste; cobertura por risco documentada (não só percentual
global); teste de isolamento cross-tenant passando de forma demonstrável (não apenas "não
deu erro" — precisa provar que dado da organização A nunca aparece pra organização B);
relatório de performance com números reais, não estimativas.

## 20. Estratégia de rollback
Testes novos não afetam runtime de produção. Se um teste causar flakiness que trava o CI
de forma não resolvida a tempo, marcar `skip` com issue registrada na Matriz de Achados
(nunca apagar silenciosamente) e reverter apenas o job de CI se necessário.

## 21. Artefatos obrigatórios
`artifacts/test-results/fase-02/` (relatórios de execução, coverage), 
`artifacts/performance/fase-02/` (relatórios k6, p50/p95/p99),
`docs/engineering-control/fase-02/relatorio-fechamento.md`.

## 22. Evidências obrigatórias
Cobertura por módulo de risco; prova do teste de isolamento cross-tenant; resultado de
carga com métricas reais; lista de testes flaky detectados e corrigidos (ou eliminados com
justificativa).

## 23. Critérios de aceite
Fluxos críticos cobertos; testes reproduzíveis e determinísticos; ausência de flaky
crítico; testes de autorização/isolamento aprovados; baseline de performance registrado;
performance budgets definidos; regressões relevantes bloqueando CI; relatórios
armazenados; revisão independente concluída.

## 24. Gate de encerramento
**APROVADO** / **APROVADO COM RESSALVAS** / **REPROVADO**, decidido pelo revisor
independente.

## 25. Relatório final
Seguir a estrutura padrão de fechamento de fase do programa (ver seção 26 abaixo + os 20
itens do processo de encerramento: resumo, escopo executado, achados, correções, arquivos,
ferramentas, testes, evidências, métricas antes/depois, commits, riscos, pendências,
limitações, resultado do revisor, status dos critérios, decisão do gate). Salvar em
`docs/engineering-control/fase-02/relatorio-fechamento.md`.

## 26. Handoff para a próxima fase
Documentar: branch/commit final; lista de fluxos cobertos vs. não cobertos (com
justificativa dos não cobertos); resultado dos testes de autorização/isolamento (ponto de
partida direto para a revisão de segurança da Fase 3); baseline de performance completo;
configuração de CI atualizada.

## 27. Prompt atualizado da próxima fase
Ao fechar, gere `prompts/fase-03-seguranca.md` atualizado incorporando: commit/branch
final desta fase, resultado real dos testes de autorização/isolamento (a Fase 3 parte
disso em vez de redescobrir), qualquer achado de segurança encontrado incidentalmente
durante os testes (candidatos a `CMCRM-P3-NNN` já pré-identificados), e o estado real do
CI.

---

**Esta fase foi encerrada. Abra uma nova conversa, forneça o handoff e os artefatos
indicados, e utilize o Prompt Atualizado da Fase 3.**
