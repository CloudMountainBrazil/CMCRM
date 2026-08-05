# Spike 12 — Topologia dedicada

Gate E, último spike (doc 09 §3 Grupo 4; doc 06 §22 "Spike 12 — Topologia dedicada").
Empacota o que os Spikes 2 (Postgres+RLS, ADR 0002), 3 (Keycloak, ADR 0004) e 4 (Temporal,
ADR 0003) já decidiram num único `docker-compose.yml` de instalação dedicada (cliente
on-premise) e prova os 8 critérios do doc 06 §22. Decisão completa, alternativas descartadas
e achados: `docs/adr/0012-topologia-dedicada.md`.

Protótipo de validação técnica, não é o backend de produção do Gate F.

## Uso

```bash
cp .env.example .env   # editar senhas antes de subir
pnpm --filter spike-12-topologia-dedicada setup           # critério: setup
pnpm --filter spike-12-topologia-dedicada diagnose         # critério: diagnóstico
pnpm --filter spike-12-topologia-dedicada backup           # critério: backup
pnpm --filter spike-12-topologia-dedicada restore          # critério: restore
pnpm --filter spike-12-topologia-dedicada update 26.5      # critério: atualização
pnpm --filter spike-12-topologia-dedicada rollback 26.4    # critério: rollback
pnpm --filter spike-12-topologia-dedicada cmsaas:heartbeat # critério: CMSaaS
pnpm --filter spike-12-topologia-dedicada offline-mode     # critério: modo sem internet controlado
pnpm --filter spike-12-topologia-dedicada down             # derruba a stack (mantém volumes)
```

## Por que um único Postgres para os 3 serviços

Diferente dos protótipos isolados dos Spikes 2/3/4 (um Postgres por serviço, adequado para
validar cada peça sozinha), a instalação dedicada real consolida num único servidor Postgres
com 3 bancos lógicos (`cmcrm`, `keycloak`, `temporal`/`temporal_visibility`) — reduz o
footprint de RAM de um cliente pequeno (doc 06 §17.1) sem mudar o modelo de isolamento lógico
(RLS, Spike 2, inalterado). Ver ADR 0012 §"Decisão".
