# CMCRM — Plano Mestre do Programa de Qualidade, Segurança, Testes e Observabilidade

**Conversa 0 — Orquestração e Planejamento.** Produzido em 2026-08-10. Nenhuma correção,
teste ou configuração foi implementada nesta conversa — apenas descoberta somente leitura e
planejamento, conforme instrução explícita do usuário.

Artefatos irmãos deste documento: `00-arquitetura-inicial.md` (snapshot técnico completo),
`00-matriz-de-riscos.md`, `00-matriz-de-achados.md` (template), `00-registro-de-decisoes.md`,
`00-estrategia-de-branches.md`, `00-definition-of-done.md`, e os 6 prompts em `prompts/`.

---

## 1. Resumo executivo

**Objetivo:** levar o CMCRM (CRM B2B, Gate F/produção fechado em 06/08/2026, evoluindo
agora no doc12 "Fidelidade de Interface") a um estado auditável de qualidade, testado,
seguro, com ameaças modeladas, vulnerabilidades geridas continuamente e observável — antes
de considerar o produto pronto para operação real continuada (instalação dedicada hoje;
SaaS multi-tenant como possibilidade futura ainda não decidida pelo produto).

**Situação inicial percebida:** a arquitetura de dados é sólida (TypeScript strict, RLS
multi-tenant, trigger de auditoria imutável desde a Fase 11 do Gate F, `.env.example`
consistente), mas a malha de engenharia ao redor dela está com lacunas reais e verificadas:
zero testes automatizados fora de e2e, zero CI/CD, zero lint configurado, zero
observabilidade, e um alerta de segurança conhecido (Dependabot HIGH) nunca investigado.
Isto não é um projeto começando do zero — é um produto funcional e usado (instalação
dedicada validada ao vivo) que nunca recebeu esta camada.

**Principais riscos:** ver `00-matriz-de-riscos.md` (R1-R10). Destaques: working tree sujo
bloqueando o baseline da Fase 1 (R1); ausência de testes de proteção antes de qualquer
refatoração (R2); alerta de segurança pendente sem triagem (R4); modelo de deploy SaaS
ainda indefinido, o que limita o escopo confiável das Fases 3/4 (R6).

**Limitações:** sem acesso a um ambiente de homologação separado do dev (`cmcrm-dev-01`
acumula os dois papéis); sem ambiente SaaS para testar isolamento multi-tenant nesse
modelo (só existe RLS validado na instalação dedicada); nenhuma ferramenta de qualidade,
segurança ou observabilidade pré-existente para aproveitar — tudo será introduzido do zero.

**Premissas:** (a) `production/` é o único alvo real; a árvore de validação do Gate E fica fora de escopo
(D1); (b) o usuário resolve ou autoriza a resolução do working tree sujo antes da Fase 1
(D4); (c) testes de carga/pentest agressivo só rodam em ambiente autorizado, nunca contra
a instalação dedicada de um cliente real sem autorização explícita adicional.

**Resultado esperado ao final da Fase 6:** relatório final consolidado (seção 18 do prompt
mestre do usuário) com parecer objetivo de prontidão para produção, backlog técnico
priorizado, e toda a infraestrutura de qualidade/segurança/observabilidade operando de
forma contínua (não apenas como uma auditoria pontual).

---

## 2. Inventário inicial

Ver `00-arquitetura-inicial.md` para o snapshot técnico completo (stack, estrutura,
lacunas confirmadas, ambientes). Resumo do que existe hoje por categoria:

| Categoria | Estado hoje |
|---|---|
| Repositório | 1 (`github.com/ASFKM/CMCRM`, privado), branch única `master`, sujo no momento da Conversa 0 |
| Frontend | `production/apps/web` — Vite + React 19.2 + TanStack Router |
| Backend | `production/apps/api` — NestJS + Fastify + Kysely |
| Jobs assíncronos | Temporal, worker em `infra/temporal` |
| Banco | PostgreSQL, RLS multi-tenant, 28 migrations, auditoria imutável desde `0013` |
| Auth | Keycloak (OIDC) |
| Testes existentes | 22 specs Playwright e2e; **zero** unit/integration |
| Qualidade existente | TypeScript strict; **zero** lint/format/husky |
| Segurança existente | `.env.example` consistente; RLS; **zero** SAST/SCA/secret-scan/DAST automatizado; 1 alerta Dependabot HIGH pendente |
| Observabilidade existente | **zero** — sem logger estruturado, sem OTel/Sentry/Prometheus/Grafana |
| CI/CD | **inexistente** |
| Ambientes | dev (`cmcrm-dev-01`), instalação dedicada (validada), SaaS (não decidido) |

