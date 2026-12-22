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

## Guarda de rota da Administração (CRM-F)

`apps/web/src/pages/admin/acesso.ts` é a fonte única de "quem vê cada seção": `EXIGENCIA_POR_SECAO` espelha o guard da API de cada página (`org_admin` ou `ai.governance`). `GuardaAdmin` é o pai pathless (`id: admin-guarda`) de todas as rotas `/app/admin/*`: decide com `GET /session` (`useUsuarioDaSessao`) antes de montar a página, para que quem não pode não dispare chamadas que levam 403. `AppBar`, `NavDrawer` e o ⌘K escondem "Administração" quando `primeiraRotaDeAdministracao` é nula, e "Sem dono" quando `podeAtribuirSemDono` é falso (a fila é por slug de perfil no servidor; `/session` passa a devolver `user.profileSlug`). A API continua sendo a autoridade. O 503 `LICENSE_CHECK_UNAVAILABLE` (fail-closed) liga um estado próprio em `shared/licenca.ts`, limpo pela primeira resposta bem-sucedida. O `AllExceptionsFilter` devolve o `code` no corpo só para `LICENSE_*` e `PASSWORD_CHANGE_REQUIRED` (`{statusCode, message, code}`); é por ele que o front distingue 503 de verificação, somente leitura e bloqueio total, e leva quem precisa trocar a senha para `/senha` (`client.ts`). O `PageViewport` mantém a mesma árvore com ou sem `fills` (só o `className` muda): trocar a forma remontava o `<Outlet/>` e a `GuardaAdmin`, e a guarda busca `/session` a cada montagem.

## Permissão da sessão nas telas (CRM-AUD2)
`apps/web/src/shared/permissao.ts` guarda o usuário da sessão (a casca, `AppShellLayout`, alimenta com `definirUsuarioDaSessao`). Toda ação de escrita decide por `usePodeEscrever()` (`business.write`, a capacidade do `BusinessWriteGuard`; `org_admin` sempre passa) e toda leitura que exige capacidade por `useCapacidadeDaSessao("reports.view")` (`null` enquanto a sessão não chegou). Sem a permissão o botão não é renderizado: o servidor continua recusando (não foi afrouxado), a tela só não oferece. Tela nova com escrita usa o mesmo hook; o teste troca a sessão com `definirUsuarioDaSessao`. Os diálogos de criação (`CreateCompanyDialog`, `CreateOpportunityDialog`, `ImportCompaniesDialog`, `CreatePersonDialog`, `CreateLeadDialog`, `CreateProductDialog`, `CreateEconomicGroupDialog`, `CreateTaskDialog`, `CreateMeetingDialog`, `CreateProposalDialog`, `CreateSalesTargetDialog`) se embrulham em `ComEscrita` (CRM-FINAL1): nenhuma lista que os monta desenha o gatilho para quem só lê; o menu "Criar" da `AppBar` decide pelo usuário recebido. Painel "Em risco" de Oportunidades: numerador e denominador saem da mesma lista filtrada.

## Camadas da API

Cada módulo em `apps/api/src/modules/<modulo>` segue a mesma ordem: controller (rota e guard), service (regra de negócio) e DTOs de validação. Não há camada de repositório: o service chama o Kysely dentro de `withTenant`, que grava a organização corrente na sessão do Postgres antes de cada consulta. O módulo `presales-inbound` é a exceção na entrada: autentica por chave de par, sem sessão de usuário.

## Banco de dados

- PostgreSQL com migrações numeradas em `production/packages/db/migrations` (a mais recente na data deste documento é a `0137`).
- **Isolamento por organização**: as tabelas de negócio têm RLS forçada por `organization_id` (ADR 0002). A aplicação conecta como `cmcrm_app`, sem bypass de RLS.
- **Roles estreitas**: `cmcrm_bootstrap` só cria a primeira organização. `cmcrm_retention` não apaga nem altera o `audit_log` direto: só executa `audit_log_subject_mask`, que oculta dado do titular (0165). Nenhuma role apaga a trilha. A trilha de auditoria é imutável para `cmcrm_app` (só `select` e `insert`). Os gatilhos das 55 tabelas de tenant da 0154 usam a função `SECURITY DEFINER` `audit_log_capture_ext()` (dono do `audit_log`, `search_path` fixo, sem SQL dinâmico), para que roles sem INSERT na trilha (`cmcrm_retention`, `cmcrm_iam_admin`) escrevam nas tabelas sem quebrar.
- Migrações e roles são aplicadas por `bootstrap-roles.ts` e `migrate.ts`, nesta ordem: roles, migrações, roles de novo. Ver [instalação](instalacao-e-configuracao.md).

