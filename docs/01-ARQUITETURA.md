# 01 — Arquitetura

Medido no host `cmcrm-dev-01` (192.168.3.110), checkout `/home/sakae/projects/cmcrm/production`, commit `4f9d2c8`. O monorepo tinha também uma árvore descartável de validação do Gate E (removida em 08/10/2026; explicitamente não era produção — `README.md` da raiz) — não coberto aqui.

## 1. Stack

**Raiz do monorepo** (`production/package.json`): Node.js ≥ 24 (linha 6), pnpm 12.25.1 (linha 7), TypeScript 6.0.3 (devDependencies), workspace pnpm com `apps/api`, `apps/web`, `packages/db`, `packages/integrations-security`.

**`apps/api`** (`apps/api/package.json`): NestJS 11.1.6 sobre Fastify 5.2.1 (`@nestjs/platform-fastify`), Kysely 0.29.4 como query builder (não é ORM — sem migração automática de schema por decoração de classe), validação com `class-validator`/`class-transformer`, testes com Vitest 4.1.10, OpenTelemetry (`@opentelemetry/sdk-node` 0.221.0), Sentry (`@sentry/node` 10.70.0, self-hosted via GlitchTip — ver §7), logging com Pino, cliente Temporal (`@temporalio/client` 1.21.1).

**`apps/web`**: React 19.2.7, Vite 8.1.1, roteamento `@tanstack/react-router` 1.170.0, tabela `@tanstack/react-table` 8.21.3 (decisão registrada em `docs/adr/0001`), formulário `react-hook-form` + Zod 4.4.3, UI Radix, Tailwind 4.3.3, Vitest para teste.

## 2. Pontos de entrada

- API: `apps/api/src/main.ts` — inicializa OpenTelemetry (linha 5, primeira importação do arquivo) e Sentry antes do bootstrap NestJS, monta Swagger, escuta `PORT` (default 3000), HTTPS opcional via `API_DEV_HTTPS`.
- Web: `apps/web/src/main.tsx` — inicializa Sentry antes do `ReactDOM.createRoot`; sem mock de rede (sem MSW) — autenticação sempre real, mesmo em desenvolvimento.
- Worker Temporal: `production/infra/temporal/src/worker.ts`, executado via `tsx` (não compilado — ver `Dockerfile.worker`).

## 3. Rotas HTTP

**Contagem total: 324 rotas**, medida com:
```
grep -r '@Get\|@Post\|@Put\|@Delete\|@Patch' apps/api/src --include='*.ts' | wc -l
```

**62 controllers**, um por módulo em `apps/api/src/modules/<modulo>/<modulo>.controller.ts` (padrão dominante; exceções notadas abaixo). Os 20 com mais rotas:

| controller | rotas |
|---|---|
| `ai-analysis.controller.ts` | 17 |
| `platform-operations.controller.ts` | 14 |
| `companies.controller.ts` | 14 |
| `presales.controller.ts` | 11 |
| `people.controller.ts` | 11 |
| `analytics.controller.ts` | 11 |
| `opportunities.controller.ts` | 10 |
| `users.controller.ts` | 9 |
| `privacy.controller.ts` | 9 |
| `economic-groups.controller.ts` | 9 |
| `communications.controller.ts` | 9 |
| `today.controller.ts` | 8 |
| `presales-inbound.controller.ts` | 8 |
| `pipelines.controller.ts` | 8 |
| `tasks.controller.ts` | 7 |
| `organizations.controller.ts` | 6 |
| `meetings.controller.ts` | 6 |
| `integrations.controller.ts` | 6 |
| `custom-email-integration.controller.ts` | 6 |
| `calendar-connections.controller.ts` | 6 |

Lista completa dos 62 módulos: `01-ARQUITETURA.md` reflete a mesma lista citada em `00-VISAO.md` §"que problema resolve" — medida com `find apps/api/src/modules -maxdepth 1 -type d`.

## 4. Camadas

