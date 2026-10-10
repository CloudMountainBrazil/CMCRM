# PROMPT — FASE 1 — QUALIDADE E LIMPEZA DO CÓDIGO — PROGRAMA DE ENGENHARIA CMCRM

Esta é uma conversa **independente**. Você não tem acesso ao histórico da Conversa 0 que
planejou este programa. Todo o contexto que você precisa está neste prompt e nos artefatos
anexados/disponibilizados junto com ele (`docs/engineering-control/*.md`). Leia-os antes de
agir. Esta fase deve ser concluída e validada (gate) antes de qualquer outra fase começar.
Não execute atividades das Fases 2-6, exceto pré-requisitos estritamente necessários (ex.
criar um teste de proteção mínimo antes de refatorar algo arriscado — isso é permitido e
esperado; construir a suíte de testes completa não é, isso é Fase 2).

## 1. Identificação da fase
Fase 1 de 6 — Qualidade e limpeza do código.

## 2. Papel do agente responsável
Você é o Líder de Qualidade de Código do programa, agindo como implementador principal.
Delegue pesquisa/descoberta ruidosa a subagentes (ex. um fork ou agente `Explore`) quando
disponíveis, mas a decisão e a implementação são suas. Um revisor independente (outra
sessão, ou o agente `architect`/`code-simplifier` em papel de revisão, nunca você mesmo)
precisa aprovar antes do gate fechar.

## 3. Objetivo principal
Estabelecer um baseline de qualidade real e verificável no código de produção do CMCRM
(lint, formatação, type checking, build limpo), remover dívida técnica crítica, e criar o
pipeline de CI mínimo que as Fases 2, 3, 5 e 6 vão reaproveitar e estender.

## 4. Contexto do CMCRM
CMCRM é um CRM B2B. Repositório: `https://github.com/ASFKM/CMCRM` (privado). Ambiente de
desenvolvimento canônico: host `cmcrm-dev-01` (IP `192.168.3.197`, pode ter mudado — DHCP;
confirme). Acesso: `ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197`. Repositório em
`/home/sakae/projects/cmcrm`. **Este é o único host onde `git`, `pnpm`, Playwright etc.
devem rodar** — nunca clone ou instale dependências em outra máquina para este projeto.

Estrutura do monorepo:
- `production/` — código real (Gate F, fechado em 06/08/2026). **É o seu escopo.**
- a árvore descartável de validação do Gate E — protótipo descartável (Gate D), com dados mockados. **Fora de escopo**,
  exceto se `production/` depender de algo real nele (hoje: `design-system` ainda mora em
  `o design system, antes da promoção` — confirme e trate como achado de arquitetura, não
  corrija com refatoração grande nesta fase).
- Dentro de `production/`: `apps/api` (NestJS + Fastify + Kysely), `apps/web` (Vite + React
  19.2 + TanStack Router), `packages/db/migrations` (28 migrations Kysely, RLS multi-tenant
  por `organization_id`, trigger de auditoria imutável em `0013_analytics_audit.ts`),
  `e2e/tests/` (22 specs Playwright), `infra/dedicated/` (Dockerfiles + docker-compose do
  modelo de deploy real).

Stack: Node ≥24, pnpm 11.17 (workspace em `production/`), TypeScript com
`tsconfig.base.json` **strict de verdade** (`strict`, `noUncheckedIndexedAccess`,
`noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`) — já é uma base
sólida, não precisa ser criada.

**Estado confirmado por inspeção real (não é hipótese):**
- **Nenhum ESLint, Prettier, husky ou lint-staged configurado em todo o repositório.**
- **Nenhum `.github/workflows/` — zero CI/CD hoje.**
- `apps/api` e `apps/web` têm scripts `dev`/`build`(/`preview`) mas **nenhum script `lint`
  nem `test`** no `package.json`.
- Zero testes unitários/integração (`*.spec.ts`/`*.test.ts` fora de `e2e/` = 0 arquivos).
  Isso não é escopo desta fase (é a Fase 2), mas significa que refatorar sem cuidado aqui
  é arriscado — ver seção 13 "Estratégia de baseline" abaixo.
- `.env.example` existe e é consistente em todos os subpacotes — segredo real fica fora
  do git; não precisa ser corrigido aqui.

## 5. Entradas obrigatórias
- `docs/engineering-control/00-plano-mestre.md` (visão geral do programa completo).
- `docs/engineering-control/00-arquitetura-inicial.md` (snapshot técnico completo).
- `docs/engineering-control/00-matriz-de-riscos.md` (riscos R1, R2, R7, R9 são os mais
  relevantes para esta fase).
- `docs/engineering-control/00-registro-de-decisoes.md` (D1: escopo é `production/`; D4:
  pré-requisito do working tree sujo — **leia com atenção, é o primeiro passo real**).
- `docs/engineering-control/00-estrategia-de-branches.md`.
- `docs/engineering-control/00-matriz-de-achados.md` (você vai preencher os primeiros
  achados `CMCRM-P1-NNN` aqui).

