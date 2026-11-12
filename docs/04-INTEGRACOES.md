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
- **Logs do heartbeat (B-F4-008, 11/11/2026)**: vêm do Loki (`CMCRM_LOKI_URL`), que é OPCIONAL — a stack dedicada não o traz. Variável ausente = coleta pulada, `coleta.logsAviso` = "coleta de logs não configurada" (sem tentar endereço padrão); variável definida e falhando = `coleta.logsErro` com host e causa (`ENOTFOUND`/`ECONNREFUSED`/`timeout`). Contrato do heartbeat com o CMSaaS inalterado. Ver `infra/dedicated/INSTALACAO.md` §3.3.
- **Direção**: CMCRM chama (heartbeat periódico, intervalo `CMSAAS_HEARTBEAT_INTERVAL_SECONDS`, default 1800s) **e** CMSaaS chama CMCRM (webhook/porta de máquina em `external/presales/v1` — ver `03-FLUXOS.md` Fluxo 3, embora tecnicamente o chamador imediato seja o produto PreSales, autenticado via CMSaaS).
- **Contrato**: `CMSAAS_BASE_URL` + `CMSAAS_INSTALLATION_API_KEY`; decisão de integração registrada em `docs/adr/0013-integracao-cmsaas.md`.
- **O que quebra se cair**: sem heartbeat, a instalação para de reportar status à plataforma (`platform_installation_status`, `platform_update_state` — ver `02-DOMINIO.md`); governança de custo de IA (`billing`) depende do CMSaaS como camada centralizadora (`docs/adr/0011` §6, citado em `billing.controller.ts:14-18`).
- **IA gerenciada é BASE do produto, não módulo (U-INT-09-cmcrm, QA F2, 08/11/2026, INT-008/INT-017)**: até esta correção, `BillingService.getAiGovernanceStatus` gateava a tela de governança de IA por `modules.includes("ia_kb")`. O CMSaaS (Fase 11) parou de listar `ia_kb` em `modules` para qualquer instalação — a IA gerenciada e a KB global passaram a ser base do produto, não add-on opcional — e o `/ai-proxy` do CMSaaS só recusa chamada por instalação SUSPENSA (`requireActiveInstallationForAi`), nunca por módulo ausente. `ia_kb_enabled` saiu do DTO; a tela (`AdminOrganizationPage`, `AdminAiKnowledgePage`) não mostra mais selo/aviso de add-on.
- **Cobrança de IA à prova de reenvio — `Idempotency-Key` (obra CMSaaS road_76f15c6d3b34be55, fase 1 frente A, 12/11/2026)**: toda chamada de `ai-gateway` ao `/api/ai-proxy/*` manda o cabeçalho `Idempotency-Key` — UMA chave por chamada lógica, IGUAL em todo retry INTERNO (429/5xx/rede) de uma mesma tentativa; a Activity a sufixa com `:<attempt>` do Temporal (`chaveDaTentativa`), então quando o orquestrador refaz a etapa a chave é NOVA e a chamada é cobrada de novo, como hoje (decisão do dono, 12/11/2026: o alvo é o reenvio de registro, não o retry do produto). O workflow (`uuid4()` determinístico) gera a chave antes da Activity e a leva no input (`idempotencyKey`) de `embedDocumentChunksActivity`, `extractCnpjFromImageActivity`, `proposeOpportunityEnrichmentActivity`, `transcribeMeetingRecordingActivity`, `generateMeetingBriefingActivity` e `runAiAgentActivity`; onde uma Activity faz várias chamadas (lotes de embeddings, passos do laço do agente) cada uma deriva a sua por `chaveDoPasso(base, passo)`, a partir da chave já sufixada, estável dentro da tentativa. Chamada síncrona (API) sem retry recebe uma chave sorteada pelo gateway. **HTTP 409 = erro definitivo** (`GatewayConflitoDeIdempotenciaError`, `nonRetryable`): Activity vira `ApplicationFailure` não retentável, o laço do agente vira `ModelCallError` não retentável (execução `falha`, sem `callWithRetry`), síncrono devolve `{ok:false}`. A chave é só um identificador — não carrega nem guarda pergunta/resposta (LGPD). **Inerte até a fase 2**: hoje o proxy do CMSaaS ignora o cabeçalho. Workflow em voo de antes desta versão não traz a chave: o gateway sorteia uma por chamada (funciona, sem cobertura de retry). Rollback = revert do commit.

## Produto PreSales (via porta `external/presales/v1`)