Padrão NestJS por módulo, em `apps/api/src/modules/<modulo>/`: `*.controller.ts` (rota + guard) → `*.service.ts` (regra de negócio, chamada Kysely) → `dto/` (validação de entrada). Não há camada de repositório separada — o service chama Kysely diretamente, quase sempre dentro de `withTenant(db, tenantContext, trx => ...)` (função de `packages/db` que grava o contexto de tenant nas GUCs de sessão do Postgres antes da query, para a RLS filtrar — ver `03-FLUXOS.md`).

Exceções ao padrão 1-controller-por-diretório (nome do diretório ≠ nome do controller):
- `modules/dedup/` contém `entity-merges.controller.ts` (prefixo de rota `entity-merges`, não `dedup`).
- `modules/permissions/` contém dois controllers: `approval-tiers.controller.ts` e `permission-profiles.controller.ts`.
- `modules/users-teams/` contém dois controllers: `users.controller.ts` e `teams.controller.ts`.
- `modules/integrations/` contém três controllers e subdiretórios por provedor (`google/`, `microsoft/`, `readai/`, `custom-email/`, `calendar-connections/`) — ver `04-INTEGRACOES.md`.

## 5. Jobs, workers e orquestração (Temporal)

Localização: `production/infra/temporal/src`. **36 workflows** e **36 activities** (contagem por exportação em `workflows.ts`/`activities.ts`). Worker roda como processo `tsx src/worker.ts`, não compilado (`Dockerfile.worker`).

Diretórios temáticos: `ai/` (análise, ação, autonomia de IA), `documents/` (limpeza/armazenamento), `health/` (heartbeat), `integrations/` (sync IMAP, notificação webhook, heartbeat CMSaaS), `opportunity-messaging/`, `observability/`, `platform/`, `presales/`, `privacy/` (retenção/expurgo LGPD), `scan/` (segurança), `sla/` (varredura de SLA), `storage/`. Schedules geridos por `ensure-schedule.ts` e `ensure-retention-schedule.ts` (mesmo diretório).

Decisão de adoção do Temporal (em vez de motor próprio sobre Postgres): `docs/adr/0003-temporal-workflow-engine.md` — ver `05-DECISOES.md`.

## 6. Configuração

Nomes de variável (nunca valor), lidos de `.env.example` — nunca de `.env` real:

- `apps/api/.env.example` — 39 variáveis: porta/URL pública, `APP_DATABASE_URL`/`BOOTSTRAP_DATABASE_URL`, `AUTH_JWT_SECRET`, credenciais Meta/WhatsApp (`META_*`), Temporal (`TEMPORAL_*`), armazenamento (`FILESYSTEM_STORAGE_ROOT`, `SIGNED_URL_HMAC_SECRET`), ClamAV, `OPENAI_API_KEY`, `INTEGRATIONS_TOKEN_ENCRYPTION_KEY`, OAuth Google/Microsoft, observabilidade (`LOG_*`, `OTEL_*`, `GLITCHTIP_DSN`), `CMSAAS_BASE_URL`/`CMSAAS_INSTALLATION_API_KEY`.
- `apps/web/.env.example` — 3 variáveis: `VITE_API_BASE_URL`, `VITE_GLITCHTIP_DSN`, `VITE_GIT_COMMIT_SHA`.
- `packages/db/.env.example` — variáveis de conexão para 3 bancos lógicos (aplicação, bootstrap, retenção) mais senha.
- `infra/temporal/.env.example` — 18+ variáveis, superset das de `apps/api` mais credenciais de Grafana/GlitchTip/Temporal-Postgres.
- `infra/dedicated/.env.example` — 5 variáveis para o `docker-compose.yml` de instalação dedicada.

## 7. Build e deploy

Scripts (`production/package.json`): `build` = `pnpm -r run build`; `dev:api`/`dev:web` para desenvolvimento; `db:migrate` = `pnpm --filter db migrate:up`; `temporal:worker` = `pnpm --filter infra-temporal worker`.

Dockerfiles (`infra/dedicated/`):
- `Dockerfile.api` — `node:24-slim`, builda `db` → `integrations-security` → `api` (tsc), roda `node dist/main.js` como usuário `node` (non-root), porta 3000, healthcheck `GET /api/health`.
- `Dockerfile.web` — builda com Vite, serve com `vite preview --host 0.0.0.0 --port 4173`, non-root, healthcheck `GET /`.
- `Dockerfile.worker` — builda `db` + `integrations-security`, roda `tsx src/worker.ts` direto (não compilado), non-root, sem healthcheck HTTP (não expõe porta).