## Filas e agendadores

A fila é o Temporal. O worker executa os workflows e as activities (36 de cada, na última contagem de 09/09/2026, em `production/infra/temporal/src`). Temas: IA (análise, ações, autonomia, embeddings, transcrição), documentos, saúde, sincronização IMAP e de calendário, mensagens de oportunidade, PreSales, retenção LGPD, varredura de SLA e heartbeat do CMSaaS.

Os agendadores não nascem sozinhos. Cada um é criado por um script `ensure-*-schedule` do pacote `infra/temporal`, rodado uma vez por instalação (passo 7 do [roteiro de instalação](../../production/infra/dedicated/INSTALACAO.md)). Sem eles o produto sobe, a tela abre e nada acusa o que falta: não há heartbeat para o CMSaaS nem expurgo de retenção.

## Integrações

| Integração | Direção | Observação |
|---|---|---|
| CMSaaS | CMCRM chama e é chamado | Heartbeat periódico, licença, governança de custo de IA, proxy de IA e proxy de dados de CNPJ. O produto instalado não fala direto com fornecedor externo |
| PreSales | PreSales chama o CMCRM | Porta `/api/external/presales/v1`, autenticada tar: production/infra/temporal/README-build.md: Cannot stat: No such file or directory
por chave de par (`x-pair-key`). Catálogo de 29 eventos |
| CMIaM | Ambos | Login único (OIDC) e porta de máquina `/api/external/cmiam`. Modo `local` por padrão; nada muda até alguém ligar o modo gerido |
| Google Workspace | Ambos | OAuth2, Calendar e Gmail, webhook Pub/Sub |
| Microsoft 365 | Ambos | OAuth2 (MSAL), Graph e subscriptions |
| Read.ai | Webhook de entrada | Transcrição de reuniões |
| SMTP/IMAP | CMCRM chama | E-mail próprio por organização |
| Meta/WhatsApp | CMCRM chama | Variáveis `META_*`. Estado em produção: a confirmar |

Horário de evento na aba Propostas (aprovação de cada etapa) e no Valor: sempre `formatEventTimestamp` (`shared/datetime.ts`, America/Sao_Paulo), nunca `toLocaleString` solto (HML87). Avisos do PreSales no sino (`notifications`, `kind = presales_demand`, `source_table = presales_demands`). Quem recebe: quem enviou a demanda, quando o CRM sabe; sem remetente (demanda espelho criada por `POST /external/presales/v1/opportunities`), o dono atual da oportunidade (ativo), lido na hora do evento; só sem dono, os administradores ativos da organização (`avisarNoCrm` e `avisarAdmins`, `presales-inbound.service.ts`). A própria criação da oportunidade grava, na mesma transação, um aviso a cada administrador ativo ("Nova oportunidade vinda do PreSales: <nome> — atribua um responsável", rota da oportunidade ou `/opportunities/sem-dono`); a repetição da chamada é respondida pela reserva de idempotência antes de chegar a esse trecho, então não duplica. O resumo por e-mail não lê `notifications`. Testes: `crm-f3n-aviso-oportunidade-presales.spec.ts`. CRM-VIDEO2: toda rota de aviso grava `/app/...` (rotas do web), `rotaDoAviso` (`web/src/shell/rotaDoAviso.ts`) corrige na leitura os avisos antigos, e `notification-routes.spec.ts` varre `src/modules`. O Pré-vendas da oportunidade (`opportunities.presales_user_id`, que dá visibilidade ao engenheiro) é gravado pela criação e também por `assigned`/`reassigned` e pelo retrato do projeto, quando `crm_user_id` do ator/`owner` é o `users.id` ou o `external_id` ativo de `iam_account_link` (`presales-engineer-link.ts`; teste `crm-video2-prevendas-vinculo.spec.ts`). O passo "Entregue pelo Pre-Sales" do funil acende com `proposal_ready` ou `proposal_sent`. **Aceite do cliente (CMPCP item 3, 14/12/2026):** o aviso de `proposal_accepted` grava a rota `/app/opportunities/<id>?ganhar=1` (`rotaDoAvisoDoMarco`, presales-inbound.service.ts); o web (`oportunidadeParaGanhar` em shell/rotaDoAviso.ts) mostra "Marcar como ganha" no sino para quem tem `business.write`, e `OpportunityDetailPage` abre o diálogo de ganho uma vez (`validateSearch` do roteador lê `ganhar`). Não há ganho automático: quem confirma é o vendedor, pelo `moveStage` de sempre.

