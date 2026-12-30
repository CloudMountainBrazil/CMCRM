# Instalação e configuração

Dois caminhos: **instalação por imagem** (cliente, sem o repositório no host) e **desenvolvimento** (checkout completo). O roteiro completo e testado da instalação por imagem é [production/infra/dedicated/INSTALACAO.md](../../production/infra/dedicated/INSTALACAO.md). Este documento resume a ordem e lista as variáveis.

## Requisitos do host

- Linux com Docker Engine e Compose v2.
- Relógio sincronizado por NTP. É requisito: a prova do login único tolera 60 s de desvio, e a API de máquina 30 s.
- Porta livre para o ponto de entrada (padrão 80).
- Referência medida na demonstração: 2 vCPU, 5 GB de RAM e 18 GB de disco, Ubuntu 24.04. Dimensionamento por cliente: a confirmar.

## Ordem da instalação por imagem

1. Levar `docker-compose.install.yml`, `check-release-env.sh` e as três imagens (`cmcrm-api`, `cmcrm-worker`, `cmcrm-web`) ao host.
2. Preencher `.env`, `api.env` e `worker.env` (sem valor de desenvolvimento) e conferir com `./check-release-env.sh .env api.env worker.env`.
3. Subir: `docker compose -f docker-compose.install.yml up -d --wait`. A primeira subida leva minutos porque o ClamAV baixa a base de vírus.
4. Aplicar roles e migrações (`bootstrap-roles.ts`, `migrate.ts up`, `bootstrap-roles.ts`). Na primeira chamada, `cmcrm_app` é criada. Na segunda (depois do `migrate up`), as roles que a migration criou sem senha recebem a senha inicial do `.env`. **Em reexecução (upgrade), o script nunca troca a senha de role que já tem senha**: rodar com `.env` errado não derruba a API. Para trocar a senha de propósito, use o comando separado `pnpm --filter db run roles:set-passwords` e reinicie api e worker com a senha nova.
5. Criar a primeira organização: `POST /api/organizations/bootstrap`, rota única e de uso único.
6. Criar os agendadores do Temporal (scripts `ensure-*-schedule`). Inclui `ensure-approval-deadline-sweep` (escalonamento das aprovações vencidas, a cada 15 min).
7. Conferir: `/api/health` e `/api/health/readiness`, login pelo navegador e `check-release-env.sh`.
8. Recomendado: TLS na frente e um segundo administrador logo após o bootstrap.

## Variáveis de ambiente

Só nomes. Nunca versionar valores. Fonte: os arquivos `.env.example` de cada pacote.

**`apps/api/.env`**