- **Código**: `apps/api/src/modules/presales-inbound/` — controller, `pair-key-verifier.service.ts`, `inbound-idempotency.ts`, `inbound-contract.ts`.
- **Direção**: PreSales chama CMCRM (8 caminhos: `pair/verify`, busca/criação de empresa, criação de oportunidade, eventos/estado/proposta/mensagem de demanda, upload de documento de proposta).
- **Contrato**: `docs/cdc/16-contratos/cmcrm-inbound.v1.yaml` — vive em outro repositório (`fleet-manager`), não neste; autenticação por chave de par (`x-pair-key`), não por sessão de usuário.
- **O que quebra se cair**: o handoff pré-vendas → comercial para — nenhuma demanda nova de pré-vendas vira oportunidade automaticamente; o comentário do controller (linha 269-276) mostra que qualquer caminho fora do contrato já responde 404 mesmo com chave válida, então uma mudança no contrato do lado do PreSales sem correspondência aqui já é visível como 404, não como erro silencioso.
- **Ligação interna nova (ADR 0015, 23/09/2026)**: `PresalesService.rascunharFicha` monta a ficha (`ProjectSheet`) que viaja neste contrato lendo edital via IA sob demanda. `proposeOpportunityEnrichmentActivity` (fim de `documentProcessingWorkflow`) lê o MESMO tipo de conteúdo mais cedo e persiste em `opportunity_enrichment_suggestions`, com os mesmos nomes de campo de `ProjectSheet` de propósito — `rascunharFicha` ainda não consome essa sugestão (pendência, ver `08-PENDENCIAS.md`), mas o desenho já deixa o caminho aberto para não pagar a mesma leitura de IA duas vezes.
- **`crm_callback_base_url` (F3, corrigido 23/09/2026, ver `06-LICOES.md` caso E)**: endereço PRÓPRIO desta instalação, enviado no pareamento (`enderecoDeRetorno()`, `presales.service.ts:96`) para o PreSales chamar de volta com o resultado da proposta. Vem de `CRM_PUBLIC_BASE_URL` (única URL, dedicada a este uso); só cai em `WEB_ORIGIN` (lista de origens de CORS, `main.ts`) quando `CRM_PUBLIC_BASE_URL` está ausente, e usa apenas a PRIMEIRA origem da lista, nunca a string inteira. Um resultado que não seja URL única e bem formada barra a criação da demanda com `UnprocessableEntityException`, antes de qualquer coisa ser enviada ao PreSales.
- **Reverificação do par (U-INT-17, QA F2, 08/11/2026, INT-006)**: `verificarParDoPresales` (`infra/temporal/src/presales/delivery.ts`) roda a CADA heartbeat do CMSaaS (`runCmsaasHeartbeat`, `activities.ts`), não só quando a chave do par chega NOVA — antes disso o retrato (`verified_at`/`queue_enabled`) ficava congelado desde o último repareamento manual, porque a licença raramente verifica de novo neste produto. `GET /presales/status` (e a aba PreSales da instalação) agora também expõe `baseUrlHost` — só o host de `PRESALES_BASE_URL` (`presalesBaseUrlHost()`, `packages/db/src/presales-pair.ts`), nunca a URL completa — para a tela provar qual endereço está configurado sem publicar porta/caminho de implantação.

## data-proxy do CMSaaS (enriquecimento cadastral de CNPJ) — antes BrasilAPI direta

**TAREFA X2 (obra do roadmap, Fase 2, 29/10/2026)**: até esta tarefa, o CMCRM chamava a
BrasilAPI (`brasilapi.com.br`) direto, sem credencial. Ordem do dono, 23/09/2026: "o produto
instalado nunca fala com fornecedor externo". A chamada passou a ir só para o CMSaaS
(`POST <CMSAAS_BASE_URL>/api/data-proxy/cnpj`), que por trás escolhe entre `opencnpj`,
`minhareceita` ou `brasilapi` — o CMCRM não sabe nem decide qual.