Composições Docker (todas expostas apenas em `127.0.0.1`, exceto onde anotado):

| compose | serviço | porta host |
|---|---|---|
| `infra/dedicated/docker-compose.yml` | postgres (`pgvector/pgvector:pg18`) | 5648 |
| | temporal (`temporalio/auto-setup:1.28.1`) | 7333 (gRPC) |
| | temporal-ui (`temporalio/ui:2.40.1`) | 8183 |
| | api | 3200 → 3000 |
| | web | 4273 → 4173 |
| `infra/temporal/docker-compose.yml` | postgres (`postgres:17`) | 5547 |
| | temporal | 7233 (gRPC) |
| | temporal-ui | 8082 (**sem autenticação — expõe dado de todos os tenants**, achado do inventário de código) |
| `infra/observability/docker-compose.yml` | otel-collector | 4317/4318 |
| | tempo, loki, prometheus, blackbox-exporter | 3201/3101/9090/9115 |
| | grafana | **0.0.0.0:3300** (única exposição fora de loopback nesse compose) |
| | glitchtip (+ postgres/redis/migrate/worker próprios) | **0.0.0.0:8000** |

Nota registrada no próprio `docker-compose.yml` de `infra/dedicated` (linha ~10): Keycloak foi removido desse compose na F5 — coerente com o achado de `03-FLUXOS.md`/`05-DECISOES.md`.

## 8. Testes

Vitest 4.1.10. **150 arquivos** de teste (`find . -name '*.spec.ts' -o -name '*.test.tsx' ... | wc -l`, excluindo a árvore de validação do Gate E, então existente), **652 blocos** `describe`/`it` (`grep -rc 'describe\|it(' apps/api/test`). Estrutura de `apps/api/test/integration/`: inclui testes de segurança nomeados por achado (`calendar-events-idor`, `documents-path-traversal`, `tenant-isolation`, `security-headers`) — cruzar com `06-LICOES.md`. Há também `apps/api/test/migrations/` e `apps/api/test/perf/`, testes unitários `.spec.ts` dentro dos próprios módulos, testes `.test.tsx` em `apps/web/src/`, e uma suíte e2e em `production/e2e/` (21+ diretórios, não contados individualmente nesta varredura).

## 8-A. CMIaM — base de integração (F3, onda 1, 19/11/2026)

O CMIaM (CloudMountain Identity and Access Management) é um serviço próprio, com banco próprio, instalado no cliente: prova quem é a pessoa (OIDC) e cada produto continua emitindo a própria sessão. A onda 1 entregou a BASE no CMCRM e o M2-2 acrescentou a porta de máquina, com o interruptor em `local` (padrão): nada do que existia muda.

