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
| SMTP | CMCRM chama | Um servidor de envio por organização (avisos, resumo, automação, convite e recuperação). Sem leitura de caixa |
| Meta/WhatsApp | CMCRM chama | Variáveis `META_*`. Estado em produção: a confirmar |

Horário de evento na aba Propostas (aprovação de cada etapa) e no Valor: sempre `formatEventTimestamp` (`shared/datetime.ts`, America/Sao_Paulo), nunca `toLocaleString` solto (HML87). Avisos do PreSales no sino (`notifications`, `kind = presales_demand`, `source_table = presales_demands`). Quem recebe: quem enviou a demanda, quando o CRM sabe; sem remetente (demanda espelho criada por `POST /external/presales/v1/opportunities`), o dono atual da oportunidade (ativo), lido na hora do evento; só sem dono, os administradores ativos da organização (`avisarNoCrm` e `avisarAdmins`, `presales-inbound.service.ts`). A própria criação da oportunidade grava, na mesma transação, um aviso a cada administrador ativo ("Nova oportunidade vinda do PreSales: <nome> — atribua um responsável", rota da oportunidade ou `/opportunities/sem-dono`); a repetição da chamada é respondida pela reserva de idempotência antes de chegar a esse trecho, então não duplica. O resumo por e-mail não lê `notifications`. Testes: `crm-f3n-aviso-oportunidade-presales.spec.ts`. CRM-VIDEO2: toda rota de aviso grava `/app/...` (rotas do web), `rotaDoAviso` (`web/src/shell/rotaDoAviso.ts`) corrige na leitura os avisos antigos, e `notification-routes.spec.ts` varre `src/modules`. O Pré-vendas da oportunidade (`opportunities.presales_user_id`, que dá visibilidade ao engenheiro) é gravado pela criação e também por `assigned`/`reassigned` e pelo retrato do projeto, quando `crm_user_id` do ator/`owner` é o `users.id` ou o `external_id` ativo de `iam_account_link` (`presales-engineer-link.ts`; teste `crm-video2-prevendas-vinculo.spec.ts`). O passo "Entregue pelo Pre-Sales" do funil acende com `proposal_ready` ou `proposal_sent`. **Aceite do cliente (CMPCP item 3, 14/12/2026):** o aviso de `proposal_accepted` grava a rota `/app/opportunities/<id>?ganhar=1` (`rotaDoAvisoDoMarco`, presales-inbound.service.ts); o web (`oportunidadeParaGanhar` em shell/rotaDoAviso.ts) mostra "Marcar como ganha" no sino para quem tem `business.write`, e `OpportunityDetailPage` abre o diálogo de ganho uma vez (`validateSearch` do roteador lê `ganhar`). Não há ganho automático: quem confirma é o vendedor, pelo `moveStage` de sempre.

Econodata: o cliente, o serviço e a configuração ficam no código, mas só aparecem quando a organização configurou a chave (`quota.econodataConfigured`). Sem ela, `enrichCompany` considera só a fonte pública (data-proxy do CMSaaS: OpenCNPJ, minhaReceita, BrasilAPI): a rodada termina `concluido`, sem problema registrado; `parcial` é só para falha real de fonte configurada. O catálogo de integrações (`IntegrationCatalogService.getCatalog`) omite a entrada `econodata` enquanto `configured` for falso. Testes: `crm-f3n-econodata-escondida.spec.ts`.

Regra da casa para integração entre sistemas: por Tailscale, com nome MagicDNS completo, nunca por IP de LAN.

## IA só pela plataforma (IAcache/D17 desligado em 22/12/2026)

Todo pedido de IA sai de `packages/ai-gateway` para `{CMSAAS_BASE_URL}/api/ai-proxy/*`. Não há outro
destino no código: `offline.ts`, a recepção do `offline-config` e a chave do provedor foram removidos
(parecer jurídico, questão 20). Falha, lentidão, recusa ou resposta incompleta viram "IA indisponível":
nada é reenviado a terceiro nem guardado em fila.