---

## 3. Mapa de dependências entre as fases

```
Fase 1 (Qualidade) ──┬──> Fase 2 (Testes+Perf) ──┬──> Fase 3 (Segurança)
                      │                            │
                      │  (CI base criado na F1;    │  (achados de segurança viram
                      │   F2 adiciona gate de       │   casos de teste na F2 se
                      │   teste ao mesmo pipeline)  │   a F2 ainda não fechou)
                      │                            │
                      └────────────────────────────┴──> Fase 4 (Ameaças)
                                                            │
                                                            │ (ameaças críticas
                                                            │  viram requisito p/ F5)
                                                            v
                                                   Fase 5 (Vulnerabilidades)
                                                            │
                                                            │ (pipeline de scan
                                                            │  contínuo já existe;
                                                            │  F6 instrumenta os
                                                            │  MESMOS serviços)
                                                            v
                                                   Fase 6 (Observabilidade)
```

**Dependências reais (não apenas ordem sugerida):**

- **F2 depende de F1** para o pipeline CI mínimo (lint+typecheck+build) já existir — F2
  adiciona o job de teste ao mesmo workflow em vez de criar um novo do zero.
- **F2 deve rodar antes de qualquer refatoração extensa da F1** nos fluxos críticos —
  inversão parcial deliberada: a Fase 1 pode/deve criar testes de proteção mínimos (não
  a suíte completa da Fase 2) antes de tocar em código de alto risco, e a Fase 2 formaliza
  e expande isso depois. Isso está refletido no plano da Fase 1 abaixo (tarefa "testes de
  proteção antes de refatorar").
- **F3 depende de F1 e F2** existirem minimamente — revisar segurança de código que ainda
  não builda limpo ou não tem nenhum teste de regressão é revisar em terreno instável.
- **F4 depende de F3** — modelagem de ameaças usa os achados de segurança já mapeados como
  ponto de partida (evita redescobrir do zero o que a F3 já encontrou).
- **F5 depende de F1** (pipeline CI já existe, F5 adiciona jobs de scan nele) mas **não
  depende logicamente de F3/F4** para começar a configuração — pode em teoria rodar em
  paralelo a elas. Mantido sequencial (F5 depois de F4) só pela regra "uma fase por
  conversa, sem sobreposição de escopo", não por dependência técnica dura.
- **F6 depende de F1** (CI) e se beneficia de **F5** já ter mapeado os componentes
  críticos (prioriza onde instrumentar primeiro), mas pode ser antecipada se um incidente
  real exigir visibilidade antes do previsto — nesse caso, quebrar a ordem é uma decisão do
  usuário, documentada em `00-registro-de-decisoes.md`, não uma opção livre do agente.

**Riscos de executar uma fase prematuramente:** rodar F3 (segurança) antes de F1 (qualidade
mínima) gera achados de segurança misturados com achados de qualidade genéricos (ex. um
`any` mal tipado sendo reportado como "risco de segurança"), inflando severidade
artificialmente. Rodar F5 (scanners automatizados) antes de F1 configurar CI significa
configurar os scanners duas vezes (uma vez avulsa, depois integrada ao pipeline).

**Pontos de integração:** o mesmo workflow de CI (`.github/workflows/ci.yml`, criado na
F1) é o backbone reaproveitado por F2 (job de teste), F3/F5 (jobs de scan) e F6 (não roda
em CI, mas o pipeline de release que F5 cria é o gancho para gerar SBOM por release, que F6
referencia nos dashboards de release).

---

## 4. Plano Mestre por fase

Cada fase abaixo é o resumo de orquestração; o detalhamento operacional completo (as 27
seções exigidas) está no respectivo prompt em `prompts/fase-0X-*.md`.

### Fase 1 — Qualidade e limpeza do código

- **Objetivo:** estabelecer baseline de qualidade real (lint, format, typecheck, build
  limpo), remover dívida técnica crítica, e criar o pipeline CI mínimo que todas as fases
  seguintes reaproveitam.
- **Escopo:** `production/apps/api`, `production/apps/web`, `production/packages/*`
  (exceto o que for puramente da árvore de validação do Gate E), `infra/dedicated`. Configuração de
  ESLint+typescript-eslint, Prettier, husky+lint-staged, detecção de código morto
  (`knip`/`ts-prune`), duplicação (`jscpd`), dependências não usadas (`depcheck`),
  dependências circulares (`madge`), complexidade (`eslint-plugin-sonarjs`).
- **Fora de escopo:** a árvore de validação do Gate E (exceto a dependência real do `design-system`, que é
  documentada como achado, não corrigida nesta fase se exigir refatoração grande);
  qualquer teste automatizado além dos testes de proteção mínimos necessários para
  refatorar com segurança (isso é a Fase 2); qualquer análise de segurança formal (Fase 3).
- **Diagnóstico inicial esperado:** volume relevante de warnings de lint na primeira
  execução (ferramenta nunca rodou), alguns imports/dependências não usados, possíveis
  dependências circulares entre módulos do Nest (comum em apps que cresceram por 15 fases
  incrementais como o Gate F).
- **Agentes:** implementador principal (sessão Claude Code direta) + `architect` (mapeia
  hotspots/acoplamento antes de decidir o que corrigir) + revisor independente
  (`code-simplifier` ou segunda sessão, nunca o mesmo agente que corrigiu).
- **Ferramentas candidatas:** ESLint + `@typescript-eslint`, Prettier, husky + lint-staged,
  `knip` (dead code/unused exports — mais moderno e mantido que `ts-prune`), `jscpd`
  (duplicação), `depcheck`, `madge` (grafo de dependências/circular), GitHub Actions (CI —
  já é o host do repo).
- **Tarefas (ordem):** 1) resolver working tree sujo (D4); 2) criar `eng/fase-01-qualidade`;
  3) rodar build/typecheck atual como baseline "antes"; 4) configurar ESLint+Prettier+husky;
  5) rodar `knip`/`jscpd`/`depcheck`/`madge`, registrar achados na matriz; 6) criar testes
  de proteção nos 2-3 fluxos mais críticos antes de qualquer refatoração neles (ex. pipeline
  de aprovações, auth); 7) corrigir achados priorizados (críticos primeiro); 8) criar
  `.github/workflows/ci.yml` com lint+typecheck+build; 9) capturar evidência antes/depois;
  10) revisão independente; 11) fechar fase.
