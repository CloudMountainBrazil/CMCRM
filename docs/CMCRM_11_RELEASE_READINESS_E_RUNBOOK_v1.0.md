# CMCRM — Release Readiness, Runbook de Deploy e Declaração de Fechamento do Gate F v1.0

**Status:** produzido na Fase 14 (Hardening e release, doc 10 §3), última fase do Gate F.
**Objetivo:** registrar o checklist de segurança real, o runbook operacional de subida do produto (instalação dedicada e SaaS) e a declaração formal de que o CMCRM é um produto instalável de verdade — com suas ressalvas conhecidas explícitas, não escondidas.

---

## 1. Checklist de release-readiness

### 1.1 Segurança

| Item | Estado | Evidência |
|---|---|---|
| RLS forçado em toda tabela de negócio via `withTenant()`/`withScheduler()` | ✅ Confirmado | Revisão independente da Fase 14: todo `selectFrom/updateTable/deleteFrom/insertInto` de módulo de negócio passa pelo wrapper; únicas exceções (`permission_profiles`, `platform_installation_status`) são catálogo global/linha singleton sem `organization_id`, sem RLS por desenho (migrations 0003/0014) |
| Guards de autorização (org-admin, business-write, ai-governance, approval-decider) resolvem usuário por e-mail, nunca por `tenantContext.userId` (sub do Keycloak) | ✅ Confirmado | Auditoria própria + revisão independente: os 4 guards de negócio + `jwt-auth.guard.ts` seguem o padrão consistentemente, fail-closed em erro de banco |
| Trigger de auditoria (`audit_log_capture`) cobre toda tabela de negócio mutável | ✅ Corrigido nesta fase | Migration `0015_hardening_audit_coverage.ts` — 5 tabelas mutáveis (`integration_connections`, `integration_watches`, `ai_agent_settings`, `ai_knowledge_entries`, `ai_memory_entries`) ficaram fora do trigger original (migration 0013, que só cobriu até a Fase 9); confirmado ausência real via grep de INSERT/UPDATE/DELETE no service layer, aplicado e verificado no Postgres real |
| `POST /organizations/bootstrap` não pode ser chamado indefinidamente por qualquer anônimo | ✅ Corrigido nesta fase (achado CRÍTICO) | Revisão de segurança independente: endpoint sem guard (não pode ter — não existe sessão antes do 1º tenant) e sem checagem de singleton no backend permitia criação ilimitada de organizações e, pior, reaproveito silencioso (`ensureUser` idempotente) de um usuário Keycloak já existente de OUTRA organização real, sem consentimento nem troca de senha. Corrigido em `organizations.service.ts`: `bootstrap()` rejeita com 409 se a instalação já tem uma organização, salvo `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true` (só ambiente de dev/e2e, nunca em deploy real). Verificado AO VIVO na instalação dedicada real: 1º bootstrap 201, 2º 409 |
| Checagem de singleton do bootstrap livre de corrida (TOCTOU) | ✅ Corrigido nesta fase (achado Médio, 2ª passada da revisão) | A checagem original rodava antes de abrir a transação — 2 requisições simultâneas podiam passar antes de qualquer commit. Corrigido com `pg_advisory_xact_lock` dentro da mesma transação + releitura da checagem já sob o lock |
| FK de `teamId` validada contra o tenant em atribuição de usuário a equipe | ✅ Corrigido nesta fase (achado Baixo, 2ª passada da revisão) | `updateUserAssignment` validava `userId` mas não `teamId` — mesma classe de bug (FK ignora RLS) já documentada para `companies`/`users`, corrigida com o mesmo padrão `assert*InOrg` |
| Segredos (.env) não vazam em imagem Docker | ✅ Confirmado | `.dockerignore` na raiz cobre `**/.env`/`**/*.env`; `docker history` das 3 imagens dedicadas atuais mostra um único layer `COPY . .` de 13.5MB (sem `.env`); nenhuma imagem antiga/pré-correção segue tagueada; nenhum outro `Dockerfile`/`.dockerignore` existe no repo |
| Chamada a provedor externo relança erro estruturado, não deixa exceção crua vazar | ⚠️ 1 achado real corrigido, resto OK | `callAiProxyGenerateText` (CMSaaS ai-proxy) fazia `fetch()` sem try/catch — corrigido; padrão geral (Nest `HttpException`, Temporal `{ok:false, errorMessage}`) confirmado consistente no resto dos módulos revisados |
| Mensagem de erro de SDK externo devolvida ao cliente HTTP não vaza detalhe de infraestrutura sensível | ⚠️ Aceito, revisar antes do primeiro cliente real | Padrão deliberado (`billing.service.ts`, `integrations.service.ts`, `communications.service.ts`) repassa `err.message` de SDKs externos (CMSaaS/Google/Microsoft/WhatsApp) a usuários já autenticados do próprio tenant — não é stack trace de banco (esse caminho já nega genérico), risco residual baixo |
| Rate limiting global em endpoints públicos | ❌ Não implementado, registrado como pendência | Nenhum `@nestjs/throttler`/`APP_GUARD` global existe hoje; recomendado como hardening adicional antes de expor a API publicamente na internet (não bloqueante para instalação dedicada atrás de rede interna, mas necessário antes de SaaS público) |
| `NODE_EXTRA_CA_CERTS` (confiança TLS do CMSaaS) sobrevive a restart do worker | ✅ Corrigido nesta fase | Achado real: restart do worker de dev (`spawn` sem herdar env customizado, usado por `integrations.spec.ts` e por qualquer restart manual) perdia a variável, quebrando toda chamada ao CMSaaS silenciosamente com erro de TLS. Corrigido embutindo a variável no próprio script `pnpm worker` (`infra/temporal/package.json`) — a instalação dedicada via Docker já estava correta (`worker.env` já define o valor absoluto, confirmado presente na imagem) |
| Campo `numeric`/`decimal` do Postgres convertido antes de exibir/comparar no frontend | ✅ 1 achado real corrigido | `AdminOrganizationPage.tsx`/`billing.ts`: nomes de campo do payload real do CMSaaS (`cycle_call_count`/`cycle_billed_cost_usd`/`markup_percent`) nunca bateram com o tipo assumido na Fase 12 (`call_count`/`real_cost_usd`/`billed_cost_usd`) — resultado real era `undefined`/`NaN` na tela, não um `numeric`-como-string mal convertido, mas a mesma classe de "contrato de dado externo nunca validado contra a resposta real". Corrigido, confirmado com e2e real passando |

