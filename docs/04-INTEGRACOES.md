# 04 — Integrações

Medido no código (`apps/api/src/modules/integrations/`, `production/infra/temporal/src/integrations/`), não em documento de arquitetura. Todas as credenciais citadas abaixo são **nomes** de variável de ambiente, nunca valor.

## Google Workspace

- **Código**: `apps/api/src/modules/integrations/google/` — `oauth-client.ts` (OAuth2 via `googleapis` 174.0.0), `calendar-client.ts` (Google Calendar), `verify-push-token.ts` (valida JWT de push do Google), `scopes.ts` (`GMAIL_SCOPES`, `CALENDAR_SCOPES`).
- **Direção**: CMCRM chama (OAuth2 iniciado pelo usuário, refresh token armazenado e rotacionado) **e** recebe (webhook Google Pub/Sub → `integrations/webhooks/google`).
- **Contrato**: OAuth 2.0 Authorization Code + Google Calendar API + Pub/Sub push.
- **Credencial esperada**: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `GOOGLE_PUBSUB_TOPIC`, `GOOGLE_PUBSUB_PUSH_AUDIENCE`, `GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL` (`apps/api/.env.example`).
- **Status medido**: `loadGoogleOAuthEnvConfig()` falha explicitamente ("fail-fast") se a credencial não estiver provisionada — ou seja, hoje esta integração **não está configurada** neste ambiente de desenvolvimento.
- **O que quebra se cair**: sincronização de calendário e (por extensão) o módulo `meetings` perde a fonte de evento; não há indicação de que outro fluxo de negócio dependa dela de forma síncrona.

## Microsoft 365 / Entra ID

- **Código**: `apps/api/src/modules/integrations/microsoft/` — `oauth-client.ts` (`@azure/msal-node` 5.5.0, `ConfidentialClientApplication`), `graph-client.ts`, `calendar-client.ts`, `subscriptions.ts` (Microsoft Graph Change Tracking).
- **Direção**: CMCRM chama (OAuth2 + `tenant_id`) **e** recebe (webhook Microsoft Graph Subscriptions → `integrations/webhooks/microsoft`).
- **Contrato**: OAuth 2.0 via MSAL + Microsoft Graph API + subscriptions de mudança.
- **Credencial esperada**: `MS_OAUTH_CLIENT_ID`, `MS_OAUTH_CLIENT_SECRET`, `MS_OAUTH_REDIRECT_URI`, `MS_GRAPH_NOTIFICATION_PUBLIC_URL`.
- **Status medido**: mesma classe de fail-fast em `loadMicrosoftOAuthEnvConfig()` — **não provisionada** neste ambiente.
- **O que quebra se cair**: mesmo escopo do Google — calendário/e-mail Outlook.

## CMSaaS (SaaSManager — plataforma da frota CloudMountain)

- **Código**: `apps/api/src/modules/cnpj-enrichment/cnpj-enrichment.service.ts` (usa `CMSAAS_BASE_URL`), `apps/api/src/modules/platform-operations/subscription.service.ts` (heartbeat), `production/infra/temporal/src/integrations/` (activity de heartbeat periódico).
- **Direção**: CMCRM chama (heartbeat periódico, intervalo `CMSAAS_HEARTBEAT_INTERVAL_SECONDS`, default 1800s) **e** CMSaaS chama CMCRM (webhook/porta de máquina em `external/presales/v1` — ver `03-FLUXOS.md` Fluxo 3, embora tecnicamente o chamador imediato seja o produto PreSales, autenticado via CMSaaS).
- **Contrato**: `CMSAAS_BASE_URL` + `CMSAAS_INSTALLATION_API_KEY`; decisão de integração registrada em `docs/adr/0013-integracao-cmsaas.md`.
- **O que quebra se cair**: sem heartbeat, a instalação para de reportar status à plataforma (`platform_installation_status`, `platform_update_state` — ver `02-DOMINIO.md`); governança de custo de IA (`billing`) depende do CMSaaS como camada centralizadora (`docs/adr/0011` §6, citado em `billing.controller.ts:14-18`).

## Produto PreSales (via porta `external/presales/v1`)