- **Riscos:** ver R1, R2, R7, R9 na matriz de riscos.
- **Rollback:** `git revert` por commit; CI pode ser desativado comentando o workflow sem
  removê-lo (rollback de 1 linha).
- **Artefatos:** `artifacts/reports/fase-01/` (relatórios de lint/knip/jscpd/depcheck/madge
  antes e depois), `.github/workflows/ci.yml`, `.eslintrc`/`prettier.config.*`,
  `.husky/`.
- **Evidências:** contagem de warnings antes/depois, resultado do CI rodando verde,
  screenshots ou logs do `knip`/`jscpd` antes/depois.
- **Critérios de aceite:** ver seção 10 do prompt mestre original do usuário, adaptados —
  build/lint/typecheck aprovados, código morto crítico removido, CI rodando, quality gates
  definidos e documentados.
- **Gate de encerramento:** revisor independente aprova; sem isso, fase não fecha.
- **Handoff para Fase 2:** branch/commit final, lista do que foi corrigido vs. adiado,
  configuração de CI (para F2 estender), testes de proteção já criados (para F2 não
  duplicar).

### Fase 2 — Estratégia completa de testes, incluindo performance

- **Objetivo:** sair de "zero testes automatizados fora de e2e" para uma pirâmide de testes
  real nos fluxos críticos, com baseline de performance mensurável.
- **Escopo:** `production/apps/api` (unit + integration + testes de API), `production/e2e`
  (expandir specs Playwright existentes conforme risco), banco (migrations + rollback),
  Temporal (jobs/retry/idempotência), performance da API e de queries críticas.