Econodata: o cliente, o serviço e a configuração ficam no código, mas só aparecem quando a organização configurou a chave (`quota.econodataConfigured`). Sem ela, `enrichCompany` considera só a fonte pública (data-proxy do CMSaaS: OpenCNPJ, minhaReceita, BrasilAPI): a rodada termina `concluido`, sem problema registrado; `parcial` é só para falha real de fonte configurada. O catálogo de integrações (`IntegrationCatalogService.getCatalog`) omite a entrada `econodata` enquanto `configured` for falso. Testes: `crm-f3n-econodata-escondida.spec.ts`.

Regra da casa para integração entre sistemas: por Tailscale, com nome MagicDNS completo, nunca por IP de LAN.

## IAcache: IA direta no provedor (D17)

Quando o ai-proxy do CMSaaS não responde (status 0 ou 5xx, nunca 4xx), `chamar` em `packages/ai-gateway/src/gateway.ts` tenta o provedor direto, com a chave própria da instalação. O cabeçalho do arquivo registra que a D17 (05/12/2026) substitui a D16 só nesse fallback.

| Peça | Onde |
|---|---|
| Criptografia do envelope, par X25519, `X-Usage-Signature` | `packages/integrations-security/src/iacache.ts` |
| Adaptadores OpenAI/compatível e Anthropic (só `fetch`) | `packages/ai-gateway/src/offline.ts` |
| Contadores de limite de login e refresh (compartilhados entre réplicas) | `packages/db/migrations/0145_rate_limit_counters.ts`, `apps/api/src/modules/auth/rate-limit-counters.service.ts` |
| Dono dos registros antigos (correção única, relatório e desfazer) | `packages/db/migrations/0146_owner_backfill_sem_dono.ts` (tabela `owner_backfill_log`) |
| Estado: par, envelope, saldo, outbox, lote | `packages/db/src/iacache.ts` (tabelas `platform_iacache`, `ai_offline_outbox`, migration 0144) |
| Recepção no heartbeat, `opcoesDoGateway`, envio do lote | `infra/temporal/src/activities.ts` (`runCmsaasHeartbeat`, `runIacacheUsageBatch`) e `workflows.ts` (`iacacheUsageBatchWorkflow`) |

Regras de segurança do fallback (revisão da SEGINFO, 05/12/2026):
- O envelope offline só abre com keyset de licença aplicado; antes disso (ou com keyset inválido) não há modo offline.
- Provedor customizado: o host é resolvido uma vez, IP interno é recusado e a conexão vai só ao IP verificado (`criarFetchFixado`); redirect nunca é seguido.
- O teto é reservado de forma atômica antes da chamada (`reservarTetoOffline`) e a reserva vira o custo real em `registrarUsoOffline`.
- Só o 403 do heartbeat com licença `suspended` assinada pelo CMSaaS apaga a configuração offline.
- A devolução de reserva (`liberarTetoOffline(db, usd, version)`) só age se `version` for a `config_version` vigente: um envelope novo reinicia o acumulado, e a reserva de uma config antiga não pode abater o teto da config nova. O fallback monta a função com a versão da config que originou a reserva.
- **Risco aceito pela SEGINFO (05/12/2026):** suspensão legítima recebida com keyset inválido NÃO revoga a configuração offline, porque a assinatura da licença `suspended` não verifica sem keyset válido. Nesse caso o modo offline continua até o fim do envelope e corta pelas 72 h (`expires_at`). Não é defeito a corrigir: é decisão registrada.