- **Módulo `apps/api/src/modules/cmiam-integration/`**: `integration-mode.ts` (modos, transições, classes de chave, `readIntegrationMode`), `managed-mode-block.guard.ts` (bloqueio em `managed`), `cmiam-external.controller.ts` + `cmiam-error-envelope.ts` (porta de máquina `/api/external/cmiam`: uma entrada para qualquer método e caminho; sem token válido, 401 no envelope do contrato), `cmiam-machine-auth.service.ts` (passos 1–13 pelo `authenticateMachineRequest` do `@cmiam/product-sdk`), `cmiam-machine-store.ts` (`iam_machine_key`, `iam_machine_jti`, `iam_applied_operation`), `cmiam-machine-routes.service.ts` (R01, R02, R03, R06, R07, R08, R09, R14, R15, R16, R17, R18; R06 e R09 usam `users-teams/last-admin.ts` e `users-teams/handover-items.ts`, os mesmos módulos do desligamento local), `cmiam-jwks-invalidation.ts` (gancho de R18, no-op até o M3-1), `cmiam-integration.commands.ts` (a lógica do comando local). O SDK entra vendorizado e assinado em `production/vendor/cmiam/` (ver `04-INTEGRACOES.md`); o módulo importa `AuthModule` só para R16 chamar `revogarSessoesDoUsuario`.
- **Licença (CRM-C, 07/12/2026)**: `/api/external/presales/v1` NÃO está em `ALWAYS_ALLOWED`: em `full_lockout` responde 503 + `Retry-After` com corpo do contrato `{error, message}` (o `AllExceptionsFilter` o escreve para esse prefixo); em `read_only` passa. O guard é fail-closed: erro de consulta nunca vai ao cache; reutiliza o último modo bom por até 5 min e, sem ele, nega com 503 `LICENSE_CHECK_UNAVAILABLE` tudo fora do `ALWAYS_ALLOWED`. Em `read_only` a configuração da IA (`/api/ai/org-settings`, `/api/ai/agents/:agentKey/settings`, `/api/ai/autonomy/promotions/*`) é negada; execução, chat e o par seguem.
- **Pool e guard com o banco fora (CRM-Cb, 07/12/2026)**: `createPool` (`packages/db/src/db.ts`) é a única fábrica de `pg.Pool` (API: `KYSELY_DB` e `KYSELY_BOOTSTRAP_DB`; worker: pool de aplicação e de retenção) e registra `pool.on("error")`: o erro de cliente ocioso (`57P01`...) não derruba mais o processo, é logado só com o código (no máximo 1 linha/10 s) e o pool reconecta sozinho. No guard de licença, só erro de INFRA (`isDbInfraError`: classe 08/53, 57P01-03, `ECONNREFUSED` e afins, mensagens de conexão perdida do `pg`) reaproveita o último modo bom (até 5 min, contados da última leitura bem-sucedida); outro erro nega na hora com 503. O último modo bom vive só na memória da instância.
- **Isenção e limite**: `/api/external/cmiam` e `/api/auth/cmiam` entram em `ALWAYS_ALLOWED` (`license-enforcement.guard.ts`); `GlobalRateLimitGuard` ganha baldes próprios por IP (`CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE`, padrão 300; `CMIAM_AUTH_RATE_LIMIT_PER_MINUTE`, padrão 120), fora do 600/min da interface.
- **Envelope de erro**: o `AllExceptionsFilter` global responde no envelope `{contract_version, request_jti, error{code,message,retryable,details}}` para o prefixo `/api/external/cmiam` (inclusive corpo que não é JSON), e o controller tem filtro próprio para o 429 de guard (com `Retry-After`).
- **`trustProxy` por lista fechada**: `TRUSTED_PROXIES` (IPs/CIDRs separados por vírgula) em `main.ts` via `common/trusted-proxies.ts`; `true`, `*`, número de saltos e `/0` são recusados e a API não sobe. Ausente: `request.ip` é o IP do socket, como sempre.
- **Origem única em dev**: `apps/web/vite.config.ts` repassa `/api` à API (`server.proxy`, `xfwd`) e `apps/web/.env.example` passa a `VITE_API_BASE_URL=/api`.
- **Instalação** (`infra/dedicated/`): `UV_THREADPOOL_SIZE=8` no `api`; montagem somente leitura de `CMCRM_CMIAM_DIR` (padrão `./cmiam`) em `/etc/cmcrm/cmiam` (CA, chave do cliente, pepper, modo 600, uid 1000); log de acesso do nginx SEM query em `/auth/cmiam/retorno`; NTP como requisito. Passo a passo em `INSTALACAO.md` §3.5.
- **Núcleo de sessão (M2-1)**: `cmiam-integration/managed-account.ts` (`lerEstadoDeContaGerida`: `managed` + vínculo ativo; mestre + janela de emergência) consultado por `AuthService.login`, `precisaTrocarSenha` (só quando a resposta seria `true`) e `trocarPropriaSenha`; `AuthService.abrirSessaoCmiam` e `revogarPorCmiamSid`. Erro de leitura do estado propaga: o login falha fechado. A verificação de JWS/V1-V19 NÃO mora aqui (é do `@cmiam/product-sdk`, M2-2/M3-1).
- **Comando local** `apps/api/scripts/cmiam-integration.ts` (conecta como `cmcrm_iam_admin`): ver `04-INTEGRACOES.md`.
- **Verificador de contingência (C-2a, 19/11/2026)** `apps/api/src/modules/cmiam-contingency/`: `contingency.service.ts` (o login de contingência pelo formulário local; `AuthService.login` o chama para a conta GERIDA no lugar do "compara contra null"), `contingency-gate.ts` (a interface `CmiamContingencyGate` e o token `CMIAM_CONTINGENCY_GATE`: o estado da ligação, a recusa durável e o registro do login; o padrão `ContingenciaFechada` nunca abre; a C-1 troca o provider), `contingency-limits.ts` (contadores no Postgres: IP, par identificador+IP com espera `blocked_until`, global, `start_ip`), `contingency-limit-key.ts` (chave própria do HMAC dos contadores, arquivo 600, falha fechada no boot), `contingency-peppers.ts` (pepper em arquivo 600), `verifier-concurrency.ts` (2 simultâneos, fila 10), `contingency-options.ts` (parâmetros por ambiente). R17 mora em `cmiam-machine-routes.service.ts`. `main.ts` chama `assertThreadpoolSize()` do SDK na partida (`UV_THREADPOOL_SIZE >= 8`; os scripts `dev` e `start` e os dois compose já fixam 8).
- **Login único (M3-1)** `apps/api/src/modules/cmiam-login/`: `cmiam-login.config.ts` (configuração estática lida do ambiente, `CMIAM_*`), `cmiam-oidc.service.ts` (UM `OidcClient` do SDK por processo, com `pinnedFetch` = CA + pino SPKI e `private_key_jwt` Ed25519; também é o provider de `CMIAM_JWKS_INVALIDATION`, o gancho de R18, e atualiza `iam_jwks_cache` pelo aviso e a cada ~10 min enquanto `managed`), `cmiam-login.service.ts` (`start` e `callback`), `cmiam-login.controller.ts` (`GET /auth/cmiam/start`, `POST /auth/cmiam/callback`; erro no contrato `{error}`, fora do `AllExceptionsFilter`), `cmiam-link-state.ts` (estado da ligação para o `start`; padrão "sempre disponível" até a contingência do bloco C). A prova (V1–V19) é do SDK (`OidcClient.validateIdToken`); aqui só se montam os fatos locais, mapeia-se o `ProofError` para o status do doc 01 §10 e abre-se a sessão por `AuthService.abrirSessaoCmiam` (JWT com o `sid` da linha local, nunca o central). `CmiamLoginModule` é importado pelo `CmiamIntegrationModule` e exporta o serviço OIDC para o logout (M3-2).
- **Contingência, parte 1 (C-1)** `apps/api/src/modules/cmiam-contingency/`: `cmiam-link-store.ts` (`PgLinkStateStore`: o `LinkStateStore` do SDK sobre `iam_link_state`, `SELECT ... FOR UPDATE`, uma linha de evidência e uma de auditoria `contingency.state_changed` por transição), `cmiam-link-prober.service.ts` (sondador de 10 s: `probeAvailability` do SDK sob a trava de sessão `pg_try_advisory_lock` de `cmiam-session-lock.ts`, `applyLinkEvent`, `runReconciliation` em `RECOVERING`, alerta ao sino nas entradas em `CONTINGENCY`/`ANOMALY`/`SERVICE_REFUSED` e na volta a `NORMAL`), `cmiam-security-feed.service.ts` (feed P05 de 30 s por `drainSecurityEvents`; também disparado por R18), `cmiam-contingency.commands.ts` + `scripts/cmiam-contingency.ts` (`declare|end|status`). O LEITOR do estado (`CmiamLinkStateService`, provider de `CMIAM_LINK_STATE`) mora em `cmiam-login/cmiam-link-state.ts`; `cmiam-login/cmiam-auditoria.ts` (`CmiamAuditoria`) grava `auth.cmiam.*` em `audit_log` e o alerta ao sino. O gate do verificador da C-2a é `cmiam-contingency/contingency-gate-ligacao.ts` (`ContingenciaPelaLigacao`: `verifierOpen` pela tabela do SDK, `refusalActive` pelo livro, `registerLogin` com evidência). O sondador e o feed vivem em `CmiamLinkModule` (`cmiam-link.module.ts`), à parte de `CmiamContingencyModule`, porque `AuthModule` importa este e o sondador precisa do `AuthModule`.
- **Web**: `apps/web/vite.config.ts` ganha o plugin `cmcrm-cmiam-retorno-referrer-policy` (`Referrer-Policy: no-referrer` por cabeçalho em `/auth/cmiam/retorno`, para `vite` e `vite preview`).

