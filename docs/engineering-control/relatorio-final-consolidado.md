# Relatório Final Consolidado — Programa de Engenharia CMCRM

**Data de fechamento:** 2026-08-12 · **Programa:** Qualidade, Testes, Segurança, Ameaças,
Vulnerabilidades e Observabilidade (6 fases) · **Repositório:**
[`github.com/ASFKM/CMCRM`](https://github.com/ASFKM/CMCRM) (privado) · **Artifact de
acompanhamento:** `3b446998-dda5-427f-a507-1af39bc9ff8d`

---

## 1. Resumo executivo

O CMCRM entrou neste programa sem nenhuma prática de engenharia de qualidade formalizada:
zero CI/CD, zero teste automatizado (só 22-23 specs Playwright e2e manuais), zero
ESLint/Prettier, zero scanner de segurança, zero modelo de ameaças, zero gestão de
vulnerabilidades e zero observabilidade — tudo confirmado por inspeção real na Conversa 0,
não hipótese. Seis fases depois, cada uma fechada com revisão adversarial independente
reproduzindo o trabalho (não apenas lendo relatório), o CMCRM tem: pipeline de CI real
(lint/typecheck/build/test + SAST/SCA/secrets/IaC/container-scan/SBOM), 63 testes
automatizados cobrindo os fluxos de maior risco (RLS multi-tenant, RBAC, aprovações,
listener de decisão por IA), 34+ achados de segurança da aplicação corrigidos, o primeiro
modelo de ameaças formal (STRIDE, 5 fluxos críticos), um sistema real de gestão de
vulnerabilidades (scan contínuo + SLA + SBOM), e uma stack de observabilidade self-hostada
completa (logs estruturados, tracing distribuído, métricas, error tracking, dashboards,
alertas testados de verdade).

**Nenhuma das 6 fases foi mergeada em `master`** — decisão deliberada do usuário em todas
elas, mesmo padrão do início ao fim. `master` hoje reflete só as Fases 1-2; as Fases 3-6
existem como 4 branches empilhadas (`eng/fase-03-seguranca` → `eng/fase-04-ameacas` →
`eng/fase-05-vulnerabilidades` → `eng/fase-06-observabilidade`) com PRs abertos e prontos,
aguardando decisão de merge do usuário.

**2 achados de severidade Alta seguem abertos, aguardando decisão explícita do usuário**
(não do agente — regra do programa desde a Fase 3): `CMCRM-P3-023` (Keycloak em modo
`start-dev` + HTTP em claro na instalação dedicada) e `CMCRM-P4-001` (motor de aprovações
sem teto de valor para desconto — hoje um único gestor comercial aprova sozinho até 100% de
desconto). Nenhum dos dois é um bug de código; ambos são decisões de arquitetura/negócio que
o programa deliberadamente não tomou por conta própria.

## 2. Arquitetura final vs. estado inicial

| Dimensão | Estado inicial (`00-arquitetura-inicial.md`, Conversa 0) | Estado final (pós-Fase 6) |
|---|---|---|
| CI/CD | Inexistente | `.github/workflows/ci.yml` (lint/typecheck/build/test/sast/sca/secrets/iac-scan/container-scan) + `release.yml` (SBOM), testados ao vivo no GitHub Actions |
| Testes automatizados | 0 unit/integration, 22-23 e2e manuais | 63 testes (`apps/api`, Vitest+Supertest+Postgres real) + 4 (`infra/temporal`, `@temporalio/testing`) cobrindo RLS/RBAC/aprovações/listener de IA/migrations |
| Lint/Format | Nenhum | ESLint+Prettier+husky+lint-staged, bloqueio real confirmado |
| Segurança da aplicação | Nunca revisada formalmente | 34 achados endereçados (1 Crítico + 5 Altos corrigidos, resto triado), headers HTTP, IDOR corrigido, path traversal corrigido |
| Modelo de ameaças | Inexistente | STRIDE formal para 5 fluxos de maior risco + 4 casos de abuso de regra de negócio |
| Gestão de vulnerabilidades | Nenhuma, 1 alerta Dependabot HIGH nunca investigado | SAST/SCA/secrets/container/SBOM no CI, SLA por severidade, 18 alertas Dependabot triados (0 falso positivo), CVE simulado detectado ao vivo |
| Observabilidade | Zero (nenhuma menção a pino/winston/OTel/Sentry/Prometheus/Grafana) | Logs estruturados, tracing distribuído, métricas, error tracking, 4 dashboards, 4 alertas testados de verdade, correlação com auditoria |
| Auditoria | Trigger imutável real desde a migration 0013 (já existia) | Correlacionada com `request_id`/`trace_id` (migration 0035) |

## 3. Resultado de cada fase

| Fase | Escopo | Branch | PR | Gate |
|---|---|---|---|---|
| 1 | Qualidade e limpeza de código | `eng/fase-01-qualidade` | [#1](https://github.com/ASFKM/CMCRM/pull/1) — **mergeado** (`2308445`) | APROVADO COM RESSALVAS |
| 2 | Testes + Performance | `eng/fase-02-testes` | [#2](https://github.com/ASFKM/CMCRM/pull/2) — **mergeado** (`738c52e`) | APROVADO COM RESSALVAS |
| 3 | Segurança da aplicação | `eng/fase-03-seguranca` | [#3](https://github.com/ASFKM/CMCRM/pull/3) — aberto, não mergeado | APROVADO COM RESSALVAS |
| 4 | Modelagem de ameaças | `eng/fase-04-ameacas` | [#4](https://github.com/ASFKM/CMCRM/pull/4) — aberto, não mergeado | APROVADO COM RESSALVAS |
| 5 | Gestão de vulnerabilidades | `eng/fase-05-vulnerabilidades` | [#6](https://github.com/ASFKM/CMCRM/pull/6) — aberto, não mergeado (#5 foi o teste de CVE, fechado sem merge por design) | APROVADO COM RESSALVAS |
| 6 | Logs, observabilidade e análise de bugs | `eng/fase-06-observabilidade` | [#7](https://github.com/ASFKM/CMCRM/pull/7) — aberto, não mergeado | APROVADO COM RESSALVAS |

Todas as 6 fases fecharam com o mesmo padrão: implementador principal + revisor
independente (nunca a mesma pessoa/sessão), reprodução real (não confiança em relatório),
achado bloqueante encontrado pelo menos uma vez em 3 das 6 fases (Fase 1: CI nunca tinha
rodado de verdade; Fase 3: bug de DI quebrava endpoint 100% no runtime real apesar de testes
verdes; Fase 5: fix de segurança do Docker quebrava upload de arquivo; Fase 6: teste de
migration ficou desatualizado com a própria migration da fase) — e corrigido antes do
fechamento em todos os casos.

## 4. Quality gates

CI real (`.github/workflows/ci.yml`) confirmado verde em runs reais do GitHub Actions em
todas as fases que o exercitaram (não apenas localmente) — incluindo a correção de 3 defeitos
de infraestrutura de CI só visíveis em checkout limpo (Fase 1) e 1 regressão real pega pelo
próprio CI antes do fechamento da Fase 6 (contagem de migrations desatualizada). `pnpm audit`
e Dependabot integrados. Sem branch protection real (`CMCRM-P5-008` — GitHub Free não
suporta required status checks em repo privado); "gate" hoje é CI vermelho + convenção
humana, não trava de plataforma.

## 5. Cobertura e estratégia de testes

63 testes em `apps/api` (Vitest+SWC+Supertest, banco de teste efêmero isolado com os mesmos
3 papéis de produção) + 4 em `infra/temporal` (`@temporalio/testing`, retry/idempotência
reais). Cobertura por MÓDULO DE RISCO (não percentual global, decisão deliberada da Fase 2):
isolamento cross-tenant via RLS 100% coberto com prova negativa real, `OrgAdminGuard` 100%,
listener de decisão de aprovação por IA 96,44%, motor de aprovações 77,47%. Cobertura global
de `apps/api` permanece baixa (~14% de linhas na medição da Fase 2) — a maioria dos ~35
módulos de negócio (incluindo 8 dos 9 agentes de IA, integrações OAuth, billing) segue sem
teste algum. Baseline de performance k6 real (Fase 2): `ApprovalsService.list()` com N+1
clássico, p95 1,57s vs. ~8ms de endpoints comparáveis — medido, não corrigido (fora de
escopo do programa).

## 6. Resultado de performance

Ver item 5 — único achado formal de performance é o N+1 de `ApprovalsService.list()`
(`CMCRM-P2-001`), registrado como dívida técnica priorizada, nunca corrigido durante o
programa (decisão consciente: medir, não otimizar, era o objetivo da Fase 2).

## 7. Resultado de segurança

Fase 3 (aplicação): 34 achados, 1 Crítico (IDOR completo em `calendar-events`, efeito real
em conta Google/Outlook do usuário) + 5 Altos corrigidos com prova vermelho→verde real
(path traversal em upload, zero headers HTTP, gate de custo de IA, RLS de scheduler
mitigado). Fase 4 (ameaças): 1 correção real (`CMCRM-P3-008`, tools de IA sem checar
capability). Fase 5 (vulnerabilidades): pipeline SAST/SCA/secrets/container/SBOM testado ao
vivo com CVE simulado real, 18 alertas Dependabot triados. Fase 6 (observabilidade): 1
achado de integridade forense corrigido (`CMCRM-P6-015`).

**2 Altos abertos, aguardando decisão do usuário (não do agente):**
- `CMCRM-P3-023` — Keycloak `start-dev` + HTTP em claro na instalação dedicada.
- `CMCRM-P4-001` — motor de aprovações sem teto de valor de desconto por alçada.

**1 Alto mitigado, não eliminado estruturalmente:** `CMCRM-P3-005` — `withScheduler()`
ativa policies RLS cross-tenant sem recorte de coluna (controle compensatório real: teste de
allowlist que quebra o CI se um novo call site aparecer).

## 8. Modelo de ameaças

Primeiro modelo formal do CMCRM (`artifacts/security/fase-04/modelo-de-ameacas.md`):
inventário de ativos/atores, DFDs + STRIDE completo para 5 fluxos (motor de aprovações,
runtime de agentes de IA, integrações OAuth/webhooks, auditoria, relatórios+IA), 4 casos de
abuso de regra de negócio, árvore de ataque para os 2 cenários mais críticos. Revisado e
auditado por revisor adversarial independente sem erro de factualidade encontrado.

## 9. Situação de vulnerabilidades

Sistema operacional real: `sast` (semgrep), `sca` (pnpm audit + Dependabot), `secrets`
(gitleaks), `iac-scan`/`container-scan` (Trivy), SBOM (Syft+Grype no `release.yml`, disparo
por tag `v*`). SLA por severidade com bloqueio de merge/release para achado Crítico/Alto não
triado. 18 alertas Dependabot históricos triados (causa raiz em 4 commits distintos, 0 falso
positivo). Teste ponta a ponta real: CVE simulado detectado ao vivo no GitHub Actions (PR
#5). **Gap estrutural conhecido:** `container-scan`/`release.yml` nunca rodaram num runner
real do GitHub Actions (só disparam a partir de `master`/tag — GitHub não registra workflow
disparável antes disso) — só se resolve no primeiro merge/tag real para `master`.

## 10. SBOM

Gerado para `web`/`worker` (`artifacts/sbom/baseline-2026-08-11/`). `api` pendente do
primeiro `release.yml` real em runner do Actions (bloqueado localmente por falta de memória
no host de dev na época — resolvido agora que `cmcrm-dev-01` tem 16GB/8GB swap).

## 11. Arquitetura de observabilidade / logs

Logs estruturados (pino/nestjs-pino, allowlist de campos, redaction em profundidade) em
`apps/api` e worker Temporal. OpenTelemetry (traces HTTP/Fastify/Postgres + métricas),
propagação `traceparent` W3C `apps/web`→`apps/api` confirmada; propagação através do worker
Temporal parcial (`CMCRM-P6-008`, aberto). Backend self-hostado real (Grafana 3300 + Loki
3101 + Tempo 3201 + Prometheus 9090 + OTel Collector 4317/4318, só Grafana exposto na LAN
por decisão consciente) rodando em `cmcrm-dev-01`, 10 containers saudáveis. GlitchTip (error
tracking compatível Sentry) em 8000, com agrupamento/fingerprint real provado.

## 12. Auditoria

Trigger de banco imutável desde a migration `0013_analytics_audit.ts` (já existia antes do
programa) — correlacionado nesta última fase com `request_id`/`trace_id` (migration `0035`,
aditiva, sem alterar RLS/policy existente, funções via `CREATE OR REPLACE` preservando os
triggers já anexados). 1 achado de integridade corrigido: `request_id` do cliente agora
validado como UUID antes de alimentar a coluna forense.

## 13. Análise de bugs

GlitchTip com fingerprint/agrupamento real. Exercício ponta a ponta obrigatório do programa
completo e provado: bug conhecido reintroduzido → capturado com stack trace real → issue
criada → corrigido (revert) → teste de regressão rodado (achado real: o teste existente NÃO
pega essa classe de bug, `CMCRM-P3-034`/`CMCRM-P6-014`, gap de processo já conhecido) →
issue fechada via API → bug reaplicado transitoriamente → **mesma issue reabriu
automaticamente por fingerprint** → estado final limpo confirmado.

## 14. Dashboards

4 dashboards Grafana provisionados por código (`production/infra/observability/grafana/
dashboards/`): visão geral (disponibilidade/latência p50-p99/taxa de erro/autenticação),
banco+integrações, jobs Temporal, segurança+bugs+negócio (link para a Matriz de Achados em
Markdown — não existe URL de serviço de segurança separada, GHAS não habilitado por decisão
`D9`). 1 painel (indicadores de negócio) com gap real documentado (incompatibilidade RLS
multi-tenant × pool de conexão do datasource), não fabricado.

## 15. Alertas

4 alertas reais no Grafana Alerting (5xx, `/api/health` indisponível, activity Temporal
falhando, issue nova no GlitchTip), cada um disparado de verdade em teste (não apenas
configurado) contra um webhook local em modo dry-run — canal de notificação real
(Slack/e-mail) deliberadamente NÃO configurado (`CMCRM-P6-010`, pendente de credencial/
decisão do usuário, conforme regra do programa de nunca ativar canal real sem essa decisão).

## 16. Runbooks

`docs/engineering-control/fase-06/runbooks.md` (resposta a cada um dos 4 alertas) +
`CMCRM_11_RELEASE_READINESS_E_RUNBOOK_v1.0.md` (deploy/rollback, pré-existente, parcialmente
completado pelas Fases 5/6).

## 17. Achados corrigidos vs. abertos (visão consolidada)

| Fase | Achados registrados | Corrigidos nesta fase | Abertos/aceitos |
|---|---|---|---|
| 1 | 21 (`CMCRM-P1-001..021`) | 9 | 9 abertos + 3 aceitos (falso positivo de regra genérica) |
| 2 | 6 (`CMCRM-P2-001..006`) | 0 (fase de medição, não correção) | 6 |
| 3 | 34 (`CMCRM-P3-001..034`) | 1 Crítico + 5 Altos + 7 Médios/Baixos | ~19 Médios/Baixos + 2 Altos (P3-005 mitigado, P3-023 pendente decisão) |
| 4 | 1 novo + 1 reaberto de Fase 3 | `CMCRM-P3-008` | `CMCRM-P4-001` (Alto, pendente decisão) |
| 5 | 13 (`CMCRM-P5-001..013`) | 1 Crítico (regressão própria) + triagem de 18 Dependabot | `CMCRM-P5-005/007/008/010/011` (gaps estruturais/de plataforma) |
| 6 | 15 (`CMCRM-P6-001..015`) | 6 | 9 (gaps de observabilidade, nenhum bloqueante) |

**Total aproximado: ~90 achados registrados no programa inteiro**, a esmagadora maioria
corrigida com prova real ou triada explicitamente — nenhum descartado silenciosamente.

## 18. Riscos aceitos (decisão pendente do usuário, não do agente)

1. `CMCRM-P3-023` — Keycloak `start-dev`+HTTP em claro (Alto).
2. `CMCRM-P4-001` — motor de aprovações sem teto de valor por alçada (Alto).
3. `CMCRM-P5-008` — sem branch protection real (plano GitHub Free).
4. Modelo SaaS multi-tenant compartilhado ainda não decidido pelo produto (`D3`) — toda
   segurança/ameaça do programa foi modelada para o modelo ATUAL (instalação dedicada),
   explicitamente fora do escopo da DoD se o modelo SaaS for adotado depois.
5. Sequência e momento de merge das 4 branches empilhadas (Fases 3-6) para `master`.

## 19. Dívida técnica remanescente (priorizada)

1. **Alta prioridade —** decisão do usuário sobre `CMCRM-P3-023` (Keycloak TLS) e
   `CMCRM-P4-001` (alçada de aprovação) — únicos 2 Altos abertos do programa inteiro.
2. **Alta prioridade —** decidir e executar a sequência de merge das 4 branches
   (`eng/fase-03` → `04` → `05` → `06`) para `master` — hoje `master` está 4 fases
   atrasada, cada dia sem merge é dia sem os fixes de segurança em produção real.
3. **Média —** `CMCRM-P6-008`: completar propagação de trace através do worker Temporal.
4. **Média —** `CMCRM-P6-010`: configurar canal de notificação real (Slack/e-mail) para os
   4 alertas, quando houver credencial/decisão.
5. **Média —** `CMCRM-P5-005`: reescrever as 3 Dockerfiles como multi-stage (reduz
   superfície real de imagem, hoje só mitigado por supressão escopada).
6. **Média —** `CMCRM-P3-034`/`CMCRM-P6-014`: nenhum teste automatizado pega bug de DI que
   só quebra sob o runtime real (`tsx`/esbuild) — reconfirmado 2x, nunca corrigido
   estruturalmente (precisa de smoke test de boot real no CI).
7. **Baixa —** `CMCRM-P2-001`: N+1 em `ApprovalsService.list()` (medido, não corrigido).
8. **Baixa —** 22 das 23 funções de alta complexidade cognitiva sem teste de proteção
   (pior caso `EmailQueueView.tsx`, 88/15) — só a de maior risco de negócio (aprovações por
   IA) recebeu proteção formal.
9. **Baixa —** `design-system` continuava na árvore de validação do Gate E em vez de
   `production/packages/` (recomendação da Fase 1/`R8`, nunca executada — refatoração
   grande, decisão do dono do produto).
10. **Baixa —** cobertura de teste fora dos módulos de alto risco permanece baixa (~14% de
    linhas em `apps/api`).

## 20. Recomendações priorizadas

1. Decidir `CMCRM-P3-023`/`CMCRM-P4-001` — bloqueiam a alegação de "sem risco Alto aberto".
2. Definir janela de merge das 4 branches pendentes (idealmente em sequência, cada uma com
   CI real verde confirmado no commit final antes do próximo merge — mesmo cuidado que já
   pegou 2 casos de "CI verde" desatualizado neste programa).
3. Considerar upgrade de plano GitHub se branch protection real for requisito de política.
4. Rodar o primeiro `release.yml`/tag `v*` real após o merge para validar `container-scan`
   e gerar o SBOM de `api` que falta.
5. Configurar canal de alerta real (Slack/e-mail) após decisão de qual usar.
6. Fechar a propagação de trace pelo worker Temporal (`CMCRM-P6-008`).
7. Priorizar smoke test de boot real no CI (pega a classe de bug `CMCRM-P3-034`).

## 21. Comandos de validação

```
# CI real da PR mais recente
gh pr checks 7 --repo ASFKM/CMCRM

# Testes locais
cd production/apps/api && pnpm vitest run
cd production/infra/temporal && pnpm vitest run
cd production && pnpm -r typecheck

# Observabilidade no ar
docker ps --format '{{.Names}}: {{.Status}}' | grep -iE 'grafana|loki|tempo|prometheus|otel|glitchtip'
curl -s http://192.168.3.197:3300/api/health
curl -s http://192.168.3.197:8000/_health/
```

## 22. Lista de artefatos

- `docs/engineering-control/` — plano mestre, arquitetura inicial, matriz de riscos, matriz
  de achados (~90 itens), registro de decisões (D1-D9), estratégia de branches, DoD global,
  6 relatórios de fechamento de fase (`fase-01/` a `fase-06/`), runbooks.
- `artifacts/security/fase-03/`, `fase-04/modelo-de-ameacas.md`, `fase-05/
  triagem-dependabot.md`, `artifacts/sbom/baseline-2026-08-11/`.
- `production/infra/observability/` — docker compose, dashboards Grafana, config Loki/
  Tempo/Prometheus/OTel Collector, alertas provisionados.
- Artifact de acompanhamento do programa:
  `https://claude.ai/code/artifact/3b446998-dda5-427f-a507-1af39bc9ff8d`.

## 23. Lista de commits (por fase)

| Fase | Commits | Range |
|---|---|---|
| 1 | 21 | `master`→`eng/fase-01-qualidade` (mergeado, `2308445`) |
| 2 | 12 | `eng/fase-01`→`eng/fase-02-testes` (mergeado, `738c52e`) |
| 3 | 22 | `master(738c52e)`→`eng/fase-03-seguranca` |
| 4 | 6 | `eng/fase-03`→`eng/fase-04-ameacas` |
| 5 | 11 | `eng/fase-04`→`eng/fase-05-vulnerabilidades` |
| 6 | 17 | `eng/fase-05`→`eng/fase-06-observabilidade` |

## 24. Resultado dos gates

Todas as 6 fases: **APROVADO COM RESSALVAS**. Nenhuma REPROVADA. Nenhum gate pulado.
Ressalvas em todas as fases foram não-bloqueantes ou corrigidas antes do fechamento —
critério 2 da DoD Global satisfeito.

## 25. Parecer final objetivo sobre prontidão para produção

**Condicionalmente pronto, não pronto sem qualificação.** A fundação de engenharia
(CI real, testes automatizados nos fluxos de maior risco, pipeline de segurança
testado ao vivo, modelo de ameaças formal, observabilidade real) é hoje substancialmente
melhor que o baseline zero absoluto do início do programa, e cada fase foi validada por
reprodução real, não por confiança em relatório. Ainda assim, **produção real não deveria
começar antes de**: (a) decisão explícita do usuário sobre os 2 Altos abertos
(`CMCRM-P3-023`, `CMCRM-P4-001`) — ambos são decisões de negócio/arquitetura que o agente
deliberadamente não tomou sozinho; (b) merge das 4 branches pendentes para `master` (hoje
nenhum dos fixes de segurança das Fases 3-6 está no código que rodaria em produção); (c)
validação do `release.yml`/`container-scan` num runner real (nunca rodaram fora de PR); (d)
canal de alerta real configurado (hoje só dry-run). Nenhum desses 4 itens é trabalho de
engenharia pesado — são decisões e um merge, não um novo ciclo de desenvolvimento.

## 26. Plano de operação contínua

1. Decidir e executar merge sequencial das 4 branches, validando CI verde a cada passo.
2. Após merge, disparar o primeiro `release.yml` real (tag `v0.1.0` ou equivalente) para
   validar `container-scan` e completar o SBOM.
3. Configurar canal de alerta real e trocar o contact point de webhook local por ele.
4. Manter o SLA de triagem de vulnerabilidade já definido na Fase 5 (scan contínuo via CI a
   cada PR + Dependabot).
5. Revisão de segurança/ameaças periódica (recomendado: a cada trimestre ou a cada mudança
   arquitetural relevante, ex. adoção do modelo SaaS).
6. Se o modelo SaaS multi-tenant compartilhado for adotado, ele exige sua própria rodada de
   segurança/ameaças — explicitamente fora do escopo desta DoD (decisão `D3`).
7. Priorizar a dívida técnica da seção 19 por ordem de severidade a cada ciclo de
   planejamento futuro.

---

**Programa de Engenharia CMCRM (6/6 fases) encerrado em 2026-08-12.** Nenhuma fase
mergeada em `master` por decisão do usuário — todas prontas, PRs abertos, aguardando.
