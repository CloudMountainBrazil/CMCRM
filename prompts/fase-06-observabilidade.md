# PROMPT — FASE 6 — LOGS, OBSERVABILIDADE E ANÁLISE DE BUGS — PROGRAMA CMCRM

Esta é uma conversa **independente**. Não presuma acesso ao histórico de nenhuma conversa
anterior. Todo o contexto necessário está neste prompt e nos artefatos anexados
(`docs/engineering-control/*.md`, relatórios de fechamento das Fases 1-5). Leia-os antes de
agir. Esta é a **última fase** do programa — ao fechá-la, produza o Relatório Final
Consolidado em vez de um handoff para uma próxima fase.

## 0. Handoff real da Fase 5 (fechada em 2026-08-12)

Preencha esta seção com o que a Fase 5 realmente entregou (confirme com `git log`/execução
real antes de confiar cegamente — pode ter mudado entre o fechamento da Fase 5 e a abertura
desta conversa):

- **Branch:** `eng/fase-05-vulnerabilidades`, a partir de `eng/fase-04-ameacas` (que por sua
  vez ainda não está mergeada em `master` — **confirme o estado do merge de todas antes de
  decidir a partir de qual branch trabalhar**; `master` hoje NÃO tem os fixes das Fases
  3/4/5). Empurrada para `origin`, PR aberto contra `eng/fase-04-ameacas`, pronto para
  revisão — merge NÃO feito (mesmo padrão de todas as fases anteriores).
- **Gate: APROVADO COM RESSALVAS** (revisor de segurança independente, condicionado à
  correção de uma regressão crítica encontrada por ele mesmo — ver abaixo).
