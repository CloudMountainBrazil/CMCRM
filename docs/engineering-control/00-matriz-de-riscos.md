# CMCRM — Matriz de Riscos do Programa (Conversa 0)

Riscos identificados na descoberta inicial, transversais a mais de uma fase. Riscos
específicos de uma única fase ficam registrados no relatório de fechamento daquela fase
(`docs/engineering-control/fase-0X/`), não aqui.

| ID | Risco | Probabilidade | Impacto | Fase mais afetada | Mitigação | Status |
|---|---|---|---|---|---|---|
| R1 | Working tree sujo (módulo Copiloto, Fase 20 do doc12, WIP não commitado) contamina o baseline de qualidade | Alta | Médio | Fase 1 | Resolver ANTES do baseline: commitar em branch própria do Copiloto ou combinar pausa com o usuário (ver D4) | **Resolvido** — `git status` confirmado limpo no início da execução real da Fase 1 (11/08); Copiloto já estava commitado (`6ca3741` e posteriores) |
| R2 | Zero testes unitários/integração — regressões não detectadas antes de qualquer refatoração | Alta | Alto | Fases 1 e 2 | Fase 2 cria testes de proteção nos fluxos críticos antes que a Fase 1 faça refatorações extensas (ver dependência no mapa de fases) | Aberto — Fase 1 não refatorou nenhum módulo de alto risco (auth/authz/aprovações/billing/RLS), só extrações mecânicas verificadas por typecheck; nenhum teste de proteção foi necessário por esse critério |
| R3 | Ausência total de CI/CD — nada é validado automaticamente antes de merge | Alta | Alto | Fase 1 (cria o pipeline base) | Pipeline mínimo (lint+typecheck+build) sai já na Fase 1; gates de teste/segurança são adicionados nas Fases 2/3/5 | **Mitigado** — `.github/workflows/ci.yml` criado (jobs `lint`/`typecheck`/`build`); **não verificado rodando de verdade no GitHub Actions** (`gh` CLI indisponível neste host, mesma limitação já registrada em memória — abertura do PR e checagem visual do Actions ficam pendentes para o usuário) |
| R4 | Alerta Dependabot HIGH pendente desde 04/08/2026, nunca investigado | Confirmada (já existe) | Desconhecido até triagem | Fase 5 | Triagem no início da Fase 5; se durante a Fase 1 uma dependência crítica for tocada, investigar antes, fora de ordem | Aberto — não tocado nesta fase (fora do critério de exceção) |
| R5 | Zero observabilidade — incidentes na instalação dedicada real ficam sem visibilidade | Alta | Alto | Fase 6 | Fase 6 fecha o programa; até lá, qualquer incidente real depende de acesso manual ao host/logs de console | Aberto (sem mudança nesta fase) |
| R6 | Modelo SaaS multi-tenant ainda não definido pelo produto | Confirmada | Médio (escopo) | Fases 3 e 4 | Tratar isolamento de tenant com base no modelo ATUAL validado (instalação dedicada); qualquer suposição sobre SaaS futuro é hipótese explícita, não achado | Aberto (sem mudança nesta fase) |
| R7 | Sem ESLint/Prettier/husky — inconsistência de estilo, PRs sem gate de formatação | Alta | Baixo-Médio | Fase 1 | Configurar e adicionar ao pre-commit + CI na própria Fase 1 | **Resolvido** — ESLint+Prettier+husky+lint-staged configurados, testados ponta a ponta (bloqueio real confirmado) e integrados ao CI |
| R8 | Contexto de build Docker (`infra/dedicated`) = raiz do repo, por dependência em `prototype/packages/design-system` | Média | Médio (superfície de segredo/arquivo) | Fases 3 e 5 | Auditar `.dockerignore`/`.gitignore` na Fase 3; considerar mover `design-system` para `production/packages` como recomendação (fora de escopo de execução se envolver refatoração grande) | Confirmado nesta fase (CMCRM-P1-017) — dependência real reconfirmada, `.dockerignore`/`.gitignore` não auditados (fora do escopo desta fase, fica para Fase 3) |
| R9 | `prototype/` (descartável) convive no mesmo repo que `production/` (real) | Média | Médio (ruído em scanners/lint) | Todas | Escopar explicitamente toda ferramenta (lint, SAST, SCA, testes) para `production/` + infra real; excluir `prototype/` salvo dependência real confirmada | **Mitigado nesta fase** — ESLint/Prettier/CI escopados explicitamente a `apps/api`, `apps/web`, `packages/*` (nunca `prototype/`); acerto de rota registrado no relatório de fechamento (lint rodou no repo inteiro por engano numa etapa intermediária, corrigido antes do commit final) |
| R10 | Nenhuma revisão de segurança formal desde o fechamento do Gate F (06/08) cobre o código novo em progresso (Copiloto, doc12 Fases 15-19) | Média | Médio-Alto | Fase 3 | Fase 3 deve cobrir o código atual da `master`, incluindo tudo que foi commitado desde `079e7ae` (fechamento Gate F) | Aberto (sem mudança nesta fase) |

## Candidatos a novo risco (registrados pelo implementador da Fase 1, a confirmar pelo revisor independente)

Por processo (ver seção abaixo), a promoção formal destes candidatos à tabela acima é do
revisor independente, não do implementador. Detalhamento completo de cada um em
`00-matriz-de-achados.md`.

- **R11 (candidato)** — `infra/temporal` nunca foi auditado por nenhuma ferramenta de
  qualidade (fora do escopo formal de todas as fases do programa até agora — seção 7 do
  prompt da Fase 1 só lista `apps/api`, `apps/web`, `packages/*`, `infra/dedicated`). Um
  achado real de segurança (condição de corrida no scan ClamAV, CMCRM-P1-009) só apareceu
  porque o lint rodou ali por engano. Recomendação: uma fase futura deveria formalmente
  incluir `infra/temporal`/`infra/keycloak` no escopo de qualidade/segurança do programa.
- **R12 (candidato)** — Complexidade cognitiva de 68 (limite 15) em
  `ai-approval-decision.listener.ts`, módulo de decisão automática de aprovações por IA —
  ver CMCRM-P1-014. Sem teste de proteção, é o tipo de função onde um bug de lógica
  silencioso tem maior chance de passar despercebido.

## Processo de atualização

Todo novo risco descoberto durante a execução de uma fase é adicionado aqui pelo agente
revisor independente daquela fase (não pelo implementador), com referência ao achado que
o originou quando aplicável.