- **Fora de escopo:** correção de bugs de segurança encontrados incidentalmente (registrar
  e encaminhar para Fase 3, não corrigir aqui salvo trivial); teste de carga agressivo
  contra a instalação dedicada de um cliente real.
- **Diagnóstico inicial esperado:** fluxos de maior risco (autorização, isolamento
  multi-tenant, aprovações com valor financeiro, IA com custo real) sem nenhuma proteção
  automatizada hoje — só e2e cobre parte disso, e superficialmente.
- **Agentes:** implementador + `test-engineer` (estratégia + execução) + `architect`
  (matriz de risco por módulo) + revisor independente (`architect` ou segunda sessão
  `test-engineer`).
- **Ferramentas candidatas:** **Vitest** para unit/integration (mais leve, já alinhado ao
  Vite usado em `apps/web`, e funciona bem com NestJS apesar do padrão histórico ser
  Jest — decisão final cabe ao executor da fase após checar compatibilidade real com os
  decorators do Nest usados no projeto); **Supertest** para testes HTTP de API;
  **Playwright** (já existe, expandir); **k6** para performance/carga (scriptável em JS,
  sem custo, boa integração CI, evita vendor lock-in de SaaS de load testing).
- **Tarefas (ordem):** 1) inventariar os 22 specs e2e existentes, mapear o que cobrem;
  2) matriz de risco por módulo/fluxo; 3) configurar Vitest + coverage; 4) testes unitários
  nos módulos de maior risco primeiro (auth, RLS/tenant, aprovações, billing/ai-proxy);
  5) testes de integração de API (Supertest) para os mesmos fluxos; 6) testes de
  autorização/isolamento multi-tenant (RBAC + vazamento cross-tenant); 7) testes de
  migrations (up/down); 8) testes de jobs Temporal (retry, timeout, idempotência,
  duplicidade de evento); 9) baseline de performance com k6 nos endpoints críticos; 10)
  performance budgets + limites de regressão; 11) integrar teste+coverage ao CI da Fase 1;
  12) revisão independente; 13) fechar fase.
- **Riscos:** R2 (zero testes hoje — volume de trabalho real, não superficial).
- **Rollback:** testes novos não afetam runtime; se um teste flaky travar o CI, marcar
  `skip` documentado com issue aberta, nunca apagar silenciosamente.
- **Artefatos:** `artifacts/test-results/fase-02/`, `artifacts/performance/fase-02/`
  (relatórios k6), configuração Vitest/coverage.
- **Evidências:** relatório de cobertura por risco (não só percentual global), resultado
  de load test com p50/p95/p99, latência/throughput antes de qualquer otimização.
- **Critérios de aceite:** fluxos críticos cobertos, testes determinísticos (sem flaky
  crítico), testes de autorização/isolamento aprovados, baseline de performance registrado,
  regressões relevantes bloqueando CI.
- **Gate de encerramento:** revisor independente aprova.
- **Handoff para Fase 3:** lista de fluxos cobertos vs. não cobertos, resultado dos testes
  de autorização (ponto de partida direto para a revisão de segurança), baseline de
  performance (referência para qualquer teste de segurança que impacte performance).

### Fase 3 — Segurança da aplicação

- **Objetivo:** revisão de segurança completa de `production/`, usando ASVS/API Security
  como referência, com correção do que for crítico/alto e aceite formal do resto.
- **Escopo:** autenticação/Keycloak, autorização (RBAC + RLS), sessões/tokens, validação de
  entrada, endpoints administrativos, uploads, integrações (Google/Microsoft OAuth,
  WhatsApp Cloud API, CMSaaS heartbeat/ai-proxy), configuração (CORS, headers), segredos.
- **Fora de escopo:** pentest amplo com ferramentas automatizadas de exploração (isso é
  Fase 4, e só em ambiente autorizado); gestão contínua de vulnerabilidades de dependências
  (Fase 5 — aqui só se audita o código próprio, não a cadeia de dependências).
- **Diagnóstico inicial esperado:** dado o histórico real do projeto (achados críticos
  reais em quase toda fase anterior do Gate F — IDOR, bootstrap sem guard, dispatch de tool
  sem allowlist), é esperado encontrar pelo menos 1-2 achados Alto/Crítico novos no código
  commitado desde o fechamento do Gate F (06/08) — nada incomum, é o padrão observado.