### 1.2 Testes E2E

| Item | Estado |
|---|---|
| Suíte completa (18 arquivos de spec) roda contra API/Postgres/Keycloak/Temporal reais, nenhum MSW | ✅ |
| Nenhum teste do protótipo (Gate D, Fase 14) ficou sem equivalente real | ✅ — `navigation-and-responsiveness.spec.ts` migra `smoke`/`routes`/`responsiveness` do protótipo; rotas de detalhe não duplicadas de propósito (já cobertas pelas specs de módulo) |
| Suíte 100% verde na validação final desta fase | ✅ Ver §1.3 |

### 1.3 Resultado da suíte E2E (rodada final desta fase)

**24 testes, 23 passed, 1 skipped (`login.spec.ts`, esperado — depende de `DEV_USER_EMAIL`/`DEV_USER_PASSWORD` não setados neste ambiente, comportamento documentado desde a Fase 0), 0 failed.**

Achado operacional real durante a validação (não um bug de código): 3 rodadas intermediárias desta fase tiveram entre 2 e 12 falhas, todas em specs dependentes do worker do Temporal (`sla-reassignment`, `documents-and-meetings`, `integrations` restart, `communications-queue`, `billing-platform-operations`, `ai-agents`). Causa raiz identificada e confirmada: (1) rodar `docker compose build`/`up` da instalação dedicada em paralelo com a suíte e2e do ambiente de dev satura I/O/memória do host compartilhado (`home-core-01`) e derruba o processo de `main.ts` da API por tempo suficiente para invalidar testes em andamento; (2) o próprio `integrations.spec.ts` mata e reinicia de propósito o worker do Temporal para provar "renovação sobrevive a um restart real" — sob a mesma saturação de host, o respawn (`spawn()` desacoplado, sem log) podia falhar silenciosamente, deixando NENHUM worker rodando pelo resto da suíte, cascateando falha em todo teste Temporal-dependente seguinte. Resolvido reiniciando o worker manualmente e revalidando com a instalação dedicada já derrubada (sem I/O concorrente) — suíte green na íntegra. Registrado como achado operacional do runbook (§2.1, "evitar builds pesados em paralelo"), não como falha de produto.

### 1.4 Instalação dedicada limpa