- **Código**: `apps/api/src/modules/presales-inbound/` — controller, `pair-key-verifier.service.ts`, `inbound-idempotency.ts`, `inbound-contract.ts`.
- **Direção**: PreSales chama CMCRM (8 caminhos: `pair/verify`, busca/criação de empresa, criação de oportunidade, eventos/estado/proposta/mensagem de demanda, upload de documento de proposta).
- **Contrato**: `docs/cdc/16-contratos/cmcrm-inbound.v1.yaml` — vive em outro repositório (`fleet-manager`), não neste; autenticação por chave de par (`x-pair-key`), não por sessão de usuário.
- **O que quebra se cair**: o handoff pré-vendas → comercial para — nenhuma demanda nova de pré-vendas vira oportunidade automaticamente; o comentário do controller (linha 269-276) mostra que qualquer caminho fora do contrato já responde 404 mesmo com chave válida, então uma mudança no contrato do lado do PreSales sem correspondência aqui já é visível como 404, não como erro silencioso.
- **Ligação interna nova (ADR 0015, 23/09/2026)**: `PresalesService.rascunharFicha` monta a ficha (`ProjectSheet`) que viaja neste contrato lendo edital via IA sob demanda. `proposeOpportunityEnrichmentActivity` (fim de `documentProcessingWorkflow`) lê o MESMO tipo de conteúdo mais cedo e persiste em `opportunity_enrichment_suggestions`, com os mesmos nomes de campo de `ProjectSheet` de propósito — `rascunharFicha` ainda não consome essa sugestão (pendência, ver `08-PENDENCIAS.md`), mas o desenho já deixa o caminho aberto para não pagar a mesma leitura de IA duas vezes.
- **`crm_callback_base_url` (F3, corrigido 23/09/2026, ver `06-LICOES.md` caso E)**: endereço PRÓPRIO desta instalação, enviado no pareamento (`enderecoDeRetorno()`, `presales.service.ts:96`) para o PreSales chamar de volta com o resultado da proposta. Vem de `CRM_PUBLIC_BASE_URL` (única URL, dedicada a este uso); só cai em `WEB_ORIGIN` (lista de origens de CORS, `main.ts`) quando `CRM_PUBLIC_BASE_URL` está ausente, e usa apenas a PRIMEIRA origem da lista, nunca a string inteira. Um resultado que não seja URL única e bem formada barra a criação da demanda com `UnprocessableEntityException`, antes de qualquer coisa ser enviada ao PreSales.

## BrasilAPI (espelho da Receita Federal — CNPJ)

- **Código**: `apps/api/src/modules/cnpj-enrichment/brasilapi.client.ts` (`fetchCnpjFromBrasilApi`), consumido por `EnrichmentService.enrichCompany` (`enrichment.service.ts`) e por `CnpjEnrichmentService.lookup`/`tryEnrich` (preview em tempo real nos dois cadastros — Setup e Empresa).
- **Direção**: CMCRM chama (`GET https://brasilapi.com.br/api/cnpj/v1/{cnpj}`), síncrono, sem autenticação, sem custo.
- **Contrato**: JSON público, mesma base de dados da Receita Federal; requer `User-Agent` identificável (o WAF Fastly da BrasilAPI devolve 403 para o UA default do `fetch` do Node).
- **Credencial**: nenhuma.
- **Vazão: sem cache, sem limite, chamada direta (TAREFA X1 do roadmap, 28/10/2026)** — todo
  caminho acima chama `fetchCnpjFromBrasilApi` sem cache e sem limite próprio; a única defesa
  hoje é o timeout de 10s e a validação local do dígito verificador antes de gastar uma
  consulta. `fetchCnpjFromBrasilApi` ganhou registro estruturado por chamada (instalação,
  fornecedor, hash do CNPJ — nunca em claro —, sucesso/erro/429, latência) para medir o volume
  real; a medição em `cmcrm-dev-01`/`cmcrm-demo-01` não achou tráfego real suficiente para
  extrapolar uma taxa (ambos quase vazios — ver `/tmp/obra-f1/X1-volume.md` no agente que fez a
  medição). O limite recomendado para o proxy de enriquecimento que o CMSaaS está construindo
  foi dimensionado pelo TETO ARQUITETURAL (nenhum caminho hoje é automático/em lote —
  `EnrichmentService.listCompaniesDueForRefresh` existe e não é chamado por nada, achado
  registrado aqui, não corrigido nesta tarefa), não por média observada: 1 req/s e burst 5 por
  instalação, 5 req/s e burst 20 globais para o fornecedor.