- **Agentes:** implementador + `security-reviewer` (acha, não corrige sozinho) + segundo
  `security-reviewer` ou sessão independente para revisão adversarial dos fixes.
- **Ferramentas candidatas:** revisão manual guiada por ASVS/API Security checklist;
  `semgrep` (SAST OSS com regras TS/Nest); `eslint-plugin-security`; `pnpm audit` (já usado
  informalmente, formalizar); OWASP ZAP baseline scan **apenas contra `cmcrm-dev-01`**,
  nunca contra a instalação dedicada real.
- **Tarefas (ordem):** 1) matriz de autorização (rota × perfil × ação esperada); 2) revisão
  manual de auth/sessão/tokens; 3) revisão de autorização por objeto (IDOR — dado o
  histórico, prioridade alta) e por função; 4) revisão de isolamento multi-tenant (RLS
  bypass); 5) `semgrep` + triagem de falsos positivos; 6) revisão de uploads/integrações/
  webhooks; 7) revisão de exposição de dados em respostas de erro e em logs; 8) correção
  priorizada (crítico→alto); 9) teste de regressão para cada vulnerabilidade corrigida
  (reaproveitando infraestrutura da Fase 2); 10) revisão independente adversarial; 11)
  fechar fase.
- **Riscos:** R6 (não presumir modelo SaaS), R10 (código novo desde o Gate F sem revisão).
- **Rollback:** cada fix de segurança é commit isolado, revertível sem afetar os demais.
- **Artefatos:** `artifacts/security/fase-03/` (matriz de autorização, relatório semgrep,
  relatório ZAP baseline).
- **Evidências:** prova de exploração antes do fix (ambiente dev, dado sintético) + prova
  de que o fix bloqueia, para cada achado Alto/Crítico.
- **Critérios de aceite:** nenhuma vulnerabilidade crítica explorável conhecida; altas
  corrigidas ou aceitas formalmente; matriz de autorização validada; segredos fora do
  código; testes de segurança integrados ao CI.
- **Gate de encerramento:** revisor de segurança independente aprova.
- **Handoff para Fase 4:** matriz de autorização, lista de achados (inclusive os aceitos),
  superfície de ataque já mapeada por área (ponto de partida direto para os DFDs da F4).

### Fase 4 — Modelagem de ameaças e análise manual

- **Objetivo:** modelo de ameaças formal (STRIDE) dos fluxos reais do CMCRM, casos de
  abuso de regras de negócio testados manualmente, pentest autorizado em `cmcrm-dev-01`.
- **Escopo:** fluxos de pipeline de vendas/oportunidades, aprovações (desconto, valor
  financeiro real desde a Fase 17), agentes de IA (9 agentes, execução de tools, custo de
  IA), integrações externas (OAuth, webhooks, WhatsApp), auditoria/logs como alvo de
  ataque, exportação de dados.
- **Fora de escopo:** qualquer teste contra a instalação dedicada de cliente real; qualquer
  ataque destrutivo, de exfiltração real, ou que cause indisponibilidade mesmo em dev.
- **Diagnóstico inicial esperado:** o motor de aprovações (Fase 17) e o runtime de IA
  (Fase 10/19) são as superfícies de abuso de regra de negócio mais ricas do sistema —
  ambos movem valor real (desconto, custo de IA) e ambos já tiveram achados de segurança
  reais em fases anteriores.
- **Agentes:** `security-reviewer` (modelagem) + implementador dos testes manuais +
  revisor adversarial independente (segunda sessão, mentalidade de red team).
- **Ferramentas candidatas:** STRIDE manual; diagramas de fluxo de dados (Mermaid, já
  suportado nativamente em Artifacts — sem necessidade de ferramenta externa); OWASP ZAP /
  Burp Community para os testes manuais assistidos, só em `cmcrm-dev-01`.