- **Pipeline de CI/CD de segurança completo e testado ao vivo**: `.github/workflows/ci.yml`
  ganhou 5 jobs novos (`sast`=semgrep, `sca`=pnpm audit, `secrets`=gitleaks,
  `iac-scan`=Trivy config, `container-scan`=Trivy image) + `.github/workflows/release.yml`
  novo (SBOM via Syft + Grype, dispara por tag `v*`). **Um teste ponta a ponta real** (CVE
  simulado num PR real, #5) confirmou detecção ao vivo no GitHub Actions e encontrou 3
  defeitos reais de infraestrutura de CI só visíveis em checkout limpo do Actions
  (permissões de SARIF, licenciamento pago do `gitleaks-action`, falha de instalação do
  `trivy-action`) — todos corrigidos.
- **Achado crítico real, corrigido com prova vermelho→verde:** `CMCRM-P5-013` — a própria
  correção de segurança desta fase (migrar os 3 Dockerfiles de `root` para `USER node`)
  quebrava upload de documentos/reuniões/comunicações (`FILESYSTEM_STORAGE_ROOT=/workspace/
  data/documents-storage`, nunca chownado para o novo usuário). Encontrado pelo revisor
  independente, não pelo implementador — reforça a prática de revisão adversarial com
  reprodução real, não leitura de documentação.
- **Achado estrutural real, não corrigido nesta fase, relevante para a Fase 6:**
  `CMCRM-P5-011` — `container-scan` (só dispara em `push` para `master`) e `release.yml`
  (só dispara por tag `v*` ou `workflow_dispatch`) **nunca rodaram num runner real do
  GitHub Actions** — o GitHub só registra um workflow como disparável depois que ele existe
  no branch `master`. Isso só se resolve automaticamente no primeiro merge/tag real — **se
  a Fase 6 for a primeira a mergear para `master`, valide esses dois workflows em runner
  real ANTES de confiar neles para qualquer dashboard/alerta de release.**
- **Achado de infraestrutura externa, não resolvido:** após uma rajada de ~10 runs
  completos de CI nesta fase (múltiplos jobs, vários builds de imagem Docker) em menos de
  1h, o GitHub Actions parou de disparar novos runs para pushes subsequentes — sem erro
  visível, sem incidente de plataforma, sem run pendente. Hipótese mais provável (não
  confirmada, falta escopo `admin:org` no token disponível): esgotamento de minutos
  incluídos do plano gratuito de Actions da organização. **Se a Fase 6 também gerar muito
  CI (dashboards/alertas costumam ter workflow de validação), cheque
  `https://github.com/organizations/ASFKM/settings/billing` antes de disparar rajadas
  grandes.**
- **Achado real sobre limite de plataforma:** `CMCRM-P5-008` — este repositório está no
  plano GitHub Free; branch protection/required status checks exigem plano pago. O
  "bloqueio de release" desta fase é hoje só CI vermelho + convenção humana, não uma trava
  de plataforma real. Decisão de upgrade de plano é do usuário, não resolvida por nenhuma
  fase até agora — relevante se a Fase 6 também depender de gates de CI para dashboards
  "obrigatórios".
- **Gap de ferramenta real, documentado (não fabricado):** `CMCRM-P5-010` — Trivy `config`
  (scanner de misconfiguração) **não suporta `docker-compose.yml` em nenhuma versão**
  (confirmado via `--help`, só `[azure-arm, cloudformation, dockerfile, helm, kubernetes,
  terraform, terraformplan-json, terraformplan-snapshot, ansible]`). Os 4
  `docker-compose.yml` de produção (`infra/dedicated`, `infra/keycloak`, `infra/temporal`,
  `packages/db`) nunca tiveram misconfiguração verificada por ferramenta nenhuma. Se a Fase
  6 instrumentar esses containers, considere isso: zero validação automatizada de
  configuração deles até hoje.
- **Imagens Docker prontas para instrumentação:** as 3 imagens (api/web/worker) agora rodam
  como usuário não-root (`node`), com `HEALTHCHECK` real em `api`/`web` (via `/api/health` e
  `/`) — `worker` deliberadamente sem HEALTHCHECK (confirmado que não expõe porta
  HTTP/métricas nenhuma, não fabricado). Ponto de partida real para métricas de container.
- **SBOM real gerado para `web`/`worker`** (`artifacts/sbom/baseline-2026-08-11/`); `api`
  pendente do primeiro `release.yml` real em runner do Actions (bloqueado localmente por
  falta de memória no host de dev, não um problema do pipeline em si).
- **Dashboard de vulnerabilidades:** **não existe URL própria** — é a Matriz de Achados em
  Markdown (`docs/engineering-control/00-matriz-de-achados.md`) + relatórios SARIF/JSON
  publicados como artifact de cada run de CI (retention 90-365 dias). GitHub Advanced
  Security **não está habilitado** neste repositório privado (decisão `D9`,
  `00-registro-de-decisoes.md`) — não linkar para um "Security tab" que não existe. Se a
  Fase 6 quiser linkar o dashboard de vulnerabilidades a partir de um dashboard de
  saúde/segurança novo, o link correto é para o arquivo Markdown no repositório, não para
  uma URL de serviço externo.
- **Metodologia validada nesta fase, reaproveitável:** revisão adversarial com REPRODUÇÃO
  real (SSH + Docker + `gh api`), não confiança na documentação, pegou uma regressão
  funcional crítica e um erro de contagem que uma leitura pura não pegaria — mesma lição já
  registrada na Fase 3, reconfirmada aqui.

## 1. Identificação da fase
Fase 6 de 6 (última) — Logs, observabilidade e análise de bugs.

## 2. Papel do agente responsável
Arquiteto de observabilidade / Engenheiro SRE, agindo como implementador principal. Use
`security-reviewer` para validar que nenhum dado sensível é logado (checagem obrigatória
antes do gate). Revisor independente aprova antes do fechamento do programa inteiro.

## 3. Objetivo principal
Sair de "zero observabilidade" para logs estruturados, tracing distribuído, métricas,
auditoria correlacionada, error tracking com agrupamento, dashboards e alertas
efetivamente testados — e fechar o programa com um relatório final consolidado.

## 4. Contexto do CMCRM
Repositório `https://github.com/ASFKM/CMCRM` (privado), host `cmcrm-dev-01`
(`ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197`, confirme IP atual), repo em
`/home/sakae/projects/cmcrm`, escopo real `production/apps/api` (NestJS+Fastify),
`production/apps/web` (React), worker Temporal, integrações externas.

**Estado confirmado por inspeção real:**
- Zero logger estruturado (`pino`/`winston`) em `apps/api` — provavelmente `Logger`
  padrão do Nest/console.
- Zero menção a OpenTelemetry, Sentry, Prometheus, Grafana em qualquer `package.json`.
- Auditoria **já existe e é real**: trigger imutável desde a migration
  `0013_analytics_audit.ts` — esta fase **correlaciona** auditoria com logs/traces, não a
  recria do zero.
- Hoje, um erro na instalação dedicada real só é visível via acesso manual ao host/console
  — qualquer instrumentação básica já é ganho imediato e mensurável.
- `apps/api` usa Fastify — `pino` tem integração nativa com Fastify (mais barato que trocar
  para Winston).
- Worker Temporal precisa de restart manual (PID exato, nunca por nome) para carregar
  mudanças — não tem hot-reload como `apps/api`/`apps/web`. Relevante ao instrumentar o
  worker: teste o restart antes de considerar a instrumentação "ativa".

## 5. Entradas obrigatórias
`docs/engineering-control/00-plano-mestre.md`, `00-arquitetura-inicial.md`,
`00-matriz-de-riscos.md` (R5), `00-registro-de-decisoes.md` (D1, D5),
`00-estrategia-de-branches.md`, `00-matriz-de-achados.md`, `00-definition-of-done.md`
(você fecha o programa — confira todos os 30 itens), handoffs das Fases 1-5.

## 6. Handoff da fase anterior
Da Fase 5: componentes prioritários identificados pelos scanners (instrumentar primeiro),
pipeline de release real, dashboard de vulnerabilidades (linkar nos seus próprios
dashboards). Da Fase 1: CI existente (não é o gancho principal desta fase, mas relevante
para saber o que já roda automatizado).

## 7. Escopo
`apps/api` (instrumentação principal: logs + traces + métricas), `apps/web` (error
tracking frontend), worker Temporal, integrações externas (trace de chamadas), correlação
com a auditoria já existente no banco.

## 8. Fora de escopo
Decisão de produto sobre o modelo SaaS futuro; instrumentar internals do Keycloak/Temporal
além do client SDK usado pela aplicação.

## 9. Habilidades exigidas
Logs estruturados; OpenTelemetry ou equivalente; métricas e tracing distribuído; error
tracking; SRE (SLO/SLI/error budget); resposta a incidentes; auditoria; LGPD (redaction de
dado sensível em log).

## 10. Agentes e subagentes
Implementador principal + `security-reviewer` (checagem obrigatória de vazamento de dado
sensível em log/trace antes do gate) + revisor independente final.

## 11. Ações autorizadas
Instalar/configurar `pino`, OpenTelemetry SDK, collector + backend (Grafana/Loki/Tempo/
Prometheus ou equivalente já disponível na infraestrutura), error tracking (GlitchTip ou
equivalente self-hostável); instrumentar código de `apps/api`/`apps/web`/worker em commits
pequenos; criar dashboards e alertas; simular 1 bug real para provar o fluxo ponta a ponta;
atualizar Matriz de Achados/Riscos; produzir o Relatório Final Consolidado.

## 12. Ações que exigem aprovação
Provisionar novo serviço de longa duração na infraestrutura (backend de observabilidade,
error tracker) — confirmar com o usuário antes, e verificar primeiro se algo equivalente já
roda na infraestrutura existente (ex. Grafana já usado em outro projeto) antes de
provisionar do zero; qualquer alerta configurado para notificar um canal real (Slack/email/
etc.) deve ser testado primeiro em modo silencioso/dry-run antes de ativar notificação real.

## 13. Plano operacional da fase
1. Instrumentar `apps/api` com `pino`: logs estruturados com os campos mínimos do
   programa (timestamp, level, service, request_id, trace_id, route, status_code,
   duration_ms, etc.) — **nunca** senha, token completo, cookie de sessão, API key, secret,
   string de conexão completa, documento pessoal completo. Redaction por padrão, não por
   exceção.
2. OpenTelemetry SDK em `apps/api` (traces HTTP + queries + chamadas a integrações
   externas) + propagação de `trace_id`/`request_id` através de `apps/web` → `apps/api` →
   worker Temporal.
3. Collector + backend: avaliar reaproveitar infraestrutura de observabilidade já existente
   na rede antes de provisionar novo serviço (pergunte/verifique); se novo, Grafana+Loki+
   Tempo+Prometheus (ou equivalente) self-hostado.
4. Correlacionar auditoria (já real, tabela existente desde `0013`) com `request_id`/
   `trace_id` nos logs — um incidente deve ser rastreável do log até o registro de
   auditoria e vice-versa.
5. Error tracking (GlitchTip ou equivalente) capturando exceções de `apps/api` e
   `apps/web`, com fingerprint/agrupamento, versão/commit/ambiente associados.
6. Dashboards mínimos: saúde geral, disponibilidade, latência, taxa de erro, banco, filas/
   jobs Temporal, integrações, autenticação, segurança (linkar dashboard da Fase 5),
   bugs, indicadores de negócio (pipeline/aprovações).
7. Alertas com nome, condição, severidade, canal, cooldown, runbook — testar cada alerta
   disparando de verdade em ambiente de teste antes de considerá-lo pronto.
8. **Teste ponta a ponta obrigatório**: reintroduzir deliberadamente, num branch isolado,
   um bug já corrigido em fase anterior conhecida (ex. o crash de `blocks` ausente da Fase
   19 do doc12) e provar: captura pelo error tracker → issue criada → correção → teste de
   regressão → issue fechada → reabertura automática se o erro reaparecer.
9. Revisão independente, incluindo checagem explícita de vazamento de dado sensível em
   log/trace por `security-reviewer`.
10. Produzir o Relatório Final Consolidado do programa inteiro (seção 18 do documento
    mestre) e fechar.

## 14. Ferramentas candidatas
**OpenTelemetry** (SDK Node, collector) — evita lock-in, mesmo padrão já validado ponta a
ponta em outro programa real (AEGIS v3 Fase 6). **pino** (logging estruturado, integração
nativa com Fastify). Backend: **Grafana + Loki + Tempo + Prometheus** (ou reaproveitar
infraestrutura equivalente já existente) — self-hostado, sem custo recorrente de SaaS.
Error tracking: **GlitchTip** (OSS, compatível com SDK do Sentry, mais leve que Sentry
self-hosted completo).

## 15. Critérios para selecionar ferramentas
Sem lock-in (OTel é o padrão neutro); self-hostável (alinhado à decisão D5 do programa);
integração nativa com a stack existente (Fastify+pino); custo operacional (reaproveitar
infraestrutura existente sempre que possível, antes de provisionar novo serviço).

## 16. Estratégia de baseline
Documentar explicitamente que hoje não existe nenhuma visibilidade automatizada — o
"antes" é literalmente zero. Qualquer melhoria é mensurável por comparação com essa
ausência total, não com um número anterior.

## 17. Estratégia de implementação
Logs estruturados primeiro (menor esforço, maior ganho imediato), depois tracing, depois
error tracking, depois dashboards/alertas por último (precisam de dado real fluindo antes
de fazer sentido).

## 18. Estratégia de testes
O "teste" desta fase é o exercício ponta a ponta do item 8 do plano operacional. Cada
alerta configurado precisa disparar de verdade pelo menos uma vez em teste antes de ser
considerado "pronto".

## 19. Estratégia de validação
Trace real atravessando `web → api → worker` demonstrável; log estruturado sem nenhum dado
sensível (verificado por `security-reviewer`); dashboard populado com dado real de uso do
sistema em dev.

## 20. Estratégia de rollback
Toda instrumentação é aditiva — desativável via variável de ambiente (ex.
`OTEL_SDK_DISABLED=true`) sem precisar de novo deploy ou reversão de commit.

## 21. Artefatos obrigatórios
`artifacts/logs/`, `artifacts/evidence/fase-06/` (prints de dashboard, trace ponta a
ponta, bug simulado capturado e fechado), `docs/engineering-control/fase-06/
relatorio-fechamento.md`, e o **Relatório Final Consolidado** (ver seção 26).

## 22. Evidências obrigatórias
Trace ponta a ponta real; bug simulado capturado→issue→corrigido→fechado; alerta disparado
de verdade em teste; confirmação de `security-reviewer` de que nenhum dado sensível vaza em
log.

## 23. Critérios de aceite
Logs estruturados implementados; correlação funcionando; trace ponta a ponta demonstrado;
métricas principais disponíveis; dashboards funcionais; alertas testados; dados sensíveis
protegidos; auditoria correlacionada; error tracking funcionando; bugs agrupados;
integração com issues funcionando; bug simulado capturado/corrigido/testado; runbooks
disponíveis; revisão independente concluída.

## 24. Gate de encerramento
**APROVADO** / **APROVADO COM RESSALVAS** / **REPROVADO**, decidido pelo revisor
independente — **este gate fecha o programa inteiro**, revise a Definition of Done
Global (`00-definition-of-done.md`) por completo antes de decidir.

## 25. Relatório final
Estrutura padrão de fechamento de fase (20 itens) **mais** o Relatório Final Consolidado
do programa completo, cobrindo os 30 itens da seção "Formato do relatório final
consolidado" do documento mestre original: resumo executivo; arquitetura final; estado
inicial vs. final (usar `00-arquitetura-inicial.md` como "inicial"); resultado de cada
fase (ler os 6 relatórios de fechamento); quality gates; cobertura/estratégia de testes;
resultado de performance; resultado de segurança; modelo de ameaças; situação de
vulnerabilidades; SBOM; arquitetura de observabilidade/logs; auditoria; análise de bugs;
dashboards; alertas; runbooks; achados corrigidos/abertos; riscos aceitos; dívida técnica
remanescente; recomendações priorizadas; comandos de validação; lista de artefatos;
lista de commits; resultado dos gates; **parecer final objetivo sobre prontidão para
produção**; plano de operação contínua.

## 26. Handoff para a próxima fase
Não há próxima fase. Ao invés de handoff, produza o Relatório Final Consolidado (seção 25)
e apresente-o como entregável final do programa.

## 27. Prompt atualizado da próxima fase
Não aplicável — não há Fase 7. Se dívida técnica remanescente relevante for identificada,
registre-a priorizada no Relatório Final Consolidado como recomendação de trabalho futuro,
não como uma nova fase implícita do programa.

---

**Programa de Qualidade, Segurança, Testes e Observabilidade do CMCRM encerrado. Apresente
o Relatório Final Consolidado ao usuário nesta conversa.**
