# CMCRM — Triagem de causa raiz dos 18 alertas Dependabot (Fase 5)

**Data:** 2026-08-11 · **Fonte:** `gh api repos/ASFKM/CMCRM/dependabot/alerts --paginate` (executado
em 2026-08-11, do host local autenticado — `cmcrm-dev-01` não tem token de API do GitHub,
ver `feedback_cmcrm_dependabot_gh_cli_unavailable` na memória do orquestrador).

## Por que esta triagem existe

Todos os 18 alertas já registrados no repositório aparecem com `state: "fixed"` no GitHub.
Isso é um sinal automático (o Dependabot para de reportar quando a versão vulnerável some do
lockfile mais recente), **não uma triagem humana**. Esta seção documenta, para cada alerta,
o commit real que o resolveu e a NATUREZA da correção (upgrade real vs. remoção de pacote não
usado vs. patch direto), confirmando que nenhum dos 18 foi "corrigido" por acidente ou por um
falso positivo do dependency graph.

## Resultado: 18/18 confirmados com causa raiz real, nenhum falso positivo

| # alertas | Pacote | Ecossistema | Manifest | `fixed_at` | Commit | Natureza da correção |
|---|---|---|---|---|---|---|
| #6–16 (11 alertas: js-yaml×3, lodash×3, find-my-way×1, @fastify/static×4) | js-yaml, lodash, find-my-way, @fastify/static | npm | `production/pnpm-lock.yaml` | 2026-08-05 16:46:47/48Z | `541f054` | **Upgrade real** — `overrides` em `production/pnpm-workspace.yaml` força `@fastify/static>=10.1.2`, `find-my-way>=9.7.0`, `js-yaml>=4.3.0`, `lodash>=4.18.0` em toda a árvore (transitivas de `@nestjs/swagger`/`@nestjs/platform-fastify`/`openapi-typescript`). Validado: typecheck limpo, suíte e2e completa (`login.spec.ts` + `setup-and-permissions.spec.ts`) verde após o bump. |
| #2–5 (4 alertas, @fastify/static) | @fastify/static | npm | `production/apps/api/package.json` | 2026-08-05 16:49:03Z | `600c20d` | **Remoção de dependência direta não usada** — `@fastify/static` nunca foi importado no código de `apps/api` (só vinha transitivamente via `@nestjs/platform-fastify`/`@nestjs/swagger`, já coberto pelo override do commit anterior). A declaração direta em `package.json` (`^8.1.0`) apontava para um range vulnerável independente do override; removida em vez de só ter a versão subida, porque o pacote é código morto ali. Validado: typecheck + suíte e2e completa verdes. |
| #17 (js-yaml) | js-yaml | npm | `prototype/pnpm-lock.yaml` | 2026-08-08 21:20:41Z | `b273577` | **Upgrade real, com teto deliberado** — `overrides` em `prototype/pnpm-workspace.yaml`: `"js-yaml": ">=4.3.1 <5.0.0"` (CVE-2026-59870, CPU quadrático em `!!omap`). Teto `<5.0.0` necessário porque a resolução sem teto ia para a major 5.2.3 e quebrava `@redocly/openapi-core` (codegen do spike-11, só compatível com a série 4.x) — achado real confirmado revalidando o codegen (saída idêntica) e a suíte (apps/web 15, design-system 36, spike-11 5 testes verdes). |
| #18 (nanoid) | nanoid | npm | `prototype/pnpm-lock.yaml` | 2026-08-08 21:20:41Z | `b273577` | **Upgrade real, com teto deliberado** — mesma lógica: `"nanoid": ">=3.3.17 <4.0.0"` (GHSA-2v37-7h3g-55p8, loop infinito com `size:0`). Teto necessário porque nanoid 4+ é ESM-only e quebraria a cadeia CJS webpack/postcss/storybook; a versão corrigida já existe na série 3.x. |
| #1 (brace-expansion) | brace-expansion | npm | `prototype/pnpm-lock.yaml` | 2026-08-05 01:49:02Z | `a7df9b2` | **Patch direto real** — `brace-expansion` 5.0.8 → 5.0.9 (CVE-2026-14257, DoS via arrays intermediários sem limite, contornava mitigação anterior). Dependência transitiva via `minimatch@10.2.6` (já aceita `^5.0.8`, sem mudar de `minimatch`). `pnpm update brace-expansion --recursive` bastou, sem mudança de código. 129/129 testes do workspace verdes após o bump. |

## Metodologia de verificação (não apenas leitura do commit)

Para cada um dos 4 commits acima: `git show --stat` confirmou os arquivos tocados
(`pnpm-lock.yaml`/`pnpm-workspace.yaml`/`package.json`, nunca supressão de manifest inteiro
nem `.gitignore` de lockfile — o que teria sido sinal de falso "fixed" por desaparecimento de
evidência, não correção real); `git show` do diff completo de `541f054`/`600c20d` confirmou
que a mudança é `overrides`/remoção de dependência declarada, não um efeito colateral de outra
mudança não relacionada.

## Conclusão

Nenhum dos 18 alertas foi fechado por remoção do dependency graph inteiro (ex. deletar
`prototype/` ou trocar de gerenciador de pacote) nem por falso positivo do GitHub — os 4
commits são intervenções deliberadas e documentadas (mensagens de commit já explicam o
CVE/GHSA e a validação, redigidas nas próprias fases Gate F e Fase 2/Conversa 0). Triagem
formal da Fase 5 encerrada: **18/18 com causa raiz real confirmada, 0 pendências, 0 achado
novo desta triagem**. Ver `CMCRM-P5-001` na Matriz de Achados para o registro formal.

## R4 (matriz de riscos) — fechamento

R4 ("Alerta Dependabot HIGH pendente desde 04/08/2026, nunca investigado") tratava
originalmente do alerta `#1` (`brace-expansion`, HIGH, GHSA classe DoS). Confirmado corrigido
em `a7df9b2` (2026-08-05, antes mesmo da abertura formal desta fase) e agora auditado
formalmente aqui. R4 pode ser fechado na matriz de riscos.