- **Tarefas (ordem):** 1) inventário de ativos e classificação de dados (dado pessoal,
  financeiro, credenciais); 2) atores e perfis (usuário, admin, integração, job); 3) DFDs
  dos fluxos críticos listados no escopo; 4) fronteiras de confiança; 5) STRIDE por fluxo;
  6) casos de abuso de regra de negócio (ex.: aprovar desconto acima do próprio limite,
  manipular resultado de um agente de IA via prompt injection nas tools de leitura,
  reenviar webhook duplicado); 7) priorização por impacto×probabilidade; 8) pentest manual
  autorizado dos itens priorizados, em `cmcrm-dev-01`, dado sintético; 9) mitigação dos
  achados críticos (correção real) e plano para os demais; 10) revisão adversarial; 11)
  fechar fase.
- **Riscos:** R6 (modelo SaaS não decidido — DFDs cobrem o modelo atual, não o futuro).
- **Rollback:** mitigar 3 é código, mesmo padrão de commit/revert das fases anteriores.
- **Artefatos:** `artifacts/security/fase-04/` (DFDs, registro STRIDE, relatório de pentest
  manual, árvore de ataque para os 2-3 cenários mais críticos).
- **Evidências:** cada ameaça crítica testada tem prova de exploração (dev) e prova de
  mitigação.
- **Critérios de aceite:** ativos/fronteiras mapeados, ameaças críticas testadas e
  mitigadas ou com plano, resultados reproduzíveis, revisão adversarial concluída.
- **Gate de encerramento:** revisor adversarial aprova.
- **Handoff para Fase 5:** lista de componentes/dependências que a modelagem de ameaças
  aponta como maior superfície (prioriza onde a Fase 5 foca primeiro os scanners).

### Fase 5 — Sistema de análise e gestão de vulnerabilidades

- **Objetivo:** parar de depender de descoberta manual/pontual — colocar SAST, SCA, secret
  scanning, container/IaC scanning e SBOM rodando de forma contínua e integrada ao CI/CD,
  com triagem, SLA e dashboard.
- **Escopo:** todo `production/` + `infra/dedicated` (containers/compose) + pipeline de
  release. Reaproveita o `semgrep` já configurado na Fase 3 (não reconfigura do zero) e o
  CI da Fase 1.
- **Fora de escopo:** construir scanners do zero — usar ferramentas maduras existentes
  (regra explícita do usuário); DAST amplo fora do baseline ZAP já feito na Fase 3.
- **Diagnóstico inicial esperado:** o alerta Dependabot HIGH pendente desde 04/08 é o
  primeiro item a triar, não um achado novo a "descobrir" — já está lá esperando.
- **Agentes:** implementador DevSecOps + revisor independente + (reaproveita
  `security-reviewer` da Fase 3 para triagem de severidade).
- **Ferramentas candidatas:** `semgrep` (SAST, já da F3); `.github/dependabot.yml` +
  `pnpm audit` (SCA — formalizar o que hoje é nativo/informal); `gitleaks` (secret
  scanning, CI + pre-commit); **Trivy** (container + IaC scanning — mesmo padrão já
  validado em produção real no AEGIS v3 Fase 7, ver `project_aegis_v3_fase7_vulnerability_pack`);
  **Syft** (SBOM, formato CycloneDX/SPDX) + **Grype** (correlação SBOM×CVE); candidato para
  dashboard/triagem centralizada: **DefectDojo** (OSS, self-hostável, agrega achados de
  múltiplas ferramentas, tem workflow de triagem/SLA/supressão nativo) — avaliar
  custo operacional de hospedar mais um serviço vs. um dashboard mais simples
  (planilha/Markdown na própria matriz de achados) dado o tamanho da equipe; decisão final
  registrada como decisão de arquitetura no início da execução da fase.
- **Tarefas (ordem):** 1) triar o alerta Dependabot HIGH pendente (prioridade 1, antes de
  qualquer coisa nova); 2) formalizar `dependabot.yml`; 3) integrar `semgrep` ao CI (scan
  por PR); 4) `gitleaks` (scan por PR + histórico completo uma vez, para achados
  retroativos); 5) `Trivy` para as 3 imagens Docker (`api`/`web`/`worker`) + IaC do
  `docker-compose.yml`; 6) `Syft`+`Grype` gerando SBOM a cada release/tag; 7) normalizar e
  deduplicar achados das ferramentas na Matriz de Achados; 8) definir SLA por severidade;
  9) configurar bloqueio de release para Crítico/Alto não triado; 10) dashboard (ferramenta
  decidida no passo de arquitetura); 11) runbook operacional; 12) simular 1 vulnerabilidade
  conhecida (ex. reintroduzir uma dependência com CVE conhecido num branch de teste) para
  provar o pipeline detecta→triagem→correção→reteste ponta a ponta; 13) revisão
  independente; 14) fechar fase.
