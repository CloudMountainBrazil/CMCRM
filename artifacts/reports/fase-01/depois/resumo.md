# Evidência DEPOIS — Fase 1 Qualidade (CMCRM)

Branch: `eng/fase-01-qualidade` · HEAD (código): `a0313e4` · HEAD (com CI/tooling): `d2713e5`

## Comparação objetiva com o baseline (`antes/resumo.md`)

| Critério | Antes | Depois |
|---|---|---|
| `pnpm run build` | Passou (mas nunca cobria `migrations/`) | Passa |
| `pnpm run typecheck` (todos os pacotes) | **Falhava** — `packages/db` com 6 erros reais | **Passa limpo** — 0 erros em 8/8 pacotes com script |
| ESLint | Não existia | Configurado — **0 erros** em apps/api+apps/web+packages, 133 warnings (registrados) |
| Prettier | Não existia | Configurado — `format:check` passa (319 arquivos formatados) |
| husky + lint-staged | Não existia | Configurado e testado ponta a ponta (bloqueia commit com erro real, corrige automaticamente o corrigível) |
| CI/CD | Não existia | `.github/workflows/ci.yml` — jobs `lint`, `typecheck`, `build` |
| Dependências circulares (madge) | Nunca verificado | **0 ciclos** em apps/api, apps/web, packages/db, packages/contracts |
| Duplicação (jscpd) | Nunca verificado | 4,46% linhas duplicadas (apps+packages, excluindo código gerado) — nível moderado, sem ação corretiva nesta fase |
| Dependências não usadas (depcheck) | Nunca verificado | 3 candidatos, **todos falsos positivos verificados** (uso indireto/via CLI/via CSS) |
| Código morto (knip) | Nunca verificado | Rodado por pacote; **taxa de falso positivo alta sem config dedicada de monorepo** (100% em packages/db — todas as 34 migrations e as 33 interfaces `*Table` sinalizadas por engano) — não confiável para ação direta sem investimento adicional em configuração |

## Contagem de erros de lint corrigidos (por commit, ver `git log`)

- `packages/db`: 6 erros de tipagem reais (typecheck) → 0
- `apps/api`: 21 problemas de lint (6 falsos positivos de `todo-tag`, 6 de `no-hardcoded-ip`, 15 reais) → 0 erros, 6 warnings (complexidade cognitiva, deferida)
- `apps/web`: 118 erros de lint (14 template literals aninhados, ~35 ternários mecanicamente corrigidos, nesting de função, regex/escape/atribuição morta) → 0 erros, warnings restantes deferidos com justificativa (complexidade cognitiva, `set-state-in-effect` de múltiplos disparadores, ternários aninhados de baixo risco)
- `infra/temporal` (fora do escopo formal, achado bônus): condição de corrida real no scan ClamAV corrigida

## Build/typecheck finais (logs completos em `depois/*.log`)
- `typecheck.log`: EXIT:0
- `build.log`: EXIT:0
- `lint.log`: EXIT:0 (0 erros, 133 warnings)
- `format-check.log`: EXIT:0

## Pendência de evidência (não fechável nesta sessão)
`gh` CLI não está disponível/autenticado neste host (mesma limitação já registrada em memória
de sessão anterior, Dependabot). Não foi possível abrir o PR nem confirmar via API que o
workflow `ci.yml` roda verde no GitHub Actions de verdade — a branch foi empurrada para
`origin/eng/fase-01-qualidade`, mas a abertura do PR e a checagem visual do Actions
precisam ser feitas manualmente pelo usuário (ou por uma sessão com `gh` configurado).
