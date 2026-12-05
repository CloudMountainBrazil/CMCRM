# Arquitetura

Visão de conjunto. O detalhe medido, com arquivo e linha, está em [01-ARQUITETURA.md](../01-ARQUITETURA.md), [02-DOMINIO.md](../02-DOMINIO.md) e [04-INTEGRACOES.md](../04-INTEGRACOES.md).

## Componentes

| Componente | Tecnologia | Papel |
|---|---|---|
| `apps/web` | React 19, Vite, TanStack Router e Table, Tailwind | Interface. Em instalação, é servida atrás do `proxy` na mesma origem da API |
| `apps/api` | NestJS 11 sobre Fastify 5, Kysely | API HTTP sob o prefixo `/api` |
| worker | Node com Temporal (`production/infra/temporal`) | Jobs e agendadores: IA, sincronização de e-mail e calendário, retenção, heartbeat |
| PostgreSQL | `pgvector/pgvector:pg18` no compose dedicado | Dados do produto, incluindo vetores da base de conhecimento |
| Temporal | `temporalio/auto-setup` | Orquestração de workflows. Tem Postgres próprio |
| ClamAV | `clamd` por TCP | Varredura antivírus dos documentos enviados |
| `proxy` (nginx) | Compose de instalação | Ponto de entrada único: `/` para o web, `/api` para a API |

Os pacotes compartilhados ficam em `production/packages`: `db` (esquema, migrações, isolamento por organização), `ai-gateway`, `contracts` (tipos gerados do OpenAPI), `integrations-security`, `password-policy` e `update-plan`.

## Camadas da API

Cada módulo em `apps/api/src/modules/<modulo>` segue a mesma ordem: controller (rota e guard), service (regra de negócio) e DTOs de validação. Não há camada de repositório: o service chama o Kysely dentro de `withTenant`, que grava a organização corrente na sessão do Postgres antes de cada consulta. O módulo `presales-inbound` é a exceção na entrada: autentica por chave de par, sem sessão de usuário.

## Banco de dados

- PostgreSQL com migrações numeradas em `production/packages/db/migrations` (a mais recente na data deste documento é a `0137`).
- **Isolamento por organização**: as tabelas de negócio têm RLS forçada por `organization_id` (ADR 0002). A aplicação conecta como `cmcrm_app`, sem bypass de RLS.
- **Roles estreitas**: `cmcrm_bootstrap` só cria a primeira organização. `cmcrm_retention` só apaga linhas de `audit_log`, dentro da organização corrente. A trilha de auditoria é imutável para `cmcrm_app` (só `select` e `insert`).
- Migrações e roles são aplicadas por `bootstrap-roles.ts` e `migrate.ts`, nesta ordem: roles, migrações, roles de novo. Ver [instalação](instalacao-e-configuracao.md).

## Filas e agendadores

A fila é o Temporal. O worker executa os workflows e as activities (36 de cada, na última contagem de 09/09/2026, em `production/infra/temporal/src`). Temas: IA (análise, ações, autonomia, embeddings, transcrição), documentos, saúde, sincronização IMAP e de calendário, mensagens de oportunidade, PreSales, retenção LGPD, varredura de SLA e heartbeat do CMSaaS.

Os agendadores não nascem sozinhos. Cada um é criado por um script `ensure-*-schedule` do pacote `infra/temporal`, rodado uma vez por instalação (passo 7 do [roteiro de instalação](../../production/infra/dedicated/INSTALACAO.md)). Sem eles o produto sobe, a tela abre e nada acusa o que falta: não há heartbeat para o CMSaaS nem expurgo de retenção.

## Integrações