- **Riscos:** R4 (alerta pendente), R8 (contexto de build Docker = raiz do repo).
- **Rollback:** cada scanner é um job de CI independente — desativável individualmente sem
  afetar os demais.
- **Artefatos:** `artifacts/sbom/`, `artifacts/security/fase-05/`, workflows de CI novos.
- **Evidências:** SBOM real gerada, prova do teste simulado ponta a ponta, dashboard
  acessível.
- **Critérios de aceite:** scanners integrados e rodando, SBOM por release, achados
  deduplicados, SLA definido, bloqueio de release funcionando, teste simulado demonstrado.
- **Gate de encerramento:** revisor independente aprova.
- **Handoff para Fase 6:** lista de componentes críticos (prioriza instrumentação),
  pipeline de release (gancho para dashboards de release na F6).

### Fase 6 — Logs, observabilidade e análise de bugs

- **Objetivo:** sair de "zero observabilidade" para logs estruturados, métricas, tracing
  distribuído, auditoria correlacionada, error tracking com agrupamento, dashboards e
  alertas testados.
- **Escopo:** `apps/api` (instrumentação principal), `apps/web` (error tracking frontend),
  worker Temporal, integrações externas, auditoria (já existe no banco — aqui é
  correlacionar com logs/traces, não recriar).
- **Fora de escopo:** qualquer decisão de produto sobre o modelo SaaS futuro; observar
  sistemas de terceiros além do necessário para correlacionar (ex. não instrumentar o
  Keycloak/Temporal internals além do client SDK).
- **Diagnóstico inicial esperado:** hoje, um erro em produção (instalação dedicada) só é
  visível via acesso manual ao host/console — qualquer instrumentação básica já é ganho
  imediato.
- **Agentes:** implementador (instrumentação) + revisor independente + reaproveita
  `security-reviewer` para validar que nada sensível vai parar em log (regra 50 do prompt
  mestre do usuário).
- **Ferramentas candidatas:** **OpenTelemetry** (SDK Node) para traces/métricas — mesmo
  padrão já validado ponta a ponta no AEGIS v3 Fase 6 (`project_aegis_v3_fase6_observabilidade_incident_engine`),
  evita lock-in; **pino** para logging estruturado (integração nativa com Fastify, que já
  é a base de `apps/api` — mais barato que trocar para Winston); backend self-hostável
  recomendado por D5: **Grafana + Loki (logs) + Tempo (traces) + Prometheus (métricas)**,
  ou um stack unificado equivalente já disponível na infraestrutura Proxmox existente
  (avaliar reaproveitar o que já roda em `home-core-02`/AEGIS antes de provisionar novo);
  error tracking: **GlitchTip** (OSS, compatível com SDK do Sentry, self-hostável, mais
  leve que Sentry self-hosted completo).
- **Tarefas (ordem):** 1) instrumentar `apps/api` com `pino` (logs estruturados, campos
  mínimos da seção do prompt mestre, redaction de dados sensíveis por padrão); 2) OTel SDK
  em `apps/api` (traces HTTP + queries + chamadas a integrações) e propagação de
  `trace_id`/`request_id`; 3) collector + backend (Tempo/Loki/Prometheus ou equivalente);
  4) correlacionar auditoria (já existe no banco) com `request_id`/`trace_id` nos logs;
  5) error tracking (GlitchTip) capturando exceções de `apps/api` e `apps/web`, com
  fingerprint/agrupamento; 6) dashboards mínimos (saúde, latência, erros, segurança,
  bugs, negócio); 7) alertas com runbook e teste real de disparo; 8) simular 1 bug real
  (reintroduzir um bug já corrigido em fase anterior, ex. o crash de `blocks` da Fase 19
  do doc12) e provar captura→issue→correção→teste de regressão→fechamento ponta a ponta;
  9) revisão independente (incluindo checagem de vazamento de dado sensível em log); 10)
  fechar fase com relatório final consolidado do programa inteiro.