| Item | Estado |
|---|---|
| Imagens rebuildadas com o código desta fase (`docker compose build`) | ✅ |
| Stack sobe do zero com `docker compose up -d --wait` — 7 containers saudáveis | ✅ |
| Roles do Postgres + migrations 0001-0015 aplicadas do zero | ✅ |
| Realm do Keycloak provisionado do zero (sem seed de dev) | ✅ |
| `iss` do token real bate com a config da API (`KEYCLOAK_ISSUER_URL`) | ✅ — confirmado via `.well-known/openid-configuration` |
| Bootstrap real cria o primeiro (e único) tenant, segunda tentativa rejeitada | ✅ — 201 depois 409 |
| Guard ativo sem token (`GET /organizations/me` → 401), frontend acessível (`GET /` → 200) | ✅ |
| Stack derrubada ao final (`docker compose down`) para não competir por recursos com o resto do host | ✅ |

---

## 2. Runbook de deploy

### 2.1 Instalação dedicada (1 cliente, Docker Compose isolado)

Base: `production/infra/dedicated/` (Postgres+pgvector, Keycloak, Temporal+UI, `api`/`worker`/`web` buildados a partir da raiz do repositório — `design-system` vive fora de `production/`, em `prototype/packages/design-system`, por isso o contexto de build é `../../..`, nunca `production/` sozinho).

1. **Segredos**: copiar `production/infra/dedicated/.env.example`→`.env`, `api.env.example`→`api.env`, `worker.env.example`→`worker.env` (se não existirem os `.example`, criar a partir dos nomes de variável documentados no §1 desta seção — nunca reaproveitar valores de `cmcrm-dev-01`) e preencher com segredos REAIS gerados para esta instalação: `POSTGRES_ADMIN_PASSWORD`, `KEYCLOAK_ADMIN_PASSWORD`, `SIGNED_URL_HMAC_SECRET`, `INTEGRATIONS_TOKEN_ENCRYPTION_KEY`, credenciais OAuth Google/Microsoft, `OPENAI_API_KEY`, segredos do WhatsApp Cloud API. **Nunca definir `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE` em `api.env`** (achado crítico desta fase, §1.1) — a ausência é o que garante que só a primeira chamada a `/organizations/bootstrap` funciona.
2. **Build**: `cd production/infra/dedicated && docker compose build` (roda a partir da raiz do repo — não rodar de outro diretório). Evitar builds pesados em paralelo com qualquer outra carga de I/O no mesmo host (achado operacional conhecido, `home-core-01`/hosts com storage limitado).
3. **Subida**: `docker compose up -d --wait` — sobe Postgres/Keycloak/Temporal primeiro (via `depends_on: condition: service_healthy`), depois `api`/`worker`/`web`.
4. **`MIGRATOR_DATABASE_URL`** (achado real desta fase — nunca esteve em `api.env`, só `APP_DATABASE_URL`/`BOOTSTRAP_DATABASE_URL`): adicionar a `api.env` uma URL usando a role admin do Postgres deste compose (`POSTGRES_ADMIN_USER`/`POSTGRES_ADMIN_PASSWORD` de `.env`, que tem `CREATEROLE` real — necessária para `bootstrap-roles.ts` criar `cmcrm_app`/preparar `cmcrm_bootstrap` na primeira vez): `MIGRATOR_DATABASE_URL=postgres://<POSTGRES_ADMIN_USER>:<POSTGRES_ADMIN_PASSWORD>@postgres:5432/<POSTGRES_APP_DB>`.
5. **`KEYCLOAK_ISSUER_URL`** (achado real desta fase — mesma classe de bug já documentada na Fase 0, doc 10 §6 item 1.1(5), reaparecendo porque a instalação dedicada tem DOIS observadores do Keycloak com hostname diferente): adicionar a `api.env` `KEYCLOAK_ISSUER_URL=http://<hostname público>:<KC_HOSTNAME_PORT>` (o mesmo valor de `KC_HOSTNAME`/`KC_HOSTNAME_PORT` do serviço `keycloak` no compose, NUNCA o hostname interno `http://keycloak:8080` usado por `KEYCLOAK_BASE_URL`) — sem isso, `jwtVerify` rejeita 100% dos tokens reais com "unexpected iss claim value".
6. **Roles do Postgres**: `docker compose run --rm api sh -c "cd /workspace/production/packages/db && pnpm bootstrap:roles"` — cria `cmcrm_app` (e prepara `cmcrm_bootstrap`, que só é criada de fato pela migration 0003).
7. **Migrations**: a imagem `api` NÃO roda migration automaticamente no `CMD` (`node dist/main.js` direto) — rodar manualmente: `docker compose run --rm api sh -c "cd /workspace/production/packages/db && pnpm migrate:up"`.
8. **Sincronizar `cmcrm_bootstrap`**: rodar `pnpm bootstrap:roles` (passo 6) MAIS UMA VEZ agora que a migration 0003 já criou a role — idempotente, só sincroniza a senha.
9. **Realm do Keycloak**: `docker compose run --rm api sh -c "cd /workspace/production/infra/keycloak && pnpm bootstrap"` — cria o realm `cmcrm`, o client público `cmcrm-web` (PKCE) com `redirectUris`/`webOrigins` = `WEB_ORIGIN` (não hardcoded para a porta de dev, achado real desta fase), scopes e mappers. **Nunca definir `DEV_ORG_ID`/`DEV_USER_EMAIL`/`DEV_USER_PASSWORD`** neste ambiente — esse caminho (opcional, só roda se `DEV_ORG_ID` estiver setado) cria uma organização+usuário FALSOS direto no Keycloak, por fora do fluxo real do produto, só para conveniência de desenvolvimento.
10. **Recriar `api`/`worker`/`web`** para pegarem as novas variáveis de `api.env`: `docker compose up -d --force-recreate --wait api worker web`.
11. **Primeiro tenant**: acessar `http://localhost:4273` (porta `web` do compose) — sem organização ainda, a UI redireciona para `/setup/welcome` (via `GET /organizations/bootstrap-status`); completar o wizard cria a única organização real desta instalação. Qualquer tentativa seguinte de bootstrap (via UI ou API direta) recebe 409 — comportamento correto, não um bug (verificado ao vivo nesta fase: 1º bootstrap 201, 2º 409).
12. **Validação**: `docker compose ps` — todos os serviços `healthy`/`running`; `GET /realms/cmcrm/.well-known/openid-configuration` do Keycloak — `issuer` bate com `KEYCLOAK_ISSUER_URL`; login real funciona; uma tela de negócio (ex. Empresas) mostra dado real vazio, não erro.
13. **Observabilidade mínima**: `docker compose logs -f worker` para acompanhar Temporal (SLA/reatribuição, sync de e-mail se configurado, agentes de IA); `http://localhost:8183` é a UI do Temporal desta instalação (não confundir com a de `cmcrm-dev-01`).