Regras: a assinatura Ed25519 do `kid` é verificada antes de decifrar; `version` é monotônica; o relógio local não pode estar mais de 5 minutos antes do maior `issued_at` visto; `expires_at` é conferido em `opcoesDoGateway` e de novo na chamada. O saldo é `orçamento faturado − faturado na emissão − estimado offline ainda não declarado`. Cada chamada grava o outbox antes de entregar a resposta; se a gravação falha, a resposta é descartada. `ai_runs.origin = 'offline'` e `pricing_source = 'offline'` marcam essas execuções.

**Formato fixado (05/12/2026)**: `epk` e a pública da instalação em SPKI DER base64 (a chave crua é recusada); `nonce` em 12 bytes base64; `ciphertext` = base64 de texto cifrado + tag GCM de 16 bytes no fim; `recipient_fpr` = SHA-256 da SPKI da instalação em hex minúsculo (maiúsculo e base64 são recusados); `task_models` = lista de `{task_type, model, provider?}`, e `provider` diferente de `openai`/`anthropic` é compatível com OpenAI. O teste `packages/integrations-security/test/iacache.spec.ts` prova o formato e as recusas.

Cobertura: as chamadas síncronas da API (`leads.service`, `presales.service` e o extrator de CNPJ) montam o `offline` por `opcoesOfflineDaApi` (`apps/api/src/common/iacache-fallback.ts`), com as mesmas regras do worker, e gravam `ai_runs.origin = 'offline'` quando o fallback responde. A tela Administração → Subscrição e Licença mostra a impressão SHA-256 da pública X25519 e os itens `dead` do outbox com o motivo (`GET /platform-operations/iacache`, só leitura, sem `actor_ref`).

## Keyset da chave de licença (D18)

| Peça | Onde |
|---|---|
| Raízes literais, avaliação do keyset, escolha da chave por `kid`, canonicalização profunda | `infra/temporal/src/platform/cmsaas-client.ts` (`avaliarKeyset`, `chaveDoKeyset`, `escolherChavePublica`) |
| Persistência (sem recuo de versão) | `packages/db/src/license-keyset.ts`, colunas `license_keyset*` de `platform_installation_status` (migration 0143) |
| Carga a cada heartbeat, aplicação antes de verificar a resposta | `infra/temporal/src/activities.ts` (`carregarEstadoDoKeyset`, `aplicarKeysetRecebido`) |
| Troca dos literais no build | `infra/dedicated/Dockerfile.worker` (`CMSAAS_KEYSET_ROOT_PUBLIC_KEY`, `CMSAAS_KEYSET_RESERVE_PUBLIC_KEY`) |

Regras: o keyset só vale se a raiz ou a reserva do build o assinou sobre `canonicalJsonDeep`; versão menor é recusada, igual exige o mesmo hash; `issued_at` até 5 minutos no futuro; chave `revoked` nunca verifica, `accepted` vale até `accept_until`, `active` a partir de `not_before` (tolerância de 5 minutos); keyset que lista uma raiz como chave de licença é recusado. Antes do primeiro keyset vale só a chave atual do build; depois, só o que o keyset lista, e payload sem `kid` é recusado. Keyset guardado que não verifica mais vira estado inválido e bloqueia licença e envelopes até chegar um keyset válido. `chavePublicaDoKid` (usada pelo envelope offline) resolve pelo keyset e nunca devolve uma raiz. Testes: `infra/temporal/test/license-keyset.spec.ts` e `packages/db/test/license-keyset.spec.ts`.

## Autenticação

Autenticação própria do produto (JWT assinado com `AUTH_JWT_SECRET`, sessões no banco, política de senha configurável por organização). O Keycloak foi aposentado em 09/09/2026. Com o CMIaM ligado, o login único prova a identidade e o CMCRM continua emitindo a própria sessão; em falha do CMIaM existe contingência pelo formulário local.

## Observabilidade

Logs em JSON (Pino), traços OpenTelemetry, erros no GlitchTip (compatível com Sentry), e a pilha opcional de Grafana, Tempo,

## Tarefas, propostas e sócios candidatos (CRM-L5, 09/12/2026)

