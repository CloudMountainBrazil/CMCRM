# Demo nova do CMCRM numa VM limpa (obra "Demos no Proxmox", F2, 24/11/2026)

Roteiro curto para a VM `cmcrm-demo-02` (nome provisório; Ubuntu 24.04, Docker + compose, Caddy,
tailscale). Complementa — não substitui — `INSTALACAO.md` (referência de cada passo) e
`PUBLICACAO-DEMO.md` (upgrade da demo antiga, que NÃO se aplica aqui: não há dado a migrar).
Decisões do dono: a demo nasce **vazia de dados de negócio** (nada de dump; **não** rode
`seed:dev-tenant`), mas o bootstrap de instalação roda; fora do backup; integração por nome
MagicDNS (FQDN), demo com demo. Corte para o nome definitivo e integrações = F3.

Versão: commit **3c8330f6**, imagens `cmcrm-api`, `cmcrm-worker`, `cmcrm-web`, todas com a tag
`3c8330f6` e o label `org.opencontainers.image.revision` com o commit completo.

## Chave pública do CMSaaS demo novo — worker refeito em 24/11/2026

Resolvido: worker `cmcrm-worker:3c8330f6` refeito com a chave nova
`MCowBQYDK2VwAyEAIAm9SD5llCabTvX3Y7/7BqHeQ6sG1Q+RDUsl3WzXucQ=` (id `86bb852afe13`; antes `2480fc0ade93`),
conferida no fonte `infra/temporal/src/platform/cmsaas-client.ts` dentro da imagem, e recriado só o worker
na VM. **Armadilha medida:** `build.sh` clona e reconstrói as TRÊS imagens sem cache de pnpm e o resultado
não é reprodutível — `api` e `web` saíram com ids diferentes (`677365f41e0c`, `b8ed4f17720b`) do que roda
na VM (`3ae5aac60d35`, `1a15ff34f186`). Só o worker foi enviado; os tags locais de api/web foram
devolvidos aos ids em execução. `license_verified` segue `f` até o registro no CMSaaS (F3).
O procedimento original, para uma nova troca de chave:

A chave de licença é **literal no código-fonte do worker, trocado no build** (`Dockerfile.worker`,
build-arg `CMSAAS_LICENSE_PUBLIC_KEY`). Não existe caminho sem rebuild — por desenho, para que
configuração de deploy não consiga trocar o assinante confiável (`README-build.md`). Só a imagem
`cmcrm-worker` muda; `api` e `web` não carregam a chave. Quando o seed do CMSaaS demo novo
gerar a chave:

```bash
cd /home/sakae/projects/cmcrm/production/infra/dedicated
export CMSAAS_LICENSE_PUBLIC_KEY='<chave pública Ed25519 base64 do CMSaaS demo novo>'
./build.sh 3c8330f6     # as camadas de api/web/pnpm install saem do cache; refaz só o fim do worker
```

Desde 06/12/2026 não há chave padrão: sem a variável o build FALHA (antes subia `healthy` com `license_verified=f`,
falha silenciosa — lição de 12/11/2026). Demo SEMPRE com `CMSAAS_LICENSE_PUBLIC_KEY=<pública da demo>`;
`CMCRM_BUILD_DEV` nunca na demo. Prova: PUBLICACAO-DEMO.md §2.9 item 7.

## Tamanho

Transporte: `cmcrm-images-3c8330f6.tar.gz` = **1,5 GB** (as 3 imagens; 1,6 GB sem compressão —
camadas compartilhadas). Terceiros, se a VM não tiver Docker Hub: ~2,1 GB (pgvector 631 MB,
temporal 745 MB, temporal-ui 307 MB, clamav 378 MB, nginx pequeno). **60 GB bastam** com folga:
imagens ~4 GB + tar de transporte 1,5 GB (apague após o load) + base de vírus do clamav e
Postgres vazio (<1 GB cada no início). Uso previsto ~10 GB.

## Roteiro na VM nova

1. **Transporte** (de cmcrm-dev-01): `docker save cmcrm-api:3c8330f6 cmcrm-worker:3c8330f6
   cmcrm-web:3c8330f6 | gzip > cmcrm-images-3c8330f6.tar.gz`; levar junto
   `docker-compose.install.yml` e `check-release-env.sh` desta pasta. Imagens de terceiros
   (pgvector/pgvector:pg18, temporalio/auto-setup:1.28.1, temporalio/ui:2.40.1,
   clamav/clamav:1.4.5, nginx:1.30.9-alpine3.24, preso por digest no compose) vêm do Docker Hub se a VM tiver saída; senão,
   `docker save` delas também.
2. `gunzip -c cmcrm-images-3c8330f6.tar.gz | docker load`; conferir o label de revisão == 3c8330f6.
3. Criar `.env`, `api.env`, `worker.env` (`install -m 600`) com **valores novos** (INSTALACAO.md §3):
   `CMCRM_IMAGE_TAG=3c8330f6`, `CMCRM_PORT=8080`, `CMCRM_BIND_ADDRESS=127.0.0.1` (o Caddy do
   host termina TLS e faz `reverse_proxy 127.0.0.1:8080`); `WEB_ORIGIN=https://<FQDN da demo>`;
   `TEMPORAL_ADDRESS=temporal:7233`; `AUTH_JWT_SECRET` igual nos dois arquivos.
   **No `.env`: `VITE_HOSTS_ALTERNATIVOS=<FQDN da demo>`** — sem isso o `web` (nginx) recusa
   o Host do Caddy e a home dá **403** "Blocked request" (achado 24/11/2026). Mudou depois?
   `docker compose -f docker-compose.install.yml up -d web` (recria só o web).
   `./check-release-env.sh .env api.env worker.env` precisa dar OK.
4. `docker compose -f docker-compose.install.yml up -d --wait` (1ª subida: minutos, clamav baixa a base).
5. Bootstrap de banco: `bootstrap-roles.ts` → `migrate.ts up` → `bootstrap-roles.ts` (INSTALACAO.md §5).
6. `POST /api/organizations/bootstrap` (1 vez) e login do admin (INSTALACAO.md §6). **A senha do
   admin exige 12+ caracteres, número e caractere especial** (política de fábrica); sem especial
   o bootstrap recusa.
7. Os 16 `ensure-*-schedule` no worker (inclui `ensure-automation-sweep-schedule`, depois do `discard-automation-backlog`); `temporal schedule list` deve dar 17 (INSTALACAO.md §7).
8. Caddy do host com o FQDN da demo → `127.0.0.1:8080`; provar `/api/health/readiness` 200 de fora.
9. Só na F3, com a chave nova já embutida: `docker-compose.cmsaas-peer.yml` (`CMSAAS_PEER_HOST` =
   FQDN MagicDNS do CMSaaS demo, `CMSAAS_PEER_IP` = IP tailscale dele) e conferir `license_verified=t`.
