# Baseline de performance k6 — Fase 2, task #9

## Alvo e ferramenta

- k6 v2.2.0 instalado no host `cmcrm-dev-01` via repositório oficial `dl.k6.io` (`sudo apt-get install -y k6`), sem contornos necessários.
- Servidor de benchmark real (NestJS+Fastify, NÃO `src/main.ts` de produção):
  `production/apps/api/test/perf/bootstrap-perf-server.ts`, escutando em `127.0.0.1:3099`,
  mesmo padrão comprovado de `test/integration/approvals.spec.ts`
  (`Test.createTestingModule` + `overrideGuard(JwtAuthGuard)`). Módulos reais bootstrapados:
  `ApprovalsModule`, `AnalyticsModule`, `ReportDefinitionsModule` (todas as dependências
  transitivas — `ProposalsModule`, `OpportunitiesModule`, `CompaniesModule`,
  `CommunicationsModule`, `MeetingsModule`, `SalesTargetsModule` etc. — entraram juntas via DI
  real, sem mock além do `JwtAuthGuard`). Nenhum dos 3 endpoints exigiu troca por endpoint
  alternativo — todos bootstrataram e responderam 200 de primeira, sem dependência externa
  bloqueante (clientes Temporal/WhatsApp/e-mail dessas cadeias de import são lazy-conectados,
  nunca chamados nos 3 GETs medidos).
- Banco de teste reusado (já estava de pé, não subi nem derrubei): `cmcrm-test-postgres`,
  127.0.0.1:5546, `cmcrm_test`, 53 tabelas já migradas.

## Endpoints testados e volume sintético

Organização sintética `fase02-perf-baseline` (1 org, threshold de desconto = 10%):

| Endpoint | Módulo | Volume sintético |
|---|---|---|
| `GET /approvals` | ApprovalsModule | 80 empresas/oportunidades/propostas criadas; 58 propostas ficaram acima do limite de desconto → **58 aprovações reais** na fila (`approvals`+`approval_items`, via `ApprovalsService.submitProposal` real) |
| `GET /analytics/pipeline-overview` | AnalyticsModule | mesmas 80 oportunidades abertas (R$800.000 em pipeline aberto) |
| `GET /report-definitions` | ReportDefinitionsModule | 8 definições de relatório reais (`pipeline_value`/`estagio`/`funil`) |

## Cenários k6 (carga moderada, dentro do limite de segurança do programa)

3 cenários sequenciais, **15 VUs constantes por 30s cada** (nunca chegou perto do teto de
~20 VUs/~60s combinado com o time-box) — `constant-vus`, contra `http://127.0.0.1:3099`
apenas. 2 execuções completas rodadas (segunda só para capturar p99, que não sai no resumo
padrão do k6); resultados consistentes entre as duas.

## Resultados REAIS medidos (execução final, `k6-summary.json`/`k6-output.txt`)

| Endpoint | p50 (med) | p95 | p99 | erro | throughput |
|---|---|---|---|---|---|
| `GET /approvals` | 1.46s | 1.57s | 1.60s | 0% (0/279) | ~2,8 req/s |
| `GET /analytics/pipeline-overview` | 3.94ms | 7.91ms | 21.3ms | 0% (0/2198) | ~22 req/s |
| `GET /report-definitions` | 1.58ms | 3.41ms | 6.78ms | 0% (0/2235) | ~22 req/s |

Zero erros HTTP nos 3 cenários (4712 requisições no total). Threshold inicial de
`p(95)<800ms` **falhou só para `/approvals`** (esperado — é o achado real desta baseline).

## Gargalo real encontrado

`ApprovalsService.list()` (`apps/api/src/modules/approvals/approvals.service.ts:193`) é
**~150-400x mais lento** que os outros dois endpoints com volume comparável (58 linhas vs.
80). Causa raiz visível no código, não hipótese: para cada aprovação retornada pela query
principal, o método faz (a) uma chamada de escopo (`isRowInScope`) por linha não cacheada por
chave única, e (b) um `Promise.all` que abre **uma transação `withTenant` própria por
aprovação** só para buscar os itens (`selectItems`) — um padrão N+1 clássico de
conexão-por-linha, não uma query batelada. Com 58 aprovações isso significa dezenas de
round-trips sequenciais/paralelos extras ao Postgres por request. Não foi corrigido nesta
tarefa (fora do escopo — task #9 é medir baseline, não otimizar); registrar como candidato
prioritário de otimização (P1) para uma fase de correção futura.

## Proposta de performance budget (para gate de PR futuro)

- `GET /approvals`: **p95 não deve passar de 250ms** (medido hoje: 1,57s — 6x acima; usar
  esse budget como alvo de refatoração do N+1 acima, não como threshold que o PR atual
  passaria — hoje ele FALHARIA este budget de propósito, é o ponto).
- `GET /analytics/pipeline-overview`: **p95 não deve passar de 50ms** (medido: 8,7-8,9ms —
  folga generosa de ~5x para crescimento de dado/agregações futuras).
- `GET /report-definitions`: **p95 não deve passar de 25ms** (medido: 2,9-3,4ms — mesma
  lógica de folga).
- Taxa de erro: **0% tolerado** em qualquer um dos 3 (medido: 0% nos 3, sem exceção).

## Limpeza

- Servidor de benchmark (`tsx test/perf/bootstrap-perf-server.ts`) finalizado ao término.
- Organização sintética `fase02-perf-baseline` removida do banco de teste
  (`deleteSyntheticOrg`, cascade real).
- `cmcrm-test-postgres` já estava rodando antes desta tarefa (25min de uptime na primeira
  checagem) — **não foi derrubado**, permanece de pé para outras tarefas paralelas da Fase 2.
- Nenhum arquivo fora do escopo desta tarefa foi tocado; nenhum commit/push/git add feito.