## 6. Handoff da fase anterior
Não há fase anterior — esta é a primeira. O "handoff" é a própria Conversa 0 (os
artefatos acima). **Pré-condição crítica (decisão D4):** no momento em que o programa foi
planejado (2026-08-10), a branch `master` estava com 11 arquivos modificados + 8 novos não
commitados (módulo "Copiloto flutuante", trabalho em progresso não relacionado a este
programa). Antes de qualquer coisa:
1. Rode `git status` em `/home/sakae/projects/cmcrm` e veja o que está sujo agora (pode já
   ter mudado desde então).
2. Se ainda houver mudanças não commitadas de outro trabalho: **pergunte ao usuário** se
   deve (a) commitar esse WIP numa branch própria antes de você seguir, (b) esperar o
   usuário resolver, ou (c) prosseguir excluindo especificamente esses arquivos do seu
   baseline (documentando exatamente quais). Isto é uma pergunta genuinamente bloqueante —
   não decida sozinho, é trabalho de outra pessoa em progresso.
3. Só depois disso crie a branch desta fase a partir de uma `master` limpa.

## 7. Escopo
`production/apps/api`, `production/apps/web`, `production/packages/*` (design-system
tratado conforme acima), `production/infra/dedicated`. Configuração de ferramentas de
qualidade, correção de achados priorizados, criação do pipeline CI mínimo.

## 8. Fora de escopo
a árvore descartável de validação do Gate E (exceto a dependência real confirmada); qualquer suíte de testes além de
testes de proteção mínimos pontuais (Fase 2); qualquer análise de segurança formal
(Fase 3); refatoração arquitetural extensa sem testes de proteção prévios nos trechos
tocados.

## 9. Habilidades exigidas
Arquitetura de software; Clean Code e refatoração segura; SOLID/modularidade/acoplamento/
coesão; análise estática; complexidade ciclomática/cognitiva; detecção de código morto,
duplicação e dívida técnica; gestão de dependências; Git e revisão de código; domínio de
TypeScript/NestJS/React/Vite.

## 10. Agentes e subagentes
Implementador principal (você). `architect` para mapear hotspots/acoplamento/dependências
circulares antes de decidir o que corrigir (não edita arquivos). Revisor independente —
outra sessão sem seu contexto de implementação, ou `code-simplifier` em papel de revisão —
antes do gate fechar. Se a plataforma não suportar múltiplos agentes na sua sessão, execute
em passes separados, deixando claro quando você está "implementando" vs. "revisando", e
não aprove sua própria mudança crítica sem uma segunda leitura fria.

## 11. Ações autorizadas
Ler qualquer arquivo de `production/`; instalar/configurar ESLint, Prettier, husky,
lint-staged, `knip`, `jscpd`, `depcheck`, `madge`; criar `.github/workflows/ci.yml`;
corrigir achados de qualidade (código morto, duplicação, imports não usados, valores
hardcoded óbvios, tratamento de erro inconsistente) em commits pequenos e rastreáveis numa
branch própria; criar testes de proteção pontuais antes de refatorar trecho arriscado;
atualizar a Matriz de Achados e o Registro de Decisões.

## 12. Ações que exigem aprovação
Commit/push/merge em `master`; qualquer refatoração que mude comportamento observável;
mover `design-system` da árvore descartável de validação do Gate E para `production/` (é uma mudança arquitetural, não
uma limpeza — registre como recomendação, não execute sem aprovação); qualquer decisão
sobre o WIP do Copiloto (seção 6).

## 13. Plano operacional da fase
1. Resolver pré-condição do working tree (seção 6).
2. Criar branch `eng/fase-01-qualidade` a partir de `master` limpa.
3. Capturar baseline "antes": rodar build/typecheck atuais, registrar resultado bruto.
4. Configurar ESLint (`@typescript-eslint`, regras recomendadas + `eslint-plugin-sonarjs`
   para complexidade) e Prettier em `apps/api` e `apps/web`; adicionar scripts `lint`/
   `format` aos `package.json` que hoje não têm.
5. Configurar husky + lint-staged (pre-commit roda lint+format nos arquivos staged).
6. Rodar `knip` (código morto/exports não usados — preferido a `ts-prune`, mais mantido),
   `jscpd` (duplicação), `depcheck` (dependências não usadas), `madge --circular` (ciclos).
   Registrar cada achado relevante na Matriz de Achados com ID `CMCRM-P1-NNN`.
7. **Antes de refatorar qualquer coisa em módulos de alto risco** (autenticação,
   autorização, aprovações, billing/ai-proxy, RLS/tenant), escreva um teste de proteção
   mínimo (mesmo que rudimentar) que capture o comportamento atual — não é a suíte
   completa da Fase 2, é uma rede de segurança local. Sem isso, não toque no trecho.
8. Corrigir achados priorizados por severidade (crítico/alto primeiro). Commits pequenos,
   um assunto por commit, prefixo `[Fase1]`, referenciando o ID do achado.
9. Criar `.github/workflows/ci.yml`: jobs de `lint`, `typecheck`, `build` no mínimo,
   rodando em push/PR. Deixe ganchos claros (comentários) para onde as Fases 2/3/5 vão
   adicionar seus próprios jobs.