**Reenvio e cobrança.** O gateway não repete chamada sozinho. O laço do agente repete o mesmo passo
com a mesma `Idempotency-Key`; o 409 do proxy encerra. Quando o Temporal refaz a etapa, a chave é
nova (sufixo `:<attempt>`) e a chamada é cobrada de novo (decisão do dono de 12/11/2026, mantida).
Na chamada síncrona, um novo clique é um novo pedido. A proteção contra cobrança repetida com a mesma
chave só existe se o CMSaaS honrar o cabeçalho: o produto, sozinho, não sabe se uma tentativa sem
resposta chegou a ser executada.

Sobrou só a prestação de contas do uso offline antigo: `ai_offline_outbox` segue para
`POST /api/ai-proxy/usage-batch` até esvaziar (`runIacacheUsageBatch`, `packages/db/src/iacache.ts`).
A migration 0167 marca a configuração como `revoked` e **não apaga** o que já estava guardado em
`platform_iacache`: a chave do provedor (`config_encrypted`) e o par X25519 (`private_key_encrypted`,
`public_key_spki`), cifrados. Nenhum código lê essas colunas; apagar é decisão do dono. A tabela fica
fora da exportação do tenant.

## Correio integrado desligado (22/12/2026)

`CORREIO_INTEGRADO_EM_REVISAO` (`packages/integrations-security`) bloqueia o poll IMAP, o watch e a
ingestão do Gmail e do Graph; o consentimento deixou de pedir leitura de correio. Conversas guardadas,
envio por SMTP, calendário e transcrição não mudam. Nenhuma credencial foi revogada. Desenho para
refazer: [correio-integrado-desenho.md](correio-integrado-desenho.md).

## Decisores da Econodata (N014)

`organizations.enrichment_decision_makers_enabled` (migration 0167, padrão `false`). Desligado, o bucket
`contatosAvancados` não é pedido. Ligar exige `OrgAdminGuard` e `supplierNoticeAccepted` em
`PATCH /api/enrichment/settings`. Redes sociais, LinkedIn e foto não são importados em nenhum caso.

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
- A imagem web é um nginx sem root e não leva o Vite (ver `operacao.md`). O aviso oficial ([GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7)) restringe a falha ao servidor de desenvolvimento exposto na rede.

Imagens (22/12/2026): os tres Dockerfiles atualizam `login` e `passwd` de forma explicita (CVE-2026-150246); o web instala so `--filter web...`, sem o Temporal.

## Par CMCRM ↔ CMPEX: outbox por gatilho e livro de aditivos (17/12/2026, branch `cmpex-f7`)

- **Por que gatilho de banco.** `opportunities` tem mais de dez escritores (movimentação, edição, atribuição, criação e evento do PreSales, arquivamento, transferência em massa ao desligar usuário). Uma chamada por escritor esqueceria o próximo. O gatilho `cmpex_capture_opportunity` (e `cmpex_capture_proposal`, adiado para o fim da transação, quando a proveniência da proposta já existe) grava o evento na mesma transação do fato.
- **Revisão contígua.** `cmpex_opportunity_revisions` guarda o último número por oportunidade; o gatilho incrementa por `INSERT … ON CONFLICT DO UPDATE`, que trava a linha. Transação desfeita devolve o número. O contador não mora em `opportunities`, para não gerar linha de `audit_log` a cada evento.
- **Bytes congelados.** `cmpex_outbox.payload_bytes` é montado no gatilho e protegido por `BEFORE UPDATE`: só o estado de entrega muda. Funções `SECURITY DEFINER` com `search_path` fixo e sem SQL dinâmico, para valer também para os papéis de retenção e do CMIaM.
- **Quem lê o que mudou.** `opportunities.kind` e `origin_opportunity_id` (0163) fazem `list`, `listClosed` e o funil ignorarem o aditivo. `analytics.forecast` soma o livro (`listAddendumDeltas`) só em `receita_ganha`. Organização sem aditivo: resultado idêntico ao anterior.
- **Não tocado.** `audit_log` e a cadeia de hash (0158), `opportunity_stage_history`, a porta `external/presales/v1`, `avisarMudancaDaOportunidade`.
- **Exportação do tenant.** `opportunity_cmpex_projects` e `opportunity_addendum_ledger` entram em `EXPORTED_TABLES` e no importador; `cmpex_outbox` e `cmpex_opportunity_revisions` ficam em `EXCLUDED_TABLES_REASON` (estado de entrega da instalação de origem).
- **Segurança.** RLS `FORCE` nas quatro tabelas; sem `DELETE` para o papel da aplicação; livro append-only por gatilho; chave de saída cifrada em `integration_settings`; a porta responde 403 uniforme para organização inexistente, não pareada ou de outro par.