- **O que quebra se cair**: `enrichCompany` grava o problema em `enrichment_runs.error_message` e segue só com a Econodata (se configurada); o cadastro de empresa nunca é bloqueado por isto (`CnpjEnrichmentService.tryEnrich`, "melhor esforço").
- **Mapeamento integral, 23/09/2026 (ordem do dono)**: até esta data o cliente extraía 16 dos 45+ campos de primeiro nível da resposta, e `enrichment-fields.ts::fieldsFromBrasilApi` só empurrava 9 deles para `company_enrichment_fields` — **`partners` (o quadro societário, `qsa`) chegava extraído e nunca era gravado**, apesar de `CompanyEnrichmentCard.tsx` já saber renderizar "Quadro societário". Corrigido: o cliente agora extrai o CNPJ inteiro (sócios com `data_entrada_sociedade`/`faixa_etaria`/representante legal, capital social, regime tributário por ano, Simples/MEI com datas, telefones, e-mail, código IBGE do município, códigos de natureza jurídica e porte) e `fieldsFromBrasilApi` empurra todos os campos que a Receita publica. Ver `06-LICOES.md` (caso "quadro societário nunca chegava à tela") e `docs/adr/` para o desenho de proveniência de sugestão de oportunidade que este mapeamento passou a alimentar.
- **Sócios viram candidato a stakeholder, não stakeholder confirmado**: sócio pessoa física do `qsa` é gravado em `people`/`company_people` (`link_type: "socio"`) pelo mesmo caminho que já existia para decisores da Econodata (`PeopleService.upsertEnrichedContact`) — ele aparece em `StakeholdersService.listCandidates()` para qualquer oportunidade da empresa, mas só vira `opportunity_stakeholders` quando um vendedor confirma pelo clique real (migration 0079, regra deliberada e não relaxada por este trabalho). Sócio pessoa jurídica não entra em `people` — é outra empresa, tratada pelas regras de grupo econômico (`economic-link.ts`).

## Read.ai

- **Código**: `apps/api/src/modules/integrations/readai/` — `read-ai.service.ts`, `read-ai-webhook.controller.ts` (`@Controller("integrations/webhooks/read-ai")`), `verify-readai-signature.ts` (HMAC).
- **Direção**: Read.ai chama CMCRM (webhook, `POST integrations/webhooks/read-ai/<token>`), assinado com HMAC verificado antes de processar.
- **O que quebra se cair**: `meetings` perde a transcrição/briefing automático de reunião; não bloqueia criação manual de reunião.

## E-mail (SMTP/IMAP)

- **Código**: `apps/api/src/modules/communications/` (envio via `nodemailer` 9.0.5), `production/infra/temporal/src/integrations/imap-sync.ts` (recebimento via `imapflow` 1.6.6, polling — não é push, `IMAP_POLL_INTERVAL_SECONDS` default 300s).
- **Direção**: CMCRM chama (SMTP, outbound) e busca (IMAP, polling — workaround por ausência de push, comentário do inventário de código).
- **Credencial**: armazenada encriptada na tabela `integrations` (chave `INTEGRATIONS_TOKEN_ENCRYPTION_KEY`), por integração — não há uma única credencial global de e-mail.
- **O que quebra se cair**: atraso de até um ciclo de polling para novo e-mail aparecer no CMCRM; envio falho não é retentado automaticamente fora do que o Temporal já cobrir (não verificado em detalhe).
- **Disparo do agente de IA (`comunicacao`), corrigido 23/09/2026 (ver `06-LICOES.md`)**: dispara sempre que a mensagem é a 1ª de uma thread nova (`isNewThread`), independente do domínio do remetente resolver empresa ou não — antes só disparava quando resolvia, então webmail público (`PUBLIC_WEBMAIL_DOMAINS`) nunca era lido pela IA. Bloqueio anticolisão de empresa por domínio de webmail público continua intacto (`resolveOrCreateCompanyByDomain`); sem empresa, a execução roda com `target_type`/`target_id` nulos (mesmo padrão do agente `analise-ia`) e pode propor `create_lead` (lead real sem empresa, humano qualifica depois) em vez de `draft_communication_reply`. Teto de volume dedicado: `COMPANYLESS_AI_TRIGGERS_PER_HOUR_LIMIT` (20/hora por organização, contado em `ai_runs`), mesmo padrão de `DRAFT_COMPANIES_PER_HOUR_LIMIT` já existente neste arquivo.

## Keycloak — integração removida

Não é mais uma integração ativa. Estava documentada como identidade multi-tenant (`docs/adr/0004`), foi substituída por autenticação própria em 01/09/2026. Nenhuma variável `KEYCLOAK_*` nos `.env.example` atuais; nenhum `import` ativo de cliente Keycloak encontrado (`grep -r 'import.*Keycloak' apps/api/src` sem resultado). Ver `03-FLUXOS.md` Fluxo 1 e `05-DECISOES.md`.