| Grupo | Variáveis |
|---|---|
| Rede e origem | `PORT`, `WEB_ORIGIN` (lista de origens do navegador), `API_PUBLIC_URL`, `CRM_PUBLIC_BASE_URL`, `TRUSTED_PROXIES` (lista fechada de IPs ou CIDRs; `true`, `*` e `/0` são recusados e a API não sobe) |
| Banco | `APP_DATABASE_URL`, `BOOTSTRAP_DATABASE_URL` |
| Sessão | `AUTH_JWT_SECRET` (mínimo de 32 caracteres, obrigatória) |
| Temporal | `TEMPORAL_*` (dentro da rede do compose, o endereço é o nome do serviço, não loopback) |
| Armazenamento | `FILESYSTEM_STORAGE_ROOT`, `SIGNED_URL_HMAC_SECRET` |
| Antivírus | `CLAMAV_HOST`, `CLAMAV_PORT` |
| CMSaaS | `CMSAAS_BASE_URL`, `CMSAAS_INSTALLATION_API_KEY`, `CMSAAS_HEARTBEAT_INTERVAL_SECONDS` (padrão 1800) |
| PreSales | `PRESALES_BASE_URL` |
| CMPEX | `CMPEX_OUTBOX_DRAIN_INTERVAL_MS` (opcional; padrão 30000; `0` desliga o drenador). O endereço do CMPEX é configuração por organização em Integrações › CMPEX; a chave de saída não é configuração: chega na licença assinada (`pair_key_cmpex`). Precisa de `CMSAAS_BASE_URL`, para verificar a chave do par na porta `external/cmpex/v1`. |
| Google | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `GOOGLE_PUBSUB_TOPIC`, `GOOGLE_PUBSUB_PUSH_AUDIENCE`, `GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL` |
| Microsoft | `MS_OAUTH_CLIENT_ID`, `MS_OAUTH_CLIENT_SECRET`, `MS_OAUTH_REDIRECT_URI`, `MS_GRAPH_NOTIFICATION_PUBLIC_URL` |
| Trava de e-mail (S-INV-02) | `CMCRM_MAIL_ALLOWED_RECIPIENT_DOMAINS` (em `api.env` E `worker.env`; vazia = sem trava). Lista de domínios de destinatário permitidos, separados por vírgula (ex.: `cloudmountain.com.br`; vale o domínio e seus subdomínios). Com a lista preenchida, toda mensagem com `to`, `cc` ou `bcc` fora dela é recusada antes de sair, nos cinco pontos de envio (resposta de comunicação nas duas rotas, e-mail de marco do PreSales, resumo diário, ação `enviar_email` da automação). Recomendado preenchida na demo e no dev. **Limite:** ela restringe o destinatário, não o servidor SMTP; um relay interno por IP privado continua barrado por `resolvePublicHost`. |
| Cifragem de tokens | `INTEGRATIONS_TOKEN_ENCRYPTION_KEY` |
| Meta | `META_*` |
| IA | Nenhuma variável própria: só pelo proxy do CMSaaS (`CMSAAS_BASE_URL` e a chave da instalação). `OPENAI_API_KEY` não é lida |
| Observabilidade | `LOG_*`, `OTEL_*`, `GLITCHTIP_DSN` |
| Limites | `RATE_LIMIT_USER_PER_MINUTE` (por usuário logado, padrão 600), `RATE_LIMIT_IP_CEILING_PER_MINUTE` (teto por IP só contra abuso, padrão 12000, comporta 200 usuários atrás de um IP), `CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE` (padrão 300), `CMIAM_AUTH_RATE_LIMIT_PER_MINUTE` (padrão 120). Valor inválido volta ao padrão. Sem `TRUSTED_PROXIES` o IP visto é o do proxy e o teto passa a valer para a instalação inteira. Janela e limite por IP das rotas sem usuário (padrão 600 a cada 60 s) vêm de `platform_settings`. |
| CMIaM (opcional) | `CMIAM_*` e `UV_THREADPOOL_SIZE` (mínimo 8) |

**`apps/web/.env`**: `VITE_API_BASE_URL` (use `/api`, relativo, para a mesma imagem servir qualquer host), `VITE_GLITCHTIP_DSN`, `VITE_GIT_COMMIT_SHA`.

**`packages/db/.env`**: URLs de conexão dos bancos lógicos de aplicação, bootstrap e retenção (`RETENTION_DATABASE_URL`), com as senhas das roles.

**`.env` do compose de instalação**: `CMCRM_PORT`, `CMCRM_BIND_ADDRESS`, `CMCRM_PROXY_MAX_BODY_MB` (padrão 64), `VITE_HOSTS_ALTERNATIVOS` (nomes pelos quais o navegador abre o produto; sem eles o `web` responde 403 a qualquer nome fora de `localhost`) e `CMCRM_CMIAM_DIR`.

**Worker** (`worker.env`, `shared.env`): superconjunto do que a API usa para banco, Temporal e CMSaaS, mais `CMCRM_LOKI_URL` (opcional; ausente, a coleta de logs do heartbeat é pulada).

## Recuperação de acesso do administrador

Com um servidor de envio configurado pela organização (tela **Integrações e APIs**) e sem CMIaM, cada pessoa pede o link em **Esqueci minha senha**. Os links usam o primeiro endereço de `WEB_ORIGIN` e o servidor SMTP precisa ter endereço público. Sem servidor de envio, outro administrador redefine a senha pela tela. Se o único administrador perde a senha, o script `apps/api/scripts/f4-senha-do-master.ts` redefine a senha de um usuário existente, de dentro da imagem `cmcrm-api` (ver o roteiro de instalação, passo 11).

## Canal do processamento em segundo plano para a API

`CMCRM_WORKER_API_SECRET` (igual em `api.env` e `worker.env`) e `CMCRM_INTERNAL_API_URL` (no `worker`; o compose dedicado usa `http://api:3000`). Na instalação dedicada, `sudo ./gerar-segredo-interno.sh` gera e grava o segredo sem imprimir; repetir não troca nada. `check-release-env.sh` reprova quando falta ou difere. A cada minuto o worker prova o canal (`POST /ai/autonomy/internal/ping`) e grava o resultado em `hardware_samples`, como o serviço "Avisos e ações automáticas". Esse serviço não vai no heartbeat do CMSaaS.