## Formulários da interface

Formulário novo usa `production/apps/web/src/shared/Formulario.tsx`: `FormDialog` (448, 600 ou 768 px), `Secao`, `Grade` de 12 colunas, `Campo`, `Input`, `Selecao` e `Acoes`. O tamanho dos controles vem da classe `.formulario` em `styles.css`. A referência visual é o CMPCP, com uma diferença: rótulo não vai em caixa alta.

Nenhuma tela usa caixa alta: os utilitários `type-*` não transformam o texto, sigla se escreve em maiúsculas no próprio texto, e `shared/classes-de-defeito.test.ts` reprova `uppercase` no web. Abaixo de 768 px a tabela de oportunidades vira um cartão por linha (classes `max-md:` em `OpportunitiesPage.tsx`) e o cadastro de verticais quebra o nome para uma linha própria.

## Saída com o rodapé montado (24/12/2026)

`JobsFooter` só consulta `GET /jobs/active` quando há sessão no navegador. `signOut` apaga a sessão antes de avisar o servidor, e um 401 nessa janela fazia o `api/client` navegar para `/login` por cima da saída pelo CMIaM.

## Saída sem recarregar (25/12/2026)

`AppBar` chama `signOut()` sem esperar, depois `shell/limparMemoriaDaSessao()`, e navega para `/login` pelo roteador (recarregar a página cortaria o segundo aviso ao servidor). Guarda nova em memória de módulo entra em `limparMemoriaDaSessao`. `auth/sessao.ts` numera as sessões (`epocaDaSessao`): renovação ou 401 atrasados de uma sessão encerrada são ignorados; a época do pedido é lida antes de obter o token. Renovação que volta depois da saída não é gravada e é encerrada no servidor (`avisarSaida`: `/auth/cmiam/logout`, depois `/auth/logout`, com os tokens novos).

## Menu "Criar" da barra

`shell/CriarPelaBarra.tsx` abre os mesmos diálogos das telas, em modo controlado (`shared/useAbertura.ts`). "Nota" é uma atividade do tipo `nota` (`POST /activities`). Telas que listam tarefa ou atividade releem pelo aviso de `shared/registroCriado.ts`.

## Meu Dia e fila de aprovações (24/12/2026)

- `ApprovalsService.list` resolve o escopo da fila em lote: `visibleIds` de propostas, leads, oportunidades e empresas aplica o mesmo recorte do `findById` de cada módulo. Mudou o recorte de um, mude o do outro; o teste "visibleIds (lote) = findById" em `executive-row-scope.spec.ts` compara os dois em todos os perfis.
- `GET /today/overview` monta a fila uma vez e a entrega a indicadores, recomendações e pendências.
- A alçada dos itens pendentes lê autor e desconto por `ProposalsService.decisionData`, sem abrir o detalhe da proposta.
- `withTenant` grava as seis variáveis transaction-local num `select` só.
- A casca (`AppShellLayout`) entrega `useShellData` à barra e às páginas por `ShellDataContext`; relê depois de cada gravação (`aoGravar`, em `api/client.ts`). Tela nova não busca esses dados por conta própria.
- GETs iguais em andamento são um pedido só (mesmo token e caminho); com gravação em curso ninguém pega carona. Não é cache.
- No retorno do login único, `pages/today/preCarga.ts` baixa o código do Meu Dia e antecipa o `GET /today/overview`; a tela de retorno não carrega o vídeo.
- Transação única no overview foi medida e descartada (783569b5): uma conexão só perde o paralelismo (600 → 1312 ms).
- Estatísticas do banco: o autovacuum está ligado no padrão. Tabela com menos de 50 linhas alteradas nunca é analisada sozinha, e isso é o esperado.