- **Riscos:** R5 (zero observabilidade hoje — volume de trabalho real).
- **Rollback:** instrumentação é aditiva (não remove código existente); desativável via
  variável de ambiente (ex. `OTEL_SDK_DISABLED=true`) sem novo deploy.
- **Artefatos:** `artifacts/logs/`, `artifacts/evidence/fase-06/` (prints de dashboard,
  trace ponta a ponta, bug simulado capturado).
- **Evidências:** trace real atravessando `web→api→worker`, bug simulado no error tracker
  com issue criada e depois fechada, alerta disparado de verdade uma vez em teste.
- **Critérios de aceite:** logs estruturados, correlação funcionando, trace ponta a ponta
  demonstrado, dashboards funcionais, alertas testados, dados sensíveis protegidos,
  error tracking funcionando com bug simulado fechado.
- **Gate de encerramento:** revisor independente aprova — **fecha o programa inteiro**.
- **Handoff:** não há próxima fase — substituído pelo Relatório Final Consolidado (seção
  18 do prompt mestre original do usuário).

---

## 5. Matriz de agentes

Mapeado para os subagentes realmente disponíveis nesta plataforma (Claude Code), não para
papéis genéricos fictícios.

| Papel do prompt mestre | Agente real | Fases | Justificativa | Revisor |
|---|---|---|---|---|
| Orquestrador Principal | sessão principal (implementador direto) | Todas | Segue o prompt da fase linha a linha, delega pesquisa ruidosa a forks/`Explore` | Revisor independente de cada fase |
| Arquiteto de Software | `architect` | 1, 2, 4 | Analisa arquitetura/hotspots sem editar — ideal para diagnóstico antes de agir | Orquestrador |
| Especialista em análise estática / Líder de Qualidade | implementador direto + `code-simplifier` para limpeza | 1 | `code-simplifier` foca em simplificação preservando comportamento | Segunda sessão / `architect` |
| Engenheiro de automação de testes | `test-engineer` | 2 | Desenha e roda a menor estratégia de teste útil — exatamente o mandato da Fase 2 | `architect` ou segunda sessão `test-engineer` |
| Engenheiro AppSec / Revisor de segurança | `security-reviewer` | 3, 4, 5 (triagem), 6 (checagem de vazamento) | Revisão de segurança sem poder de editar — força separação implementador/revisor | Segunda sessão `security-reviewer` (revisão adversarial na F4) |
| Especialista em infraestrutura/DevSecOps | `infra-reviewer` | 5 | Revisa plano de infra/scanning quanto a blast radius, rollback, observabilidade | Orquestrador |
| Pesquisa/descoberta ruidosa | fork ou `Explore` | Todas | Mantém achados fora do contexto principal até serem sintetizados | N/A (ferramenta de apoio, não decide) |
| Revisor independente geral | segunda sessão nova (sem contexto da primeira) | Todas | Garante que quem implementou não é o único a aprovar mudança crítica (regra 18 do usuário) | — |

Em projetos deste porte, um mesmo agente pode acumular funções entre fases (ex. o mesmo
`security-reviewer` atua nas Fases 3, 4 e 5), mas **nunca** aprova sozinho o que ele mesmo
implementou — se o revisor de uma fase também escreveu código nela, uma segunda revisão
independente é obrigatória antes do gate fechar.

---

## 6. Estratégia de execução

Ver `00-estrategia-de-branches.md` para o detalhamento completo (branches, commits,
revisão, rollback, evidências, matriz de achados, aceite de risco, fechamento de fase).

---

## 7. Definition of Done Global

Ver `00-definition-of-done.md`.

---

## 8. Orientação final

Esta é a Conversa 0. **Nenhuma fase foi executada.** Nenhum código foi alterado, nenhuma
ferramenta foi instalada, nenhum commit foi feito neste programa.

> Abra uma nova conversa, disponibilize os artefatos desta Conversa 0 (`docs/engineering-control/`
> e `prompts/`) e cole o Prompt da Fase 1 (`prompts/fase-01-qualidade.md`). Não execute a
> Fase 1 nesta conversa.
