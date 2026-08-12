# Relatório de Fechamento — Fase 6 (Observabilidade) — Programa de Engenharia CMCRM

**Branch:** `eng/fase-06-observabilidade` (a partir de `eng/fase-05-vulnerabilidades`, commit
base `085c818`) — 17 commits, PR [`#7`](https://github.com/ASFKM/CMCRM/pull/7) aberto contra
`eng/fase-05-vulnerabilidades`. Merge NÃO feito (mesmo padrão de todas as fases anteriores).

## 1. Resumo executivo

CMCRM saiu de **zero observabilidade** (nenhum logger estruturado, nenhuma menção a
OpenTelemetry/Sentry/Prometheus/Grafana em qualquer `package.json`, confirmado na Conversa 0)
para: logs estruturados (pino) em `apps/api` e no worker Temporal com redaction por
allowlist; OpenTelemetry (traces+métricas) nos dois processos, propagado via `traceparent`
de `apps/web`; stack self-hostada real no ar (Grafana+Loki+Tempo+Prometheus+OTel
Collector+GlitchTip, 10 containers saudáveis); correlação real entre log/trace e a tabela de
auditoria imutável (`audit_log`, migration 0013→0035); error tracking com agrupamento real
(GlitchTip, SDK compatível Sentry); 4 dashboards provisionados por código; 4 alertas que
dispararam de verdade em teste (webhook local, dry-run); e o exercício ponta a ponta completo
exigido pelo programa (bug conhecido reintroduzido → capturado → corrigido → issue fechada →
reaberta automaticamente ao reaparecer → fechada de novo).

**Pré-requisito de infraestrutura resolvido antes de começar:** `cmcrm-dev-01` tinha só
1,9GB RAM livre e ZERO swap (host `home-core-02` também sem swap) — mesmo padrão que já
causou trava por OOM em outro projeto. Corrigido a pedido explícito do usuário: swap real de
8GB via zvol ZFS no host + CT ampliado de 8GB/4GB para 16GB RAM/8GB swap, aplicado live, sem
downtime.

**1 achado de segurança real corrigido** pela revisão independente antes do fechamento
(`CMCRM-P6-015` — `x-request-id` do cliente aceito sem validação, alimentando sem
sanitização a coluna de correlação forense `audit_log.request_id`).

**Gate:** ver seção 15.

## 2. Escopo executado (seção 13 do prompt da Fase 6)

| Item | Descrição | Status |
|---|---|---|
| 1 | Logs estruturados (pino) em `apps/api` | Feito |
| 2 | OpenTelemetry SDK (traces+métricas) em `apps/api` + worker + propagação `web→api` | Feito, com 1 gap parcial (ver §3) |
| 3 | Collector + backend self-hostado (Grafana/Loki/Tempo/Prometheus) | Feito |
| 4 | Correlação com auditoria (`request_id`/`trace_id` em `audit_log`) | Feito |
| 5 | Error tracking (GlitchTip) `apps/api`+`apps/web` | Feito |
| 6 | Dashboards mínimos | Feito (1 painel com gap documentado, ver §3) |
| 7 | Alertas testados (disparo real) | Feito |
| 8 | Teste ponta a ponta obrigatório | Feito |
| 9 | Revisão independente (`security-reviewer`) | Feito, 1 achado corrigido |
| 10 | Relatório de fechamento + Relatório Final Consolidado | Este documento + `relatorio-final-consolidado.md` |

## 3. Itens não executados / parciais (e por quê)

- **CMCRM-P6-008 (Médio, aberto):** propagação de `trace_id`/`request_id` através do worker
  Temporal está parcial — os 7 `*-temporal-client.service.ts` ainda não anexam o contexto ao
  input do workflow nem religam o span no worker via `propagation.extract()`. Priorizado
  fechar os itens 3/5/6 com prova real dentro do tempo disponível da sessão.
- **CMCRM-P6-005 (Baixo, aberto):** label `service_name` do Loki cai como `unknown_service`
  para parte das linhas (o dado em si chega íntegro, só o label de indexação erra).
  Dashboards usam workaround funcional (`| json | attributes_service=...`).
- **CMCRM-P6-006 (Baixo, aberto):** painel "Indicadores de negócio" sem dado real — RLS
  multi-tenant do `cmcrm_prod` é incompatível com o pool de conexão persistente do
  datasource Postgres do Grafana sem uma view agregada dedicada. Documentado como gap real,
  não fabricado.
- **CMCRM-P6-007 (Baixo, aberto):** `filelog` receiver do OTel Collector sem `file_storage`
  extension — replay completo do arquivo a cada restart (duplicação de dado histórico no
  Loki, não perda).
- **CMCRM-P6-010 (não é bug, decisão pendente):** canal de notificação real (Slack/e-mail)
  para os alertas do Grafana não foi configurado — só webhook local em dry-run, conforme
  instrução explícita do programa (não ativar canal real sem aprovação/credencial). Decisão
  do usuário.
- **CMCRM-P6-014 (reconfirmação, não achado novo):** o teste de regressão existente
  (`post-install-auth.guard.spec.ts`) NÃO pega a classe de bug `CMCRM-P3-034`
  (Vitest+SWC resolve por tipo mesmo sem `@Inject()`, mas o runtime real `tsx`/esbuild
  quebra) — reconfirmado ao vivo durante o exercício do item 8. Gap de processo já
  registrado na Fase 3, não resolvido nesta fase (fora do escopo de observabilidade).

## 4. Achados desta fase (Matriz completa: `CMCRM-P6-001` a `015`)

15 achados registrados. **6 corrigidos** (P6-001 genReqId/Fastify, P6-003
Sentry+Fastify+Nest, P6-004 porta GlitchTip, P6-009 `for:` no provisioning do Grafana,
P6-013 nó `reduce` no alerta Loki, P6-015 validação UUID do `x-request-id`) — todos com
prova real (log/curl/Issue/`docker logs`), nenhum "deveria funcionar". **9 abertos/gaps
conscientes**, documentados, nenhum fabricado ou maquiado — ver §3 para os 6 principais;
os demais (P6-002, P6-011, P6-012) são de severidade Baixa/informativa.

## 5. Metodologia

2 implementadores em sessões separadas (itens 1-6, depois itens 7-8, ambos na mesma branch)
+ 1 revisor de segurança independente (`security-reviewer`, somente leitura) dedicado à
checagem obrigatória de vazamento de dado sensível em log/trace/issue — mesma disciplina de
"implementador ≠ revisor" das 5 fases anteriores. A sessão orquestradora (esta) verificou de
forma independente as alegações de AMBOS os implementadores antes de aceitar o relatório
deles como fato: reexecução real de `git log`/`git status`/`docker ps`/`curl` contra os
serviços, leitura direta do código da migration e dos achados registrados — não apenas
leitura do relatório en autorrelato. O achado do revisor de segurança (`CMCRM-P6-015`) foi
corrigido pela sessão orquestradora com prova vermelho→verde real (curl com header inválido
vs. válido) antes do fechamento.

## 6. Ferramentas selecionadas (seção 15 do prompt — critérios)

Confirmado D5 (OSS self-hostável, sem lock-in, mesmo padrão AEGIS v3): `pino`/`nestjs-pino`
(integração nativa Fastify), `@opentelemetry/sdk-node`+auto-instrumentations, Grafana+Loki+
Tempo+Prometheus+OTel Collector (self-hostado via docker compose em `cmcrm-dev-01`, decisão
explícita do usuário de ampliar recursos do host em vez de provisionar VM nova), GlitchTip
(compatível SDK Sentry, mais leve que Sentry self-hosted completo).

## 7. Testes executados

- `pnpm exec tsc --noEmit` limpo em `apps/api` após o fix de segurança.
- Teste de regressão existente (`post-install-auth.guard.spec.ts`) rodado durante o exercício
  do item 8 (achado real, não passou no bug ativo — ver §3/CMCRM-P6-014).
- Prova real via `curl` do fix de segurança (UUID inválido rejeitado / UUID válido aceito).
- 4 alertas disparados de verdade (500 real via curl, `kill -STOP`/`-CONT` em PID exato,
  falha de activity forçada por env var, issue nova no GlitchTip).
- `pnpm audit --prod` nas novas dependências (pino/OTel/Sentry) — 0 vulnerabilidade
  conhecida (confirmado pelo revisor de segurança).

## 8. Evidências

`docs/engineering-control/fase-06/runbooks.md` (alertas), `docs/engineering-control/
00-matriz-de-achados.md` (CMCRM-P6-001 a 015), containers/portas confirmados via `docker ps`
real nesta sessão, migration `production/packages/db/migrations/0035_audit_log_correlation.ts`
lida linha a linha pelo revisor.

## 9. Infraestrutura ampliada (pré-requisito desta fase)

`cmcrm-dev-01` (CT 105, host `home-core-02`): RAM 8192→16384MB, swap 4096→8192MB (config do
CT); swap real criado no HOST via zvol ZFS `rpool/swap` (8GB, `-b 4K -o sync=always -o
primarycache=metadata`), persistido em `/etc/fstab` + `vm.swappiness=10`. Aplicado live, sem
restart do container. Host `home-core-02` tinha 20GB livres de 31GB antes da mudança.

## 10. Commits desta fase (`eng/fase-05-vulnerabilidades` → `eng/fase-06-observabilidade`, 17 commits)

Ver `git log --oneline eng/fase-05-vulnerabilidades..eng/fase-06-observabilidade` — do
`f7a3abf` (logs+OTel em apps/api) ao `c4745ab` (fix de segurança final).

## 11. Riscos residuais / aceitos

- `CMCRM-P6-008` (Médio) — propagação de trace através do worker Temporal parcial.
- `CMCRM-P6-005`/`006`/`007` (Baixo) — gaps de observabilidade documentados, não bloqueantes.
- Serviços novos (Grafana/GlitchTip) expostos na LAN (`0.0.0.0`), decisão consciente do
  dono para acesso via rede local — confirmado pelo revisor: sem acesso anônimo, sem
  credencial default, sem registro aberto.

## 12. Risco R5 da Matriz de Riscos do programa — atualizado

R5 ("Zero observabilidade — incidentes na instalação dedicada real ficam sem visibilidade")
passa de **Aberto** para **Resolvido**: logs estruturados, traces, métricas, correlação com
auditoria, error tracking e alertas testados estão no ar e provados com dado real nesta
sessão. Risco residual: cobertura de trace do worker Temporal ainda parcial (`CMCRM-P6-008`).

## 13. Status dos critérios de aceite (seção 23 do prompt da Fase 6)

| Critério | Status |
|---|---|
| Logs estruturados implementados | Sim |
| Correlação funcionando | Sim (prova real via script; via HTTP com Bearer real não testado por falta de credencial de teste na sessão) |
| Trace ponta a ponta demonstrado | Sim (`apps/web`→`apps/api`, e query Postgres do worker); trace web→api→worker completo via Temporal ainda parcial |
| Métricas principais disponíveis | Sim |
| Dashboards funcionais | Sim (3/4 com dado real completo, 1 com gap documentado) |
| Alertas testados | Sim, disparo real confirmado |
| Dados sensíveis protegidos | Sim — revisão independente não encontrou vazamento; 1 achado de integridade forense (não vazamento) corrigido |
| Auditoria correlacionada | Sim |
| Error tracking funcionando | Sim, com fingerprint/agrupamento real |
| Bugs agrupados | Sim |
| Integração com issues funcionando | Sim (fechamento/reabertura automática provados) |
| Bug simulado capturado/corrigido/testado | Sim, ciclo completo provado |
| Runbooks disponíveis | Sim, `docs/engineering-control/fase-06/runbooks.md` |
| Revisão independente concluída | Sim |

## 14. Decisão do gate

**APROVADO COM RESSALVAS** — mesmo padrão de todas as 5 fases anteriores do programa. Nenhum
achado bloqueante (Crítico/Alto explorável) encontrado; o único achado de segurança real
(`CMCRM-P6-015`, Médio, integridade forense — não vazamento de dado sensível) foi corrigido
com prova real antes deste fechamento. Ressalvas abertas são gaps de observabilidade
documentados (trace parcial do worker, 1 label de log, 1 dashboard incompleto), não riscos de
segurança ou correção funcional.

## 15. Rollback

Toda a instrumentação é aditiva e desativável via `OTEL_SDK_DISABLED=true` sem novo deploy.
Stack de observabilidade é um projeto docker compose isolado (`cmcrm-observability`) — pode
ser derrubado (`docker compose down`) sem afetar `apps/api`/`apps/web`/worker/banco de
produção. Migration `0035` é aditiva (`ADD COLUMN` nullable) — rollback via `down()` da
própria migration, sem risco de perda de dado das colunas existentes.

## 16. Handoff

Não há próxima fase — esta é a última do programa. Ver
`docs/engineering-control/relatorio-final-consolidado.md` para o fechamento do programa
inteiro.