## Falha do sinal de vida (migration 0179)

`runCmsaasHeartbeat` grava a falha (inclusive de rede ou TLS) antes de propagar a exceção para o Temporal. `platform_installation_status.heartbeat_failures` conta execuções seguidas sem sucesso (as novas tentativas da mesma execução não contam) e `heartbeat_failing_since` guarda a primeira. Na terceira, `notifyOrgAdmins` cria um aviso por administrador. Sucesso zera as duas colunas.


## Manual do produto (24/12/2026)

Fonte e regras em `production/manuais/` (ver o README de lá). O build do web roda `build-manual.mjs`, que grava `apps/web/public/manuais/` (fora do git) e falha com link, âncora ou arquivo quebrado. O nginx da imagem serve `/manuais/` sem o fallback da aplicação: o que não existe é 404. As páginas são arquivos estáticos, abertos sem login; o rodapé só esconde o link de administração. "Ajuda desta tela" usa o mapa `apps/web/src/shell/manual.ts`.

## Reserva de saldo de IA (R2-13 e R2-08, 30/12/2026)

**Caminho único.** Toda inferência sai por `packages/ai-gateway`, que exige `reservarSaldo` no tipo das opções: chamador sem reserva não compila. A implementação é `packages/db/src/ai-reserva.ts`, usada pela API e pelo worker.

**Teto.** Antes de reservar, o gateway pede `POST /api/ai-proxy/quote` com o tamanho máximo real da chamada (`packages/ai-gateway/src/teto.ts`). Sem teto, nada sai e a tela diz o motivo: `available:false`, teto mensal ou suspensão (403) e CMSaaS antigo, sem a rota (404, ou resposta sem `available`). CMSaaS fora do ar: a chamada síncrona recusa e a Activity do Temporal repete. A chamada leva `Idempotency-Key` e `Ai-Quote-Id`; teto vencido (409 `quote_expired`) é trocado uma vez.

**Máximos por tarefa.** `PERFIS` define entrada, saída, imagens e áudio máximos. Os mesmos números servem ao aviso e à chamada: entrada maior que o máximo é recusada antes de pedir o teto. PDF não tem teto e não sai (só `image/*` como arquivo); a leitura de edital e de CNPJ em PDF usa o texto extraído no servidor.

**Reserva.** Numa transação, com a linha da organização travada (`for update`): IA ligada; gasto do ciclo + reservas `aberta` e `incerta` do mesmo ciclo + o teto <= `ai_monthly_budget_usd`. Tabela `ai_budget_reservations` (migrações 0193 e 0215). Sem organização, nada sai.

**Limite em reais (opcional).** `organizations.ai_monthly_budget_brl`. O teto garantido é em dólar e o câmbio do fechamento só sai depois, então a conta é a mesma soma x última PTAX informada no teto x 1,10. A margem de 10% é escolha nossa, não garantia do CMSaaS. Sem PTAX e com limite em reais, nada é gasto.

**Desfecho.** 200: `liquidada` uma vez pelo cobrado, soma no acumulador na mesma transação e devolve a diferença. Recusa 4xx (menos 408), 409 `quote_*` ou conexão que nem saiu: `cancelada`. Qualquer outro: `incerta` e consulta imediata pela chave (`GET /api/ai-proxy/operations/:chave?view=outcome`).

**Conciliação.** `conciliarReservasDeIa` aplica a tabela do contrato: `charged` liquida (marca `lost`), `not_charged` libera, `not_received` libera depois de 2 minutos, `in_progress` espera, `uncertain` fica e é reenviada com a MESMA chave (`resend`). Reserva `aberta` há mais de 15 minutos entra na conta. Roda a cada 5 minutos (`ensure-ai-reconcile-schedule`) e também antes de recusar por pendência ou saldo. Repetição automática de operação já cobrada sem resposta é recusada (`resposta_perdida`); um novo clique da pessoa é um pedido novo e pode cobrar.

