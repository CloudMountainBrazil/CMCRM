# CMCRM — Estratégia de Branches, Commits, Revisão, Rollback e Evidências

## Branches

- **Branch base:** `master` (protegida — nenhuma fase commita direto nela).
- **Branch por fase:** `eng/fase-0X-<slug>`, criada a partir de `master` atualizada e
  **limpa** (ver D4 sobre o pré-requisito da Fase 1). Exemplos:
  `eng/fase-01-qualidade`, `eng/fase-02-testes`, `eng/fase-03-seguranca`,
  `eng/fase-04-ameacas`, `eng/fase-05-vulnerabilidades`, `eng/fase-06-observabilidade`.
- Se uma fase precisar de trabalho isolado por subtarefa (ex. um scanner por vez na Fase 5),
  usar sub-branches `eng/fase-05-vulnerabilidades/sast`, `.../sca`, etc., sempre mergeadas
  de volta na branch da fase antes do PR final para `master`.
- Nunca dois agentes/subagentes editando o mesmo arquivo em paralelo sem coordenação
  explícita (regra global do usuário).

## Commits

- Pequenos, um assunto por commit — nunca misturar refatoração estética + correção
  funcional + mudança arquitetural no mesmo commit.
- Prefixo `[FaseX]` + tipo convencional + referência ao ID do achado quando aplicável:
  ```
  [Fase3] fix(auth): corrige IDOR em GET /ai-analysis/runs/:id — CMCRM-P3-004
  [Fase1] chore(lint): adiciona ESLint+Prettier a apps/api
  [Fase5] feat(ci): integra Trivy ao pipeline de release — CMCRM-P5-001
  ```
- Toda correção de bug relevante inclui, no mesmo commit ou em commit imediatamente
  seguinte referenciado, o teste de regressão correspondente.

## Revisão

- Todo PR de fase tem um revisor independente do implementador (ver matriz de agentes no
  Plano Mestre). O implementador não aprova sozinho mudanças críticas.
- Divergências entre implementador e revisor: registrar em
  `docs/engineering-control/00-registro-de-decisoes.md`, com evidências de ambos os lados,
  avaliação de impacto/risco, e decisão final explícita (quem decidiu e por quê).

## Rollback

- Cada fase documenta, no relatório de fechamento, o comando exato de rollback:
  `git revert <commit(s)>` para código; script `down()` testado para toda migration nova.
- Nenhuma migration é considerada concluída sem o `down()` testado manualmente em
  `cmcrm-dev-01` antes do merge.
- Mudanças de infraestrutura (CI/CD, scanners, observabilidade) documentam também como
  desativar sem remover (ex. flag/env var), preferível a remover arquivos, para permitir
  rollback rápido sem novo PR.

## Evidências e relatórios

- Armazenar em `artifacts/<categoria>/<fase>/` dentro do repo: `reports/`,
  `test-results/`, `performance/`, `security/`, `sbom/`, `logs/`, `evidence/`.
- **Nunca commitar dado sensível, real ou de cliente.** Usar dado sintético/anonimizado em
  todo teste e toda evidência. Redigir qualquer log/print antes de commitar (ver
  `feedback_redact_before_cat_env_files` na memória do orquestrador — vale igualmente para
  evidências deste programa).
- Screenshots e relatórios grandes (ex. resultado de scan completo) podem ficar fora do
  git se muito grandes — nesse caso, referenciar caminho/link no relatório da fase, nunca
  deixar a evidência existir só em memória de conversa.

## Matriz de achados

- `docs/engineering-control/00-matriz-de-achados.md` é atualizada a cada achado novo,
  triado, corrigido ou fechado — sempre pelo agente que fez a mudança, imediatamente,
  não em lote no fim da fase.
- IDs sequenciais por fase: `CMCRM-P1-001`, `CMCRM-P2-001`, etc. — nunca reutilizar um ID.

## Aceite de risco

- Todo risco aceito (não corrigido) precisa, na matriz de achados: justificativa,
  responsável pela aceitação (o usuário, não o agente, para severidade Alta/Crítica),
  controle compensatório, data de revisão e data de expiração.
- Aceite sem data de expiração não é válido — vira achado aberto por padrão.

## Fechamento de fase

- Gate final: **APROVADO** / **APROVADO COM RESSALVAS** / **REPROVADO**, decidido pelo
  revisor independente, não pelo implementador.
- Handoff estruturado (ver seção "Processo de encerramento" no Plano Mestre) é obrigatório
  antes de abrir a próxima fase, mesmo em caso de REPROVADO (o handoff nesse caso documenta
  o que precisa ser refeito).
