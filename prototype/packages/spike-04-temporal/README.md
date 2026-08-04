# spike-04-temporal

Protótipo de validação do Gate E, Spike 4 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3,
Grupo 1 — Fundação). Não é o backend de produção do Gate F — é a evidência executável por trás
de `docs/adr/0003-temporal-workflow-engine.md`.

## Reprodução

```bash
cp .env.example .env   # editar POSTGRES_PASSWORD
pnpm install
pnpm temporal:up        # sobe Postgres + Temporal server (auto-setup) + Temporal Web UI
pnpm test                # timer de 7 dias via time-skipping (TestWorkflowEnvironment)

# num terminal:
pnpm worker

# noutro terminal (prova backend-first — o processo abaixo morre sozinho após o start):
pnpm start:backend-first 90 prova-real
# aguardar >90s, depois, num processo NOVO:
pnpm check:backend-first <workflowId impresso acima>

# retry:
pnpm start:retry-demo

# upgrade/versionamento (ver ADR para o roteiro completo do experimento v1 -> v2):
pnpm start:upgrade-old
# editar src/workflows.ts para a versão v2 (patched), reiniciar o worker
pnpm start:upgrade-new
pnpm check:upgrade

# backup/restore real (pg_dump/pg_restore dentro do container):
pnpm backup
pnpm restore
```

Temporal Web UI: http://127.0.0.1:8081