**Aviso antes do clique.** `GET /api/ai/cost-notice/:acao` soma os tetos do pior caso da ação (agentes e documentos: até 10 chamadas por execução), guardado por 60 s. As telas mostram o valor junto do botão e não oferecem a ação sem ele.

**Limites.** A prova foi com o CMSaaS substituído; o contrato do CMSaaS (ramo `ia-3012` deles) não está publicado em nenhum ambiente, e contra o CMSaaS de hoje toda ação paga fica desligada. Uma repetição do Temporal depois de falha com cobrança confirmada pela própria resposta usa chave nova, como decidido em 12/11/2026. Ordem das migrações: 0186 a 0192 antes da 0193, e 0196 a 0214 antes da 0215, em qualquer banco preservado.

## Cifra das conversas das oportunidades (30/12/2026, migration 0200)

- `packages/db/src/message-crypto.ts`: AES-256-GCM. `MESSAGE_ENCRYPTION_KEYS="v2:<base64>,v1:<base64>"` (a primeira cifra, todas decifram), diferente da chave dos tokens de integração. Chave derivada por organização (HKDF); organização, coluna e versão são dado autenticado.
- `opportunity_messages.body` e `opportunity_message_threads.last_message_preview`, com a versão em `cifra_chave` (nula = gravado antes). Sem chave configurada: 503, sem texto. Linha que não abre (chave perdida ou dado danificado) aparece marcada; nada é apagado. Não é cifra ponta a ponta.
- O dado autenticado da cifra é organização, coluna, id da linha e id da chave: um valor copiado para outra linha não abre.
- Decifram: a API de mensagens, a troca do esquecimento (recifra o que muda), o arquivo do titular e a exportação da organização (sai legível; o importador recifra com a chave do destino).
- `supplier_events.proposal.body` segue a mesma cifra (`bodyKey` guarda a versão da chave).
- Registro que não abre (versão de chave ausente ou dado danificado) é lido como `[registro ilegível: …]` por `lerTexto`; chave não configurada continua sendo erro geral.
- Texto anterior: `scripts/cifrar-mensagens.ts <organização>…`, dentro do contêiner `api` (roteiro em `infra/dedicated/INSTALACAO.md`). Confere a chave, conta antes e depois, falha se sobrar, é retomável e não roda sozinho.
- Retenção: a chave do arquivo vai para `retention_file_queue` (0295) na transação que apaga a linha; o arquivo sai depois do commit.
- Perder a chave torna o histórico cifrado ilegível: ela entra na guarda de segredos da instalação.
- A base não tem busca nem paginação de mensagens, nem anexo cifrado em disco.

## E-mail e convite (30/12/2026)

- Entrada e histórico de senha procuram por `lower(email)`, coberto pelo índice `users_email_lower_key` (0133).
- `convite-pendente` vira `ativo` em `AuthService.definirSenha` quando a própria pessoa cria a senha (link de convite ou primeira troca) e, como antes, no primeiro `GET /session`. Os dois só atualizam quem ainda está `convite-pendente`.

## Licitação sem lead repetido (30/12/2026, migrações 0186 a 0192)

Só a estrutura e as travas. Leitura das fontes e telas são dos lotes L8, L8E, L9 e L10.

| Tabela | Papel | Trava no banco |
|---|---|---|
| `bids` | um por certame: órgão (nome e CNPJ), processo, número, ano | chaves em colunas geradas (`bid_key`: sem acento, pontuação, zero à esquerda nem ano repetido); índice único por organização; gatilho com fila por organização e ano |
| `bid_origins` | cada publicação: PNCP, RS, PB, PE, BA, RJ, ES, manual, arquivo, fornecedores | única por fonte e referência |
| `bid_lots` | lotes dentro do certame | um por número |
| `bid_leads` | o único vínculo certame-lead | um lead por certame; lead próprio de lote só com justificativa e autor; um lead em um só certame |
| `bid_doubts` | "pode ser a mesma licitação" | enquanto `pendente` ou `mesma`, o segundo lead é recusado |