`tasks.client_request_id` (migration 0156) com índice único parcial por organização, autor e chave dá idempotência ao `POST /tasks`. `descartarVersao` (`presales-inbound/proposal-discard.ts`) também zera `promoted_proposal_id` dos itens de rascunho promovidos pela versão descartada. CRM-L10: `ProposalsService.discard` chama `descartarVersao` (`demandId` nulo; `valeComoValor` sempre falso, pois só a proposta do Pre-Sales decide o valor) e `CompaniesService.update`, ao TROCAR o CNPJ, chama `tryEnrich` depois da transação e grava as colunas por `companyColumnsFromEnrichment` (sem tocar campos `is_manual`; razão social e fantasia por `coalesce`; `enriched_at is null` torna a escrita idempotente). `limparEnriquecimentoDoCnpj` chama `removerSociosCandidatosNaoUsados` (`companies/socios-candidatos.ts`), que apaga vínculo e pessoa de origem BrasilAPI só quando nada a usa; os DELETE passam pelos gatilhos de auditoria (0154).

### Conta desativada na autenticação (CRM-L6, A-NEW-04)
`POST /auth/login`, `POST /auth/refresh`, `JwtAuthGuard` e `SessaoPendenteGuard` respondem 401 `{ statusCode, code: "ACCOUNT_DISABLED", message }` quando a conta está `inativo`/`removido` ou quando a sessão foi revogada com o motivo `desativacao` (`contaDesativada()` em `modules/auth/conta-desativada.ts`; `AuthService.revogadaPorDesativacao` só roda no caminho de recusa). A web (`api/client.ts`, `auth/sessao.ts`) guarda o aviso e `LoginPage` o mostra uma vez.

## Enriquecimento automático por CNPJ: caminho único (CRM-L11b, 10/12/2026)

Criação de empresa (tela e integração F3) e troca de CNPJ chamam `EnrichmentService.enrichAutomatically`, que é `enrichCompany` com `automatico: true`, o mesmo serviço do "Enriquecer agora". A chamada acontece fora da transação do insert/PATCH, nunca lança e registra `enrichment_runs` (`trigger_type` `criacao` ou `troca_cnpj`) e `company_enrichment_fields`, que o painel da ficha lê. Diferenças do manual: não consulta a Econodata (D07), não toca cota e não sobrescreve na coluna a razão social digitada; grava também `companies.partners` e `trade_name` (coalesce), que o vínculo econômico e a ficha leem. A consulta ao data-proxy é única: `CnpjEnrichmentService.consultarFonte`; `tryEnrich` só devolve o cartão (nome da empresa na criação, bootstrap de organização) e não grava nada. `enriched_at` é o instante da gravação após uma consulta real; a velocidade vem do cache do próprio proxy.

**Criação em lote e automação (CRM-L11c, medido em 10/12/2026).** `CompaniesService.importCsv` faz um único `INSERT` e não chama `tryEnrich`, `enrichAutomatically` nem enfileira `registro_criado`: importar N empresas gera 0 consultas à fonte (teste `crm-l11c-automacao-e-lote.spec.ts`). A criação pela tela gera 1 consulta (cartão pré-insert reaproveitado pelo run); a integração do Pré-Vendas, 1 por chamada. A automação `registro_criado` da empresa avalia `readAutomationNativeFields` (11 colunas) mais campos personalizados; colunas de enriquecimento (porte, CNAE, situação, sócios) nunca fizeram parte do snapshot.

## Reativação de pessoa vinda do CMIaM (14/12/2026)

No modo `managed`, quem reativa é o CMIaM. Dois canais independentes, sem ordem garantida entre eles:

- **R03** (`PATCH /api/external/cmiam/users/:external_id`, `changes.status = "active"`; é o `reactivate=true` da operação do CMIaM): `r03` em `cmiam-machine-routes.service.ts` põe `users.status = ativo`, apaga `deactivated_*`, limpa a origem do desligamento (`iam_event_outbox`) e grava `cmiam.user.update` no `audit_log` (campo e fato, nunca valor). Exige `admin_action` e administrador do produto como `actor_human`. Exceção (14/12/2026): com `reactivation_origin = "installation_admin"` no corpo (campo opcional, valor exato, só junto de `status = "active"`) o `actor_human` não precisa ser administrador do produto; o ator e a origem vão para o `audit_log`. Outro valor: `VALIDATION_FAILED`; com `directory_sync`: `TRIGGER_NOT_ALLOWED`. Não revive sessão: a pessoa entra de novo.
- **`refusal_cleared`** (feed P05, `CmiamSecurityFeedService`): carimba `cleared_at` das recusas abertas em `iam_refusal_ledger`, que o gate de contingência consulta. O R03 não limpa a recusa e o evento não reativa a conta; os dois precisam chegar.

