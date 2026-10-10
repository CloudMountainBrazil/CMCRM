# PROMPT — FASE 5 — SISTEMA DE ANÁLISE E GESTÃO DE VULNERABILIDADES — PROGRAMA CMCRM

Esta é uma conversa **independente**. Não presuma acesso ao histórico de nenhuma conversa
anterior. Todo o contexto necessário está neste prompt e nos artefatos anexados
(`docs/engineering-control/*.md`, relatórios de fechamento das Fases 1, 3 e 4). Leia-os
antes de agir. Conclua e valide esta fase (gate) antes de iniciar qualquer outra. **Não
construa scanners do zero** — a missão é integrar, normalizar, governar e automatizar
ferramentas maduras existentes.

## 0. Handoff real da Fase 4 (fechada em 2026-08-11)

Preencha esta seção com o que a Fase 4 realmente entregou (confirme com `git log`/execução
real antes de confiar cegamente — pode ter mudado entre o fechamento da Fase 4 e a abertura
desta conversa):

- **Branch:** `eng/fase-04-ameacas`, a partir de `eng/fase-03-seguranca` (que por sua vez
  ainda não está mergeada em `master` — **confirme o estado do merge das duas antes de
  decidir a partir de qual branch trabalhar**; `master` hoje NÃO tem nem os fixes da Fase 3
  nem os da Fase 4). Empurrada para `origin`, PR
  [`#4`](https://github.com/ASFKM/CMCRM/pull/4) aberto contra `eng/fase-03-seguranca`,
  pronto para revisão — merge NÃO feito (mesmo padrão de todas as fases anteriores).
- **Gate: APROVADO COM RESSALVAS** (revisor de segurança adversarial independente, que
  reverteu a correção aplicada nesta fase e reproduziu a prova vermelho→verde por conta
  própria, em vez de confiar na palavra do implementador).
- **Modelo de ameaças formal completo** (primeiro do programa — não existia antes):
  `artifacts/security/fase-04/modelo-de-ameacas.md` — ativos/atores classificados, DFDs
  Mermaid + STRIDE para os 5 fluxos de maior risco (aprovações, agentes de IA,
  integrações/webhooks, auditoria, relatórios), 4 casos de abuso de regra de negócio,
  priorização, árvore de ataque para os 2 cenários mais críticos. **Use isso como mapa de
  prioridade real para onde apontar os scanners desta fase**, não redescubra a superfície
  do zero.
- **1 achado crítico corrigido com prova vermelho→verde real:** `CMCRM-P3-008` (Médio) —
  tools de IA terminais (`submit_account_analysis`/`submit_ai_report`,
  `infra/temporal/src/ai/agent-runtime.ts`) despachadas sem checar
  `definition.canSubmitAnalysis`/`canSubmitReport`. Corrigido, commit `772c5e6`, teste novo
  `infra/temporal/test/agent-runtime.spec.ts`.
- **Achado Alto NOVO, ainda aberto, exigindo decisão do usuário:** `CMCRM-P4-001` — o
  motor de aprovações (`apps/api/src/modules/proposals/proposals.service.ts:436-454`,
  `markItemDiscountApproved`) não aplica nenhum teto de magnitude ao aprovar um desconto —
  só o caminho de REJEIÇÃO capa ao `discount_approval_threshold_percent` da organização.
  Confirmado por execução real (`apps/api/test/integration/approvals.spec.ts`, 5/5,
  rerodado duas vezes de forma independente). **Não é um bug de autorização** (o guard que
  decide QUEM pode aprovar funciona corretamente) — é ausência de um segundo nível de
  alçada por VALOR. Hoje qualquer `gestor-comercial` aprova sozinho até 100% de desconto.
  **Não é responsabilidade da Fase 5 corrigir isso** (é decisão de regra de negócio
  financeira, mesmo padrão do `CMCRM-P3-023`), mas se a triagem de dependências desta fase
  tocar `proposals`/`approvals` por qualquer motivo, não presuma que a autorização ali já
  está completa só porque o guard existe.
- **`CMCRM-P4-002`** — reconfirmação do `CMCRM-P3-021` (Google Pub/Sub sem checar
  `email`/`email_verified` do token OIDC) com cadeia de exploração completa documentada.
  Inerte hoje (variável de ambiente não configurada em nenhuma instalação real) — sem
  trabalho de correção novo, só referência cruzada.
- **Riscos herdados da Fase 3 ainda abertos, sem mudança nesta fase:** `CMCRM-P3-005`
  (Alto, `withScheduler()` sem recorte de coluna — mitigado por controle compensatório,
  não eliminado estruturalmente; migração de views `security_barrier` segue candidata para
  esta Fase 5 ou a próxima) e `CMCRM-P3-023` (Alto, Keycloak `start-dev`+HTTP em claro —
  ainda aguardando decisão do usuário, não tratado na Fase 4).
- **Estado REAL do achado `CMCRM-P5-000` (o alerta Dependabot HIGH mencionado como
  pendente desde 04/08/2026 nas versões anteriores deste prompt):** **verificado via `gh
  api repos/ASFKM/CMCRM/dependabot/alerts` em 2026-08-11 — TODOS os 18 alertas já
  registrados no repositório (incluindo o HIGH original de `brace-expansion`, `#1`,
  criado 2026-08-04) aparecem com `state: "fixed"`. Não há nenhum alerta aberto hoje.**
  Isso NÃO significa que a triagem formal (seção 13, item 1 do plano abaixo) vira
  desnecessária — significa que o item de prioridade 1 muda de "investigar e corrigir um
  HIGH pendente" para "**confirmar que os 18 alertas realmente foram corrigidos por
  atualização de dependência real (não só por remoção do manifest/pacote não mais usado)
  e documentar a causa raiz de cada um antes de fechar a triagem**" — não pule essa
  verificação só porque o GitHub já marcou como "fixed" automaticamente (o `state: fixed`
  do Dependabot é baseado em não encontrar mais a versão vulnerável no lockfile mais
  recente, não é uma confirmação de que alguém revisou o achado).
- **Metodologia validada nesta fase, reaproveitável:** para achados de autorização/regra
  de negócio, a suíte de testes de integração real (Supertest + NestJS real + Postgres
  real, só `JwtAuthGuard` mockado — padrão D8) é uma forma de prova mais forte e mais
  rápida de montar do que provisionar uma credencial Keycloak sintética nova para testar
  via HTTP direto — considere isso ao desenhar o teste ponta a ponta do item 13 do plano
  operacional desta fase.

## 1. Identificação da fase
Fase 5 de 6 — Sistema de análise e gestão de vulnerabilidades.

## 2. Papel do agente responsável
Arquiteto DevSecOps / Gestor de vulnerabilidades, agindo como implementador principal. Use
`infra-reviewer` para revisar blast radius/rollback/observabilidade do que for adicionado
ao pipeline, e `security-reviewer` para a triagem de severidade dos achados. Revisor
independente aprova antes do gate.

## 3. Objetivo principal
Colocar SAST, SCA, secret scanning, container/IaC scanning e SBOM rodando de forma
contínua e integrada ao CI/CD do CMCRM, com achados normalizados/deduplicados, SLA de
correção, bloqueio de release para o que for crítico, e dashboard operacional.

## 4. Contexto do CMCRM
Repositório `https://github.com/ASFKM/CMCRM` (privado), host `cmcrm-dev-01`
(`ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197`, confirme IP atual), repo em
`/home/sakae/projects/cmcrm`, escopo real `production/` + `production/infra/dedicated`
(3 imagens Docker: `api`, `web`, `worker`, + `docker-compose.yml`).

**Estado confirmado por inspeção real:**
- **Item de prioridade 1, antes de qualquer coisa nova nesta fase (`CMCRM-P5-000`,
  atualizado pela Fase 4 — ver seção 0):** os 18 alertas Dependabot já registrados no
  repositório (incluindo o HIGH original pendente desde 04/08/2026) aparecem hoje como
  `state: "fixed"` no GitHub — **verificado via `gh api` em 2026-08-11, não presumido**.
  O trabalho de prioridade 1 não é mais "investigar um HIGH pendente", é **auditar a causa
  raiz de cada um dos 18** (upgrade real de dependência vs. remoção de pacote não mais
  usado vs. falso positivo do dependency graph) e documentar formalmente antes de seguir —
  o `state: fixed` automático do GitHub não é uma triagem humana.
- Sem `.github/dependabot.yml` (alerts nativos ativos via dependency graph, sem
  configuração formal).
- Sem `semgrep` até esta fase — **a menos que a Fase 3 já o tenha configurado**: confira o
  handoff da Fase 3 antes de reconfigurar do zero; se já existe, apenas integre ao CI e
  reaproveite as regras.
- Sem gitleaks/trufflehog, sem Trivy, sem SBOM, sem dashboard de vulnerabilidades.
- Contexto de build Docker (`infra/dedicated`) = raiz do repo inteiro, por causa da
  dependência em `o design system, antes da promoção` — isso amplia a superfície do que
  entra na imagem/contexto de build; audite `.dockerignore` como parte do container
  scanning.
- CI mínimo (lint/typecheck/build) já deve existir desde a Fase 1 — você adiciona jobs a
  esse mesmo workflow, não cria um novo do zero.

## 5. Entradas obrigatórias
`docs/engineering-control/00-plano-mestre.md`, `00-arquitetura-inicial.md`,
`00-matriz-de-riscos.md` (R4, R8), `00-registro-de-decisoes.md` (D1, D5),
`00-estrategia-de-branches.md`, `00-matriz-de-achados.md`, handoffs das Fases 1, 3 e 4
(componentes prioritários apontados pela modelagem de ameaças).

## 6. Handoff da fase anterior
Da Fase 4: componentes/dependências apontados como maior superfície de risco (prioriza
onde você foca primeiro). Da Fase 3: se `semgrep` já foi configurado, reaproveite. Da
Fase 1: nome exato do workflow de CI e dos jobs existentes.

## 7. Escopo
Todo `production/` + `infra/dedicated` (containers/compose) + pipeline de release. SAST,
SCA, secret scanning, container scanning, IaC scanning, SBOM, triagem/SLA/dashboard.

## 8. Fora de escopo
Construir scanner próprio; DAST amplo além do baseline ZAP já feito na Fase 3 (se precisar
de mais, é uma decisão nova, não implícita nesta fase).

## 9. Habilidades exigidas
DevSecOps e CI/CD; SAST/SCA/DAST/secret scanning/container scanning/IaC scanning; SBOM e
segurança de cadeia de fornecimento; gestão do ciclo de vida de vulnerabilidades.

## 10. Agentes e subagentes
Implementador principal + `infra-reviewer` (blast radius do que entra no pipeline) +
`security-reviewer` (triagem de severidade, reaproveitando o da Fase 3 se possível) +
revisor independente final.

## 11. Ações autorizadas
Triar o alerta Dependabot HIGH pendente; criar `.github/dependabot.yml`; integrar
`semgrep`/`gitleaks`/Trivy/Syft/Grype ao CI; gerar SBOM por tag/release; criar/configurar
dashboard (ferramenta a decidir — ver seção 14); definir SLA por severidade e configurar
bloqueio de release para Crítico/Alto não triado; atualizar Matriz de Achados/Riscos.

## 12. Ações que exigem aprovação
Instalar e operar um serviço adicional de longa duração (ex. DefectDojo) no host ou em
outro lugar da infraestrutura — isso tem custo operacional recorrente, precisa de decisão
explícita do usuário antes de provisionar; qualquer scan que atinja a instalação dedicada
real (todo scan desta fase roda contra `cmcrm-dev-01`/CI, nunca contra produção real).

## 13. Plano operacional da fase
1. Triar os 18 alertas Dependabot já marcados `fixed` pelo GitHub (prioridade 1,
   `CMCRM-P5-000` — ver seção 0) — confirmar causa raiz real de cada um (upgrade real vs.
   remoção de pacote vs. falso positivo), não presumir que "fixed" automático equivale a
   triagem concluída.
2. Formalizar `.github/dependabot.yml` (updates automáticos + agrupamento razoável).
3. Confirmar se `semgrep` já existe (Fase 3); se não, configurar; integrar como job de CI
   por PR.
4. `gitleaks`: scan do histórico completo uma vez (achados retroativos) + job de CI por PR
   dali em diante.
5. Auditar `.dockerignore`/contexto de build antes de rodar container scanning (fecha R8
   primeiro, senão o scan mede uma superfície inflada).
6. `Trivy` nas 3 imagens (`api`/`web`/`worker`) + `docker-compose.yml`/IaC.
7. `Syft` gerando SBOM (CycloneDX) a cada tag/release + `Grype` correlacionando contra CVEs.
8. Normalizar/deduplicar achados das ferramentas na Matriz de Achados (um achado real pode
   aparecer em mais de uma ferramenta — não duplicar entrada).
9. Definir SLA por severidade (ex. Crítico: dias; Alto: semanas — valores concretos a
   decidir e registrar, não deixar vago).
10. Configurar bloqueio de release/merge para achado Crítico/Alto não triado.
11. Decidir e configurar dashboard: avaliar DefectDojo (self-hostável, completo, mas é mais
    um serviço para operar) vs. um dashboard simples derivado da própria Matriz de Achados
    (Markdown/planilha, menor custo operacional). Decisão registrada em
    `00-registro-de-decisoes.md` antes de implementar.
12. Runbook operacional (como triar, corrigir, retestar, aceitar risco).
13. **Teste ponta a ponta**: reintroduzir deliberadamente uma dependência com CVE conhecido
    num branch de teste isolado, provar que o pipeline detecta → gera achado → é triado →
    corrigido (removendo a dependência) → retestado → fechado. Nunca fazer isso em
    `master` nem perto de deploy real.
14. Revisão independente.
15. Relatório de fechamento e handoff.

## 14. Ferramentas candidatas
`semgrep` (SAST, reaproveitar da Fase 3 se existir); `.github/dependabot.yml` + `pnpm
audit` (SCA); `gitleaks` (secret scanning); **Trivy** (container + IaC — mesmo padrão já
validado em produção real no programa AEGIS); **Syft** (SBOM) + **Grype** (correlação);
dashboard: **DefectDojo** (completo, mais custo operacional) ou Matriz de Achados
como dashboard mínimo (menor custo, decisão default se não houver justificativa forte para
mais um serviço).

## 15. Critérios para selecionar ferramentas
Maturidade e manutenção ativa; gratuito/OSS; funciona on-premises (sem enviar código para
SaaS externo); exporta dado em formato padrão (CycloneDX/SPDX para SBOM, SARIF para
achados de código — facilita consumo pelo GitHub Security tab nativamente); custo
operacional de mais um serviço rodando (pesa contra ferramentas "completas" como
DefectDojo se a equipe for pequena).

## 16. Estratégia de baseline
Rodar cada scanner uma vez, isolado, antes de integrar ao CI, para capturar o volume real
de achados "antes" (evita que o primeiro PR real vire uma avalanche de achados
misturados com o trabalho do PR).

## 17. Estratégia de implementação
Um scanner por vez, cada um como job de CI independente (facilita isolar/desativar sem
afetar os demais). SBOM e dashboard por último, depois que os scanners já estão
produzindo achados normalizados para popular.

## 18. Estratégia de testes
O "teste" desta fase é o exercício ponta a ponta do item 13 do plano operacional —
vulnerabilidade simulada → detecção → triagem → correção → reteste → fechamento,
documentado com evidência de cada etapa.

## 19. Estratégia de validação
SBOM real gerada e válida (formato correto, abre em ferramenta padrão); dashboard
acessível e populado com achados reais; achados deduplicados corretamente (mesmo CVE
reportado por duas ferramentas vira uma linha, não duas).

## 20. Estratégia de rollback
Cada scanner é job de CI independente — desativável comentando o job, sem afetar os
demais. Se o bloqueio de release for excessivamente restritivo no início, ajustar o limiar
(não desativar o scanner inteiro).

## 21. Artefatos obrigatórios
`artifacts/sbom/` (SBOM por release), `artifacts/security/fase-05/` (relatórios de cada
scanner, resultado do teste ponta a ponta), `.github/dependabot.yml`, workflows de CI
novos, `docs/engineering-control/fase-05/relatorio-fechamento.md`, runbook operacional.

## 22. Evidências obrigatórias
SBOM real gerada; prova completa do teste ponta a ponta (detecção→correção→reteste);
dashboard acessível; triagem documentada do alerta Dependabot original.

## 23. Critérios de aceite
Ferramentas selecionadas e justificadas; scanners integrados e automatizados; resultados
centralizados/correlacionados; SBOM por release; achados deduplicados; SLA definido;
bloqueio de release funcionando; dashboard disponível; runbook criado; teste de
vulnerabilidade simulada demonstrado; revisão independente concluída.

## 24. Gate de encerramento
**APROVADO** / **APROVADO COM RESSALVAS** / **REPROVADO**, decidido pelo revisor
independente.

## 25. Relatório final
Estrutura padrão de fechamento (20 itens). Salvar em
`docs/engineering-control/fase-05/relatorio-fechamento.md`.

## 26. Handoff para a próxima fase
Lista de componentes críticos identificados pelos scanners (prioriza onde a Fase 6
instrumenta primeiro); pipeline de release configurado (gancho para dashboards de release
da Fase 6); estado do SLA/dashboard.

## 27. Prompt atualizado da próxima fase
Gerar `prompts/fase-06-observabilidade.md` atualizado incorporando: componentes
prioritários dos scanners, pipeline de release real, e o nome/URL do dashboard de
vulnerabilidades (para a Fase 6 linkar nos seus próprios dashboards de saúde/segurança).

---

**Esta fase foi encerrada. Abra uma nova conversa, forneça o handoff e os artefatos
indicados, e utilize o Prompt Atualizado da Fase 6.**