- **Mesmo certame** (`bid_exact`): ano, processo e número iguais, e o órgão pelo CNPJ ou, faltando CNPJ num dos lados, pelo nome. CNPJ diferente nunca se funde.
- **Dúvida:** mesmo órgão e mesmo processo ou número; ou, faltando CNPJ num dos lados, processo e número iguais com o órgão escrito de outro modo. Identidade sem processo ou sem número nunca se funde sozinha.
- **Entrada única:** `registrarCertame` (`packages/db/src/certame.ts`), para toda fonte, inclusive lead à mão, por arquivo e pela caixa. Quem grava direto na tabela encontra as mesmas travas.
- **Falta (L9):** juntar dois certames (`merged_into`, mover origens) e a tela de decisão. Só o gestor separa lote: a conferência do papel é da rota.
- `radar_entries` aponta o certame (`bid_id`) e não tem `lead_id`, ao contrário do pacote. `supplier_events` ganhou `bid_id`.

**Outras correções sobre o pacote.** `documents.lead_id` nasce na 0187, e a 0195 aceita o que já existe (a volta da 0195 não remove a coluna). `first_response_at` não é preenchido por mudança interna de status. `team_letters` guarda `cifra_chave` (coluna `team_letters.envelope` em `message-crypto`). Versão do Radar, mensagem da equipe e revisão privada só são lidas ou reescritas fora do dono com `app.privacy_operation = 'on'`, que a varredura do esquecimento liga só nessas tabelas.

**Ordem das migrações.** Banco novo e banco parado até a 0185 aplicam 0186 a 0212 em sequência. Banco que já recebeu a 0193 ou posterior sem as 0186 a 0192 é recusado pelo migrador ("corrupted migrations") antes de executar qualquer coisa: só existe em banco de teste, que se recria.


## Radar: coleta no PNCP (30/12/2026, migração 0230)

`apps/api/src/modules/radar/`. O trabalho roda na API, a cada 30 s, por organização com perfil ligado; bloqueio de licença o para.

- **Contrato de fonte** (`fonte.ts`): `ler` (o que é novo na janela), `normalizar` (sem rede) e `completar` (itens e arquivos em blocos, com posição). Falha é `FonteErro(codigo, espera)`. Fonte nova implementa `Fonte` e entra em `FONTES` (`radar.module.ts`); `radar_tracks` e `radar_pending` já têm a coluna `source`. Fonte sem modalidade usa `modality = 0`. As seis estaduais estão na seção seguinte.
- **Janela:** um dia por vez, página a página, em `radar_tracks`; retoma do último dia lido.
- **Pendência por edital** (`radar_pending`): um edital que falha não segura a página. Espera de 1 min a 60 min, nunca menor que o `Retry-After`; na quinta falha o responsável do perfil é avisado.
- **Edital grande:** o total vem de `itens/quantidade`; só decide com todos lidos. Duas páginas de 500 por passagem. Se o edital muda no meio, recomeça.
- **Certame:** tudo entra por `registrarCertame`. O número de controle do PNCP é apelido. O ano vem do número ("0218/2026"), porque a republicação sai com o `anoCompra` do ano seguinte.
- **Dúvida pelo processo** (0230): processo com 12 algarismos ou mais, mesmo ano e mesmo sequencial de compra, em órgãos diferentes, abre `bid_doubts`. Nunca une sozinho.
- **Aderência** (`qualification.ts`): pontos por objeto, itens, cobertura e prazo, com os motivos; termo só no objeto não cria lead; compra mista e julgamento possivelmente indivisível vão à revisão. A prévia não grava nada.
- **Datas:** prazo, abertura e sessão são campos distintos; o PNCP não informa fuso e a data é lida como Brasília. Sessão fica vazia.
- **Sem IA:** nenhum passo do Radar chama modelo.
- **Trabalho de fundo:** `shared/scheduled-organizations.ts` lê só `organizations.id` com `withScheduler()` (incluído na lista revisada).