| Integração | Direção | Observação |
|---|---|---|
| CMSaaS | CMCRM chama e é chamado | Heartbeat periódico, licença, governança de custo de IA, proxy de IA e proxy de dados de CNPJ. O produto instalado não fala direto com fornecedor externo |
| PreSales | PreSales chama o CMCRM | Porta `/api/external/presales/v1`, autenticada por chave de par (`x-pair-key`). Catálogo de 29 eventos |
| CMIaM | Ambos | Login único (OIDC) e porta de máquina `/api/external/cmiam`. Modo `local` por padrão; nada muda até alguém ligar o modo gerido |
| Google Workspace | Ambos | OAuth2, Calendar e Gmail, webhook Pub/Sub |
| Microsoft 365 | Ambos | OAuth2 (MSAL), Graph e subscriptions |
| Read.ai | Webhook de entrada | Transcrição de reuniões |
| SMTP/IMAP | CMCRM chama | E-mail próprio por organização |
| Meta/WhatsApp | CMCRM chama | Variáveis `META_*`. Estado em produção: a confirmar |

Regra da casa para integração entre sistemas: por Tailscale, com nome MagicDNS completo, nunca por IP de LAN.

## IAcache: IA direta no provedor (D17)

Quando o ai-proxy do CMSaaS não responde (status 0 ou 5xx, nunca 4xx), `chamar` em `packages/ai-gateway/src/gateway.ts` tenta o provedor direto, com a chave própria da instalação. O cabeçalho do arquivo registra que a D17 (05/12/2026) substitui a D16 só nesse fallback.

| Peça | Onde |
|---|---|
| Criptografia do envelope, par X25519, `X-Usage-Signature` | `packages/integrations-security/src/iacache.ts` |
| Adaptadores OpenAI/compatível e Anthropic (só `fetch`) | `packages/ai-gateway/src/offline.ts` |
| Estado: par, envelope, saldo, outbox, lote | `packages/db/src/iacache.ts` (tabelas `platform_iacache`, `ai_offline_outbox`, migration 0144) |
| Recepção no heartbeat, `opcoesDoGateway`, envio do lote | `infra/temporal/src/activities.ts` (`runCmsaasHeartbeat`, `runIacacheUsageBatch`) e `workflows.ts` (`iacacheUsageBatchWorkflow`) |

Regras: a assinatura Ed25519 do `kid` é verificada antes de decifrar; `version` é monotônica; o relógio local não pode estar mais de 5 minutos antes do maior `issued_at` visto; `expires_at` é conferido em `opcoesDoGateway` e de novo na chamada. O saldo é `orçamento faturado − faturado na emissão − estimado offline ainda não declarado`. Cada chamada grava o outbox antes de entregar a resposta; se a gravação falha, a resposta é descartada. `ai_runs.origin = 'offline'` e `pricing_source = 'offline'` marcam essas execuções.

**Pontos que o desenho fixado deixa abertos e que o código assume** (confirmar com o CMSaaS): `epk` e a pública da instalação em SPKI DER base64; `nonce` em 12 bytes base64; `ciphertext` = base64 de texto cifrado + tag GCM de 16 bytes; `recipient_fpr` = SHA-256 hex da SPKI; `task_models` = lista de `{task_type, model, provider?}`. Até o keyset (contrato C1) existir, `chavePublicaDoKid` em `cmsaas-client.ts` devolve a chave pública já fixada para qualquer `kid`; o keyset a substitui.

Cobertura: chamadas síncronas da API (explicação de pontuação, ficha do edital) ainda não usam o fallback e continuam falhando fechado como na D16.

## Autenticação

Autenticação própria do produto (JWT assinado com `AUTH_JWT_SECRET`, sessões no banco, política de senha configurável por organização). O Keycloak foi aposentado em 09/09/2026. Com o CMIaM ligado, o login único prova a identidade e o CMCRM continua emitindo a própria sessão; em falha do CMIaM existe contingência pelo formulário local.

## Observabilidade

Logs em JSON (Pino), traços OpenTelemetry, erros no GlitchTip (compatível com Sentry), e a pilha opcional de Grafana, Tempo, Loki e Prometheus em `production/infra/observability`. Ver [operação](operacao.md).