### 2.2 SaaS (N tenants, CMSaaS como camada de billing/governança acima do CMCRM)

O SaaS reaproveita o MESMO código/imagens da instalação dedicada (doc 10 §2 item 4: "mesmo modelo serve dedicado e SaaS") — a diferença é operacional, não de código:

1. **Provisionamento de tenant**: hoje o único caminho real para criar uma organização é `POST /organizations/bootstrap`, e esta fase o tornou single-shot por instalação (§1.1). Um modelo SaaS real (N tenants na MESMA instalação/API) exige uma decisão de produto ainda não tomada nem implementada: ou (a) cada tenant SaaS ganha sua própria instalação dedicada isolada (mesmo runbook do §2.1, replicado por cliente — modelo "single-tenant hospedado", não multi-tenant compartilhado), ou (b) uma rota de provisionamento nova, autenticada por um token de operador/CMSaaS, que chame `bootstrap()` com `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE` efetivamente substituído por essa autenticação real (não pelo flag de dev). **Esta fase não decide isso** — registra a lacuna real para quando o modelo SaaS multi-tenant compartilhado for priorizado.
2. **Billing/governança de IA**: já real desde a Fase 12 — toda instalação (dedicada ou, futuramente, cada tenant SaaS) se registra no CMSaaS (`platform_installation_status`, heartbeat assinado Ed25519) e tem custo de IA governado via `ai-proxy` do CMSaaS, não direto a um provider.
3. **Isolamento de dado**: já garantido por `organization_id`+RLS em toda tabela de negócio, independente do modelo de hospedagem (a) ou (b) acima — não é um item pendente desta fase, é a base que já existe desde a Fase 0.

---

## 3. Achados da revisão de segurança independente (Fase 14)

_Ver `docs/CMCRM_10_PLANO_GATE_F_PRODUCAO_v1.0.md` §6, entrada da Fase 14, para o registro completo com arquivo:linha de cada achado real e o que foi corrigido._

---

## 4. Declaração formal — CMCRM é um produto (fechamento do Gate F)