**Falta (L9):** tela, lista e decisão, resolver dúvida, origem própria do lead (hoje `integracao`), lembretes e previsão a partir das datas, PDF.

## Mensagens da equipe

Módulo `team-inbox` (`GET /team-inbox`, `POST find | send | groups | groups/:id/members`). Texto e busca só no corpo. A busca decifra no servidor, em lotes, até encher a página de 40: não devolve página vazia com mais adiante, e o custo cresce com o tamanho da conversa. Cifra `cifrarTexto`, coluna `team_letters.envelope`: mantenha a chave antiga em `MESSAGE_ENCRYPTION_KEYS` enquanto houver mensagem dela, porque a leitura e o esquecimento precisam abri-la.
### Fontes estaduais (30/12/2026, migração 0231)

`radar/estaduais/`. Decisão do dono: só portais estaduais com integração nativa oficial.

| Fonte | Origem | Edital | Itens | Observação |
|---|---|---|---|---|
| PE | API do TCE-PE (2 anos) | PDF do TCE | sim, pela remessa | o documento precisa ser "Arquivo PDF do Edital" |
| PB | API de dados abertos (CC BY 4.0) | só o link | sim, se houver | nada é pedido ao servidor de arquivos, que recusa robôs |
| RS | ZIP do LicitaCon (TCE-RS), por faixa de bytes | PDF do TCE | sim | fica de fora só a fase `ADH`; publicação é o evento `PUE` ou `PUB`; `Crawl-Delay` de 10 s |
| BA | ZIP do SIMPAS | pelo PNCP | sim | o intermediário Sectigo entra só neste cliente, com a verificação ligada (`ba-intermediario.ts`) |
| RJ | ZIP do SIGA | pelo PNCP (o SIGA exige captcha) | sim | |
| ES | CSVs de dados.es.gov.br (CC BY) | pelo PNCP | sim | endereços por ano, lidos dos links da página oficial |

- **Motor:** cada arquivo traz o ano inteiro. A fonte entrega só o publicado nos últimos 30 dias ou com abertura por vir, sem certame decidido, em páginas de 200, e é relida uma vez por dia. A carga longa continua sozinha (`<UF>_CARREGANDO`). Falha de uma fonte não para as outras.
- **Virada do ano:** PE, PB, RS e ES leem o ano corrente e o anterior (BA e RJ são um arquivo só). Ano sem arquivo grava `<UF>_SEM_ARQUIVO_<ano>` na busca; sem nenhum dos dois é erro. Nada é apagado.
- **Pares do PNCP** (`mesmo-certame.ts`): ver a decisão L8F. Mesmo processo longo no mesmo estado em outro sistema abre dúvida.
- **Primeira carga:** 10 editais por organização a cada passagem (30 s); retoma de `radar_tracks` e `radar_pending`. Avisos: 10 leads novos por dia por responsável e um resumo. 429 ou `Retry-After` suspende a fonte, para todas as organizações, até passar a espera (em memória; reinício pede de novo).
- **Sem marca de alteração:** `versao` é o resumo do conteúdo; `atualizadoEm` é a data dos dados da fonte.
- **Dado pessoal:** o leitor só entrega as colunas pedidas; fornecedores, participantes e pessoas nunca são lidos para o banco.
- **Mesmo certame** (`chaves.ts`): a identidade do banco vem primeiro; depois a chave exata da ficha, com um único candidato (`mesmoQue` em `registrarCertame`). Dois candidatos, ou só o processo igual no mesmo estado, abrem `bid_doubts`. Sem número de processo não há chave. Vale para o PNCP que não seja municipal nem federal (estatal do estado sai com esfera `N`).
- **0231:** código do E-Docs (ES) é comparado inteiro no gatilho de dúvida; antes sobravam só os algarismos.

**Falta (L9):** tela (inclusive origem, data e atribuição, que hoje saem em `GET /leads/:id`, `GET /radar/certames/:id/origens` e no texto do lead), lista e decisão, resolver dúvida, origem própria do lead (hoje `integracao`), lembretes e previsão a partir das datas, PDF.
