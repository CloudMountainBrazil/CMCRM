# Baseline ANTES — Fase 1 Qualidade (CMCRM)

Data: 2026-08-11 · Branch: `eng/fase-01-qualidade` (a partir de `master` limpa, HEAD `0062aec`)

## Build (`pnpm -r run build`, raiz)
**PASSOU** (exit 0). Ver `build-recursive.txt`. `apps/web` gera bundle único de 1.65MB
(warning nativo do Vite/Rolldown sobre chunk >500kB, não corrigido nesta fase — code-split
é mudança de comportamento/arquitetura, fora do escopo de "limpeza").

## Typecheck (por pacote, sequencial — ver nota de contenção de recursos abaixo)
| Pacote | Resultado |
|---|---|
| apps/api | OK |
| apps/web (`tsc -b`) | OK |
| packages/contracts | OK |
| infra/keycloak | OK |
| infra/temporal | OK |
| **packages/db** | **FALHOU — 6 erros reais** |

### Achado real: `packages/db` falha em `typecheck` mas passa em `build`
Causa raiz: `tsconfig.build.json` só inclui `src/` (não `migrations/`); `tsconfig.json`
(usado por `typecheck`) inclui `src`, `migrations`, `scripts`. Os erros só existiam nas
migrations, nunca eram pegos por `pnpm -r run build` — só apareceriam rodando `tsc --noEmit`
diretamente, o que nunca acontecia porque não havia CI nem hábito de rodar typecheck da
raiz. Confirma a necessidade de CI ter job de `typecheck` separado de `build` (não é
redundante).

Erros:
- `migrations/0011_approvals.ts:62` — `.column("status")` não é chave válida do índice
  (tipagem do Kysely para criação de índice em coluna não coberta pelo tipo inferido).
- `migrations/0012_ai_runtime.ts:84` — idem, `"status"`.
- `migrations/0012_ai_runtime.ts:85` — idem, `"category"`.
- `migrations/0017_custom_email_integration.ts:63` — idem, `"user_id"`.
- `migrations/0020_calendar_events.ts:70` — idem, `"user_id"`.
- `migrations/0029_communications_email_subject.ts:1` — import `sql` não utilizado
  (TS6133).

Todas as migrations já foram aplicadas em produção (down() nunca rodado); a correção deve
ser apenas de tipagem na definição do índice (`.column()` → `.columns([...])`/`sql\`\`` ou
ajuste da assinatura), sem alterar SQL gerado. Ver task de correção — testar `migrate:down`
localmente antes de considerar seguro, mesmo sendo só fix de tipo.

## Contenção de recursos observada (achado operacional, não de código)
Rodar `pnpm -r --no-bail run typecheck` (todos os pacotes em paralelo) fez o processo
`tsc --noEmit` de `apps/api` ser morto (`Killed`, exit 137) neste container (8GB RAM/4
vCPU) — rodado sozinho, `apps/api` passa limpo em <100s. Runners padrão do GitHub Actions
têm recursos parecidos ou menores; o workflow de CI desta fase deve rodar `typecheck` por
pacote sequencialmente (ou usar `pnpm -r --workspace-concurrency=1`), não em paralelo total,
para não gerar falso-negativo por OOM.

## Contagem de arquivos (.ts/.tsx)
- apps/api/src: 234
- apps/web/src: 175
- packages/contracts/src: 3
- packages/db/src: 4
- packages/db/migrations: 34 (não 28 — cresceu desde a Conversa 0)
- infra/keycloak/src: 2
- infra/temporal/src: 25

## Lint / Format / Testes unitários
Não existiam scripts antes desta fase (confirmado por inspeção de todos os `package.json`
do workspace) — nada a capturar como baseline aqui, por definição.