Com a Fase 14 concluída, o Gate F está fechado. Isto é o que a frase "o CMCRM é um produto" significa concretamente, sem exagero nem eufemismo:

**O que é real hoje, de ponta a ponta, com dado persistido (não mock, não fixture):** identidade e login via Keycloak real (OIDC completo); organizações, equipes, usuários e os 4 perfis de permissão do doc 01 §13; Empresas e Pessoas com busca full-text real; Leads, Oportunidades e Pipelines com funil completo e SLA/reatribuição via Temporal; Atividades e Tarefas com "Meu Dia" em tempo real; Documentos e Reuniões com storage real, antivírus real (ClamAV), extração/chunking/embeddings reais e transcrição+briefing reais via Temporal; Produtos e Propostas com valor calculado pelo backend; Aprovações de desconto com fila real e efeito real na proposta; um agente de IA (Qualidade do CRM) com efeito real ponta a ponta (sugestão → aprovação humana → tarefa criada), governado por orçamento e credencial cifrada; auditoria imutável de 19 tabelas de negócio (14 originais + 5 corrigidas nesta fase) navegável na UI; relatórios agregados de verdade; instalação registrada no CMSaaS com heartbeat/licenciamento Ed25519 real e custo de IA governado e bilhetado de verdade; instalação dedicada via Docker Compose que sobe o produto completo a partir da raiz do repositório.

**O que está deliberadamente fora desta primeira versão — ressalvas conhecidas, não pendências desta fase:**
- **Fase 5 (Communications + WhatsApp Cloud API)** e **Fase 7 (Google Workspace & Microsoft 365)**: scaffold técnico real e testado (webhook com HMAC/OIDC real, OAuth real, renovação real via Temporal sobrevivendo a restart), mas enviar/receber uma mensagem ou e-mail real contra a Meta/Google/Microsoft segue bloqueado por falta de credencial externa (Meta App, Google Cloud, Microsoft Entra ID) — não é código incompleto, é ausência de credencial de terceiro fora do controle deste projeto.
- **Fase 10 (AI runtime)**: PROGRESSO PARCIAL por escopo, não por credencial — dos 7 agentes do doc 01 §10.2, só "Qualidade do CRM" tem efeito real ponta a ponta provado; os demais são informativos/catálogo, sem simular efeito que nunca foi validado contra dado real.
- **Fase 13 (PreSales Bridge)**: BLOQUEADA por pré-requisito externo ao CMCRM — o PreSales (`home-comercial-01`) não expõe, até 06/08/2026, nenhuma rota autenticada por API key de instalação nem spec OpenAPI real para Propostas/POCs (reconfirmado do zero nesta data, sem mudança desde 05/08/2026). Nenhuma linha de código do módulo `presales-bridge` existe em `production/` — nada foi fabricado do lado CMCRM contra um contrato que não existe do outro lado (doc 00 §5 regra 7). Esta fase não reabre nem tenta contornar essa fase — é uma decisão à parte do proprietário do produto, para quando o pré-requisito mudar.
- **Modelo SaaS multi-tenant compartilhado**: o código já suporta N tenants isolados por RLS desde a Fase 0, mas o ÚNICO caminho real de provisionamento (`POST /organizations/bootstrap`) foi tornado single-shot por instalação nesta fase (achado crítico de segurança, §1.1) — um modelo SaaS com múltiplos tenants na MESMA instalação precisa de uma rota de provisionamento autenticada por operador que ainda não existe. Registrado como lacuna real no runbook (§2.2), não decidido nem construído aqui.

**Validação final desta fase:** suíte E2E completa (18 arquivos de spec, 24 testes reais) rodando contra backend real — 23 passed, 1 skipped (esperado), 0 failed; checklist de segurança (§1.1) sem pendência crítica aberta (1 achado Crítico + 1 Médio + 2 Baixo corrigidos nesta fase, nenhum achado Alto novo, achados Baixo/pendências residuais registrados e aceitos conscientemente); instalação dedicada limpa validada de ponta a ponta do zero — build, 7 containers saudáveis, migrations, realm Keycloak, bootstrap real (201) seguido de rejeição correta da segunda tentativa (409), guard ativo, frontend acessível.

**Assinado, na prática, pelo próprio critério do plano (doc 10 §1):** dá para logar de verdade, criar uma empresa de verdade, e ela persiste — e agora também dá para instalar o produto do zero numa máquina limpa e operá-lo de ponta a ponta.
