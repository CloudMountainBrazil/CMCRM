# PROMPT — FASE 5 — SISTEMA DE ANÁLISE E GESTÃO DE VULNERABILIDADES — PROGRAMA CMCRM

Esta é uma conversa **independente**. Não presuma acesso ao histórico de nenhuma conversa
anterior. Todo o contexto necessário está neste prompt e nos artefatos anexados
(`docs/engineering-control/*.md`, relatórios de fechamento das Fases 1, 3 e 4). Leia-os
antes de agir. Conclua e valide esta fase (gate) antes de iniciar qualquer outra. **Não
construa scanners do zero** — a missão é integrar, normalizar, governar e automatizar
ferramentas maduras existentes.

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
- **Item de prioridade 1, antes de qualquer coisa nova nesta fase:** existe 1 alerta
  Dependabot HIGH pendente desde 04/08/2026 (primeiro push ao GitHub), **nunca
  investigado**. Triar isso é o primeiro passo real desta fase, não uma descoberta nova.
- Sem `.github/dependabot.yml` (alerts nativos ativos via dependency graph, sem
  configuração formal).
- Sem `semgrep` até esta fase — **a menos que a Fase 3 já o tenha configurado**: confira o
  handoff da Fase 3 antes de reconfigurar do zero; se já existe, apenas integre ao CI e
  reaproveite as regras.
- Sem gitleaks/trufflehog, sem Trivy, sem SBOM, sem dashboard de vulnerabilidades.
- Contexto de build Docker (`infra/dedicated`) = raiz do repo inteiro, por causa da
  dependência em `prototype/packages/design-system` — isso amplia a superfície do que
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
1. Triar o alerta Dependabot HIGH pendente (prioridade 1) — determinar se é explorável no
   contexto real do CMCRM, corrigir ou aceitar formalmente.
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