- **Código**: `apps/api/src/modules/cnpj-enrichment/data-proxy.client.ts` (`fetchCnpjFromDataProxy`, substitui `brasilapi.client.ts`, removido), consumido por `EnrichmentService.enrichCompany` (`enrichment.service.ts`) e por `CnpjEnrichmentService.lookup`/`tryEnrich` (preview em tempo real nos dois cadastros — Setup e Empresa).
- **Direção**: CMCRM chama, síncrono, autenticado com a mesma chave de instalação do CMSaaS (`resolveCmsaasApiKey` — banco cifrado, fallback `.env`, sem cache; mesmo padrão já usado pelo OCR de imagem deste módulo e por `ai-gateway`). Tailscale, FQDN MagicDNS (`CMSAAS_BASE_URL`) — nunca IP de LAN.
- **Contrato**: `POST /api/data-proxy/cnpj`, body `{cnpj, dataset:"cadastro"}`. Três estados: `found` (`fields.<chave>.{value,provider,fetched_at}`), `not_found`, `unavailable` — mais qualquer HTTP que não seja 200 (rede, timeout, 5xx, 429, 401/403), que o cliente trata como o MESMO estado `unavailable` (`CnpjLookupUnavailableError`). Medido ao vivo contra o proxy do dev: hoje o provider real é `opencnpj`, com nomes de campo e alguns shapes (telefones em array de objetos, `qsa` com rótulos em vez de código numérico, `capital_social` em formato BR com vírgula decimal) diferentes da BrasilAPI direta — mapeamento completo em `/tmp/obra-f2/X2-campos.md` (agente que fez a tarefa).
- **Credencial**: `CMSAAS_INSTALLATION_API_KEY` (nome, nunca valor) — mesma do resto da integração CMSaaS, não uma chave nova.
- **TAREFA X2C (revisão de segurança da Fase 2, 29/10/2026) — `POST /cnpj-enrichment/lookup` deixou de ser público para sempre.** Ganhou o MESMO `PostInstallAuthGuard` que `extract` já usava desde a Fase 3 (CMCRM-P3-002): público só enquanto NENHUMA organização existe (wizard de Setup); a partir da primeira organização, exige sessão. Motivo: o preview autenticado dos dois cadastros do CRM (`CreateCompanyDialog`/`ImportCompaniesDialog`) chamava o mesmo endpoint público e gastava a MESMA cota/chave de instalação no CMSaaS que qualquer anônimo na internet — vários IPs abaixo do teto por IP, juntos, esgotavam o orçamento real da instalação. `CnpjLookupRateLimitGuard` (novo) separa dois orçamentos no mesmo `RateLimitBucketStore`: autenticado com 20/min por IP (o teto de sempre, isolado); anônimo com 5/min por IP E 30/min no TOTAL do caminho anônimo (teto global que não existia antes). A mesma revisão também fechou um segundo achado no cliente (`fetchCnpjFromDataProxy`): erro de rede/DNS ao chamar o CMSaaS não embute mais `err.message` cru na exceção que chega ao cliente público — a causa real vai só para o log do servidor. Nenhuma mudança no contrato do data-proxy nem no mapeamento de campos acima.
- **TAREFA X2B (29/10/2026) — os 10 campos passaram a ser mapeados.** O CMSaaS (`obra-f2/x2s`,
  `3be2f9a`) passou a emitir descrição do CNAE, CNAEs secundários, motivo da situação
  cadastral, códigos de natureza jurídica e de porte, complemento de endereço, código IBGE do
  município, Simples Nacional, MEI e histórico de regime tributário — `data-proxy.client.ts::buildResult`
  mapeia todos agora (ver `/tmp/obra-f2/X2-campos.md`/`X2S-campos.md`). **Gap real que
  continua**: quando o fornecedor que respondeu nesta chamada é o OpenCNPJ (hoje o de maior
  prioridade na cadeia), ele não tem equivalente para código de porte, código IBGE do
  município nem histórico de regime tributário — ficam `null`/`[]` só nesse caso, não porque o
  CMCRM deixou de mapear; voltam a aparecer quando o cache do data-proxy cair para
  `minhareceita`/`brasilapi`.
- **Achado da prova real da X2B**: a mesma mudança da X2S normalizou `qsa` (quadro de sócios) de
  passthrough bruto (chaves em português, diferentes por fornecedor) para um objeto já
  achatado nas chaves em inglês de `CnpjPartner`. O mapeamento de sócios da TAREFA X2 ainda
  lia as chaves antigas — corrigido na mesma entrega (`mapPartners`/`QsaEntryFromProxy` em
  `data-proxy.client.ts`), confirmado contra o proxy real (8 sócios da Petrobras com nome,
  documento mascarado, qualificação e data de entrada corretos).
- **`source` continua `"brasilapi"` (categoria, não fornecedor)**: é o valor que `EnrichmentService.BRASILAPI_PRECEDENCE` usa para decidir, campo a campo, quem ganha entre a fonte cadastral gratuita e a Econodata paga — trocar esse valor pelo fornecedor real quebraria essa regra. O fornecedor real (`opencnpj`/`minhareceita`/`brasilapi`, o que o proxy informar) e a data real da observação (`fetched_at`) viajam em `CnpjEnrichmentResult.provider`/`.observedAt` (novos) e chegam a `company_enrichment_fields.source_detail`/`.observed_at` por campo — sem migration nova, as duas colunas já existiam (migration 0050) fixas em `"Receita Federal"`/`null`.
- **Vazão/rate limit**: desenho e limite (token bucket, cache compartilhado, circuit breaker por fornecedor) são do PRÓPRIO data-proxy, do lado do CMSaaS (S3A-analise.md da Fase 2) — o CMCRM não implementa retry nem rate limit novo para esta chamada; `Retry-After` é só capturado para log/diagnóstico (`CnpjLookupUnavailableError.retryAfter`), nunca usado para retry automático.
- **O que quebra se cair**: `enrichCompany` grava o problema em `enrichment_runs.error_message` e segue só com a Econodata (se configurada); o cadastro de empresa nunca é bloqueado por isto (`CnpjEnrichmentService.tryEnrich`, "melhor esforço"). O preview síncrono (`lookup`) devolve 503 com mensagem "indisponível agora" — nunca 404 nem vazio — quando o CMSaaS/provedor não responde.
- **Mapeamento integral, 23/09/2026 (ordem do dono, histórico)**: até 23/09/2026 o cliente extraía 16 dos 45+ campos de primeiro nível da BrasilAPI direta, e só 9 chegavam a `company_enrichment_fields` — **`partners` (quadro societário) chegava extraído e nunca era gravado**. Corrigido naquela fase; a TAREFA X2 preserva o mesmo mapeamento completo, adaptado ao shape do data-proxy (ver acima).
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