## 9. Pendências técnicas no código

**10 ocorrências de TODO/FIXME** (0 de `@deprecated`), medido com `grep -rn 'TODO\|FIXME\|XXX' apps/api/src apps/web/src --include='*.ts' --include='*.tsx'`. Lista completa em `08-PENDENCIAS.md`.

## Esquecimento: segundo plano, trilha e aviso de parada (26/12/2026)

- `passaDoLimite` conta os registros lidos que citam o titular, inclusive os que ficam em dúvida por homônimo: acima de `ERASURE_INLINE_LIMIT` (1.000) a requisição só enfileira.
- Não há máscara na inserção da trilha: a conta do programa não tem como ocultar o que grava. A linha da troca nasce inteira e é ocultada DEPOIS do commit por `audit_log_subject_mask` (0165), que só `cmcrm_retention` executa. Na requisição, a purga roda logo depois; no segundo plano, no fim da troca conferida (os identificadores saem das linhas do titular, então ela roda uma vez).
- Trabalho sem andar há 10 minutos (worker fora do ar, início que falhou): `avisarTrocasParadas` roda na leitura do sino (`GET /notifications`) e avisa os `org_admin`. `repetirTrabalhoDeTexto` rearma o aviso. Se ninguém da organização abrir o produto, o aviso não é gerado.
- `state.purga` é gravável pela conta do programa: o worker só aceita dele o que `alvoDaPurga` confere (cadastro do trabalho já eliminado, conversas e vínculo com a linha de apagamento na trilha, identificador externo desse vínculo).
- Limite conhecido: enquanto a troca em segundo plano não conclui (andando, `falhou` ou `incompleto`), a trilha do titular guarda o texto anterior e o pedido segue `pendente`. A purga reconhece o nome escrito como no cadastro: com dois espaços ou quebra de linha no meio, o valor antigo fica na linha.
- O envelope limpo de demanda ainda não entregue é aplicado por gatilho na entrega. A trilha de `presales_demands` não guarda `envelope`, `sheet` nem `objective` (0154).
- Contato compartilhado: `separarContatos` procura cada e-mail e telefone em outra pessoa, usuário, lead de outro nome, dado enriquecido e campo personalizado. Se outro cadastro tem, o texto não é trocado, só contado e avisado, e a conversa sem vínculo com o titular não é apagada por esse contato.
- Aviso de troca parada: `HealthReadinessService` (processo da API) procura a cada 60 s, sem depender do worker nem de alguém abrir o sino. Enumera `organizations.id` com `withScheduler` (registrado em `with-scheduler-allowlist.spec.ts`). Com a API fora do ar não há aviso.
- CPF, CNPJ, RG e outros documentos em texto livre não são procurados; a tela do pedido diz isso.

## Esquecimento: contato que identifica (26/12/2026)

Só vira critério (apagar conversa, trocar texto, reconhecer o próprio titular) o e-mail com "@" ou o telefone com 8 dígitos ou mais que nenhum outro cadastro ativo tem. A regra é `identificaContato` (`packages/db/src/erasure-text-match.ts`), aplicada em `separarContatos` e `countNamesakes`. O que fica de fora entra em `podeFicar`, na prévia e no resultado, sem o valor.

Quais conversas são do titular é uma função só, `conversasDoTitular` (`packages/db/src/erasure-alcance.ts`): as vinculadas a ele e as gravadas com contato que identifica. Eliminação, prévia e exportação (`atendimento-titular.service.ts`) usam a mesma. `avisosDasConversas` conta o que fica de fora, separando as sem vínculo das vinculadas a outro cadastro; na exportação vem em `avisos`, fora do arquivo entregue. Não há rota para apagar uma conversa.