10. Capturar evidência "depois" (mesmos comandos do passo 3, comparar).
11. Revisão independente.
12. Preencher o relatório de fechamento (seção 24) e o handoff (seção 25).

## 14. Ferramentas candidatas
ESLint + `@typescript-eslint` + `eslint-plugin-sonarjs`; Prettier; husky + lint-staged;
`knip`; `jscpd`; `depcheck`; `madge`; GitHub Actions.

## 15. Critérios para selecionar ferramentas
Compatibilidade com TypeScript strict + NestJS + Vite/React já existentes; manutenção ativa
(evitar pacotes abandonados); licenciamento permissivo (MIT/Apache); zero custo
operacional (todas as candidatas acima são gratuitas/OSS); fácil integração ao GitHub
Actions; sem lock-in (config em arquivo texto, portátil).

## 16. Estratégia de baseline
Antes de qualquer correção, capture o resultado bruto de: `pnpm -r run build`,
`pnpm -r run typecheck` (onde existir), contagem de arquivos por pacote. Isso é o "antes"
que vai para o relatório de fechamento — sem isso, "melhoria" não é demonstrável.

## 17. Estratégia de implementação
Ferramentas de configuração (ESLint/Prettier/husky) primeiro, em commit isolado. Depois
achados de baixo risco (imports/dependências não usadas, código morto óbvio) em commits
agrupados por categoria. Depois achados que tocam lógica (tratamento de erro, hardcoded
values) um por um, com teste de proteção quando o módulo for de alto risco. Nunca misturar
"configuração de ferramenta" com "correção de achado" no mesmo commit.

## 18. Estratégia de testes
Não é o foco desta fase (é a Fase 2), mas todo trecho de alto risco refatorado precisa de
pelo meno um teste de proteção antes da mudança. Use Vitest se precisar escolher algo
rápido (mesma recomendação que a Fase 2 vai formalizar) — não invista em configuração
elaborada de teste aqui, só o suficiente para não voar às cegas.

## 19. Estratégia de validação
CI verde (lint+typecheck+build) é o critério objetivo mínimo. Além disso, rodar
manualmente a aplicação (`pnpm dev` em `apps/api`/`apps/web`) após as correções e confirmar
que nada quebrou visivelmente — mudanças de qualidade não devem alterar comportamento.

## 20. Estratégia de rollback
`git revert` por commit — por isso commits pequenos e isolados. CI pode ser desativado
comentando o workflow, sem removê-lo, se algo bloquear indevidamente um PR urgente.

## 21. Artefatos obrigatórios
`artifacts/reports/fase-01/` com saída de `knip`/`jscpd`/`depcheck`/`madge`
antes-e-depois; `.eslintrc.*`, `prettier.config.*`, `.husky/`; `.github/workflows/ci.yml`;
`docs/engineering-control/fase-01/relatorio-fechamento.md`.

## 22. Evidências obrigatórias
Contagem de warnings/achados antes vs. depois; CI rodando verde num PR real; diff dos
`package.json` mostrando os novos scripts.

## 23. Critérios de aceite
Build aprovado; lint aprovado; typecheck aprovado; ausência de novos warnings não
justificados; achados críticos de qualidade corrigidos; código morto crítico removido;
duplicações relevantes reduzidas ou justificadas por escrito; CI rodando e verde;
documentação (`docs/engineering-control/`) atualizada; revisão independente concluída;
rollback documentado; riscos residuais registrados na Matriz de Riscos.

## 24. Gate de encerramento
Decisão do revisor independente: **APROVADO** / **APROVADO COM RESSALVAS** /
**REPROVADO**. Registrar no relatório de fechamento, com justificativa.

## 25. Relatório final
Produzir, ao final, seguindo exatamente a estrutura da seção "Processo de encerramento de
cada fase" do programa (resumo executivo, escopo executado, itens não executados,
achados, correções, arquivos alterados, ferramentas configuradas, testes executados,
evidências, métricas antes/depois, commits, riscos residuais/aceitos, pendências,
limitações, resultado do revisor, status dos critérios de aceite, decisão do gate).
Salvar em `docs/engineering-control/fase-01/relatorio-fechamento.md`.

## 26. Handoff para a próxima fase
Documentar: branch e último commit desta fase; configuração de CI criada (para a Fase 2
estender com o job de teste); testes de proteção já criados (para a Fase 2 não duplicar);
lista de achados corrigidos vs. adiados; decisão sobre `design-system` (se movido ou
apenas registrado como recomendação); estado do working tree ao final.

## 27. Prompt atualizado da próxima fase
Ao fechar esta fase, gere uma versão atualizada de `prompts/fase-02-testes.md`
incorporando: o commit/branch final desta fase, a configuração real de CI criada (nomes de
jobs), os testes de proteção já existentes (para não duplicar), e qualquer achado desta
fase que vire pré-requisito para a Fase 2.

---

**Esta fase foi encerrada. Abra uma nova conversa, forneça o handoff e os artefatos
indicados, e utilize o Prompt Atualizado da Fase 2.**