`POST /api/users/:id/reactivate` fica fechado para conta vinculada (409 `MANAGED_BY_CMIAM`). Teste do caminho: `cmiam-machine-users.spec.ts`.

## Trilha de auditoria encadeada e linha do tempo do negócio (14/12/2026)

`audit_log` ganhou cadeia de hashes por organização (migration 0158, gatilho `BEFORE INSERT` único, cabeça travada por organização, lápides para a retenção, verificação `audit_chain_verify()` em `GET /api/audit-log/chain/verify`). A aba Histórico da oportunidade ganhou a linha do tempo do negócio (`GET /api/opportunities/:id/timeline`), aberta a quem vê a oportunidade; a trilha técnica segue do Administrador. Detalhe, limites e reversão em `docs/tecnico/auditoria.md`.

## Versão do Vite e servidor da interface (CVE-2026-140097, 22/12/2026)

- Todas as cópias do Vite ficam em `~8.3.8` por `override` em `production/pnpm-workspace.yaml`. Sem ele, a cópia puxada pelo `vitest` iria para a 8.4.
- A imagem web sobe com `vite preview`. O aviso oficial ([GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7)) restringe a falha ao servidor de desenvolvimento exposto na rede. O `preview()` do Vite não cria o resolvedor de módulos: serve arquivos de `dist/` e aplica os cabeçalhos definidos em `apps/web/vite.config.ts`.

Imagens (22/12/2026): os tres Dockerfiles atualizam `login` e `passwd` de forma explicita (CVE-2026-150246); o web instala so `--filter web...`, sem o Temporal.

## Par CMCRM ↔ CMPEX: outbox por gatilho e livro de aditivos (17/12/2026, branch `cmpex-f7`)

- **Por que gatilho de banco.** `opportunities` tem mais de dez escritores (movimentação, edição, atribuição, criação e evento do PreSales, arquivamento, transferência em massa ao desligar usuário). Uma chamada por escritor esqueceria o próximo. O gatilho `cmpex_capture_opportunity` (e `cmpex_capture_proposal`, adiado para o fim da transação, quando a proveniência da proposta já existe) grava o evento na mesma transação do fato.
- **Revisão contígua.** `cmpex_opportunity_revisions` guarda o último número por oportunidade; o gatilho incrementa por `INSERT … ON CONFLICT DO UPDATE`, que trava a linha. Transação desfeita devolve o número. O contador não mora em `opportunities`, para não gerar linha de `audit_log` a cada evento.
- **Bytes congelados.** `cmpex_outbox.payload_bytes` é montado no gatilho e protegido por `BEFORE UPDATE`: só o estado de entrega muda. Funções `SECURITY DEFINER` com `search_path` fixo e sem SQL dinâmico, para valer também para os papéis de retenção e do CMIaM.
- **Quem lê o que mudou.** `opportunities.kind` e `origin_opportunity_id` (0163) fazem `list`, `listClosed` e o funil ignorarem o aditivo. `analytics.forecast` soma o livro (`listAddendumDeltas`) só em `receita_ganha`. Organização sem aditivo: resultado idêntico ao anterior.
- **Não tocado.** `audit_log` e a cadeia de hash (0158), `opportunity_stage_history`, a porta `external/presales/v1`, `avisarMudancaDaOportunidade`.
- **Exportação do tenant.** `opportunity_cmpex_projects` e `opportunity_addendum_ledger` entram em `EXPORTED_TABLES` e no importador; `cmpex_outbox` e `cmpex_opportunity_revisions` ficam em `EXCLUDED_TABLES_REASON` (estado de entrega da instalação de origem).
- **Segurança.** RLS `FORCE` nas quatro tabelas; sem `DELETE` para o papel da aplicação; livro append-only por gatilho; chave de saída cifrada em `integration_settings`; a porta responde 403 uniforme para organização inexistente, não pareada ou de outro par.
