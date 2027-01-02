# 05 — Decisões

Fonte: os 15 ADRs em `docs/adr/0001-*.md` a `docs/adr/0015-*.md` deste repositório — lidos integralmente para este documento. Datas conforme registradas em cada ADR.

**D17 (dono, 05/12/2026) — IAcache. REVOGADA em 22/12/2026: IA só pelo proxy do CMSaaS.** Substituía a D16 de 19/10/2026 ("nenhum cai na chave própria") só no fallback offline: com o ai-proxy fora do ar, o CMCRM chama o provedor direto com a chave própria da instalação, entregue em envelope cifrado de 72 h, com outbox e relay ao CMSaaS. Proíbe: usar a chave própria com resposta 4xx do proxy; usar envelope vencido, revogado ou sem saldo do teto; guardar a privada X25519 no `.env`.

| ADR | Decisão | Data | Razão declarada | O que proíbe daqui para frente |
|---|---|---|---|---|
| [0001](../docs/adr/0001-tabela-de-dados-densos.md) | Permanecer com TanStack Table (headless); não adotar AG Grid Community | 04/08/2026 | No volume-alvo (milhares de linha paginada) a performance empata; AG Grid pesa 11× mais no bundle; conflito de cascata CSS com Tailwind v4 | Nenhuma migração de tabela de dado; lacunas (resize, pin, reorder, export CSV) resolvidas via API headless do `@tanstack/react-table`, não por nova dependência |
| [0002](../docs/adr/0002-postgresql-rls-multi-tenant.md) | PostgreSQL + RLS forçada + Kysely como query builder | 04/08/2026 | Spike com Postgres real, 2 tenants, 150 mil linhas, RLS testada, pooling seguro, migração reversível, `audit_log` imutável, pgvector com HNSW | `withTenant()` obrigatório (nunca `SET` de sessão solto), `organization_id` sempre com política por comando, role de app `NOSUPERUSER NOBYPASSRLS`, migração em Kysely com `up`/`down` |
| [0003](../docs/adr/0003-temporal-workflow-engine.md) | Temporal como motor durável (não motor próprio sobre Postgres) | 04/08/2026 | Spike de 7 dias com timer real, retry com backoff, upgrade de workflow com `patched()`, prova de backend-first (workflow completa com cliente morto) | Timer real via `sleep()`, retry via `proxyActivities()` (nunca manual), `patched()` antes de qualquer mudança de comportamento de workflow |
| [0004](../docs/adr/0004-keycloak-identidade-multi-tenant.md) | Adotar Keycloak (RS256, OIDC, MFA TOTP, LDAP federado) | 04/08/2026 | Spike validou realm compartilhado, MFA obrigatório, LDAP read-only | **VENCIDA** — aposentado pela decisão do dono de 09/09/2026, ver seção abaixo |
| [0005](../docs/adr/0005-ai-runtime-camada-propria.md) | Vercel AI SDK 7 com camada própria de controle (`ports.ts`, 8 interfaces) | 05/08/2026 | Spike validou allowlist, risco, aprovação, orçamento, escopo por tenant, coexistência com regra determinística | Tool nunca recebe `execute` direto na chamada à SDK; a camada própria é o único gatilho de controle |
| [0006](../docs/adr/0006-mcp-fronteira-externa.md) | MCP para expor tool a parceiro externo | 05/08/2026 | Spike validou server MCP fino, allowlist mais estreita que a interna, auth OAuth-compatível | MCP nunca substitui tool interna; `organizationId`/`userId` só de `AuthInfo` verificado |
| [0007](../docs/adr/0007-whatsapp-cloud-api.md) | Proposto — WhatsApp Cloud API, webhook autenticado, handoff humano via Temporal | 05/08/2026 | Arquitetura fechada, scaffold completo | Teste real contra a Cloud API **pendente**, adiado para lote fim do Gate E |
| [0008](../docs/adr/0008-google-workspace.md) | Proposto — OAuth + watch/Pub-Sub + webhook | 05/08/2026 | Sincronização incremental desenhada | Teste real contra API do Google **pendente**, mesmo adiamento |
| [0009](../docs/adr/0009-microsoft-365.md) | Proposto — OAuth/Entra ID + subscriptions/delta | 05/08/2026 | Retenção/criptografia reaproveitada do ADR 0008 | Teste real contra Graph **pendente**, mesmo adiamento |
| [0010](../docs/adr/0010-documentos-e-reuniao.md) | Proposto — filesystem + S3, ClamAV real, chunking, embeddings OpenAI, backend-first via Temporal | 05/08/2026 | Arquitetura validada contra infraestrutura real | Teste real de S3 + transcrição **pendente**, mesmo adiamento |
| [0011](../docs/adr/0011-cliente-openapi-e-governanca-cmsaas.md) | Cliente `openapi-typescript` + `openapi-fetch`, governança de custo de IA centralizada no CMSaaS | 05/08/2026 | Runtime fino, server-to-server, sem hook React | Parcialmente **superado pelo ADR 0014** para o contrato PreSales |
| [0012](../docs/adr/0012-topologia-dedicada.md) | Docker Compose para instalação dedicada; Kubernetes/Helm para SaaS operado pela CloudMountain | 05/08/2026 | 8 critérios testados | Um `docker-compose.yml` por instalação dedicada; migração Compose→Helm só quando volume real justificar |
| [0013](../docs/adr/0013-integracao-cmsaas.md) | Aceito — CMCRM ouve/reporta ao CMSaaS, IA governada centralmente | 23/08/2026 | Decisão com o dono, 23/08 | Fases §2.5-2.8 seguem planejadas, não executadas nesta varredura |
| [0014](../docs/adr/0014-integracao-presales.md) | Aceito — oportunidade nasce de demanda de pré-vendas, fila decide o dono | 26/08/2026 | Decisão com o dono, 26/08; supersede o contrato do ADR 0011 | Implementação começa pela fase F0 do plano — ver `08-PENDENCIAS.md` |
| [0015](../docs/adr/0015-enriquecimento-oportunidade-por-edital.md) | Aceito (desenho); enriquecimento da Oportunidade vira `opportunity_enrichment_suggestions` (sugestão por campo, `source: 'ia'`), nunca `UPDATE` direto em `opportunities` | 23/09/2026 | Ordem do dono, 23/09: analisar o edital deve enriquecer a Oportunidade, inclusive o que vai ao PreSales; dado de IA precisa ser distinguível de dado humano | Migration escrita e **não aplicada** (fora do mandato de escrita deste agente); tela de revisão e `rascunharFicha` consumindo a sugestão persistida seguem pendentes — ver `08-PENDENCIAS.md` |

## Decisão do dono — aposentadoria do Keycloak (09/09/2026)

**09/09/2026, decisão do dono, literal: "Keycloak foi aposentado, não usamos mais."**

Esta decisão fecha, com efeito retroativo sobre o registro, a divergência entre o ADR 0004 e o código medido nesta varredura (ver tabela e histórico logo abaixo). Ela não é uma reversão técnica nova: é o reconhecimento formal, pelo dono, de uma mudança de rumo operacional já efetivada em código em 01/09/2026 (Fase F4, `docs/CMCRM_22_AUTENTICACAO_PROPRIA_v1.0.md`) e nunca antes retroagida ao ADR que ela substitui.

A partir de 09/09/2026, esta decisão **proíbe**:
- Propor Keycloak (ou qualquer IdP externo equivalente) como solução de autenticação para o CMCRM;
- Reintroduzir Keycloak em código, configuração, `docker-compose` ou dependência do produto;
- Documentar Keycloak como estado atual de autenticação em qualquer novo documento ou atualização de documento existente em `docs/`. Toda referência a Keycloak passa a ser exclusivamente histórica — o que existiu e por quê, nunca o que é.

O registro histórico do ADR 0004 e da fase de hardening do Keycloak (`docs/CMCRM_15/16/17`, `docs/evidence/fase12-keycloak/`, `docs/evidence/fase13-hardening-keycloak/`, `docs/evidence/fase14-hardening-completo/`) permanece intacto — explica uma decisão que foi válida em sua época. O que muda é que ele deixa de ser estado atual.

## Contradição: ADR 0004 (Keycloak) vs. código atual — RESOLVIDA em 09/09/2026

**Estava em aberto nesta varredura; fechada pela decisão do dono registrada acima.** Histórico da divergência, mantido para rastreabilidade — registrada em `docs/CMCRM_22_AUTENTICACAO_PROPRIA_v1.0.md` (Fase F4, ~01/09/2026):

| aspecto | ADR 0004 (04/08/2026) — VENCIDA | Estado medido no código (commit `4f9d2c8`) — VENCEDOR |
|---|---|---|
| Mecanismo | Keycloak, OIDC RS256 | Próprio do CMCRM, JWT HS256 (`session-token.service.ts`) |
| Fonte de claim | Realm Keycloak | Postgres (`users`, `user_sessions`) |
| Sessão | Refresh OIDC do Keycloak | Tabela `user_sessions`, rotação com detecção de reuso (`auth.service.ts:250-262`) |
| Login | Tela hospedada pelo Keycloak | Rota própria `/auth/login` dentro do produto |
| MFA | TOTP nativo do Keycloak | Não entregue nesta fase — pendência explícita, ver `08-PENDENCIAS.md` |

Razão declarada para a mudança de rumo em código (`docs/CMCRM_22...`, citada pelo levantamento de decisões): "sai o Keycloak compartilhado; cada produto volta a gerenciar os próprios usuários" — decisão de plataforma (fase 4 do programa CMSaaS, 31/08/2026). O ADR 0004 cumpriu seu papel de validação de viabilidade tecnológica em sua época; a mudança de rumo foi operacional/de custo, decidida depois, em outro documento, e **agora está formalmente ratificada pelo dono em 09/09/2026** (seção acima). **Qual versão venceu:** o código — autenticação própria — venceu. O ADR 0004 está VENCIDO e não descreve mais o estado atual do produto.

## Decisão do dono — nodemailer sobe para major 10 em `production` (30/09/2026)

**30/09/2026, decisão do dono, 2ª rodada do Dependabot:** subir `nodemailer` de `^9.1.1` para
`^10.0.9` em `production/apps/api` e `production/infra/temporal` (dependência direta, 15 alertas
abertos na 9.x). Resolve em `10.0.10` — teto da política `minimumReleaseAge: 10080` (7 dias) do
`pnpm-workspace.yaml`, que exclui `10.0.11`+ por serem publicações recentes demais.

Única quebra real da major, conforme CHANGELOG do nodemailer: exigir Node ≥ 20 (este host roda
Node 24). `createTransport`, `sendMail`, `verify`, `close` e as opções de transporte SMTP (`host`,
`port`, `secure`, `tls.servername`, `auth`) usadas nos 4 pontos do CMCRM que enviam e-mail
(`presales-inbound-email.service.ts`, `custom-email-client.ts`, `communications.service.ts`,
`infra/temporal/.../digest-email.ts`) continuam idênticas na 10.x.

**Rede de proteção furada:** a suíte de `apps/api` que cobriria estes pontos persiste em Postgres
real via `test-db.ts`, e o container de teste (`cmcrm-test-postgres`) não existe mais neste host
(Docker recusa subir por AppArmor) — falha de host pré-existente, fora deste mandato. Prova
compensatória: `tsc --noEmit` limpo, API sobe com `nodemailer` 10.x e `/api/health` responde
`{"ok":true}` (processo de verificação na porta 3001, encerrado após a prova). Commit `f44ec42`.


## Decisao do dono - amostragem de hardware cai de 1/min para 1/5min (06/10/2026)

**06/10/2026 ~18:20 (BRT), decisao do dono, por pergunta estruturada: "Baixar para 5 minutos".**
O schedule Temporal `cmcrm-hardware-sample` passa de `every: 60s` para `every: 300s` (300s =
5min), ciente de que o historico dos cartoes da Visao Geral passa a ter um ponto a cada 5
minutos em vez de um por minuto. **So a amostragem de hardware** -- `cmcrm-imap-poll` e
`cmcrm-calendar-poll` nao fizeram parte da decisao e ficaram como estavam (ja em `every: 5m0s`
antes e depois desta mudanca).

**Por que**: medido antes de mexer -- o banco do Temporal fazia 35x mais escrita que o da
aplicacao (1,15 milhao de atualizacoes contra 33 mil), e as exclusoes acompanham as insercoes
porque e escrever historico e apagar pela retencao, em laco. Os bancos somam menos de 180 MB,
entao nao e acumulo, e rotatividade -- e a amostragem de minuto em minuto (1.440 execucoes/dia)
era a maior fonte isolada.

**Dois trabalhos, nao um**: o padrao em codigo
(`production/infra/temporal/scripts/ensure-hardware-sample-schedule.ts`, variavel
`HARDWARE_SAMPLE_INTERVAL_SECONDS`) mudou de `60` para `300`, para instalacao nova nascer
correta. Isso **nao bastava** para os ambientes que ja rodavam: o script e idempotente-na-
existencia (`ScheduleAlreadyRunning` sai so com "ja existe -- nada a fazer", sem atualizar nada)
-- ver achado em `06-LICOES.md`. O schedule ja em producao em dev (`cmcrm-dev-01`) e demo
(`cmcrm-demo-01`) foi atualizado em paralelo, fora do script, via `temporal schedule update
--schedule-id cmcrm-hardware-sample --interval 300s ...` dentro do container
`cmcrm-dedicated-temporal` de cada host (endereco do container via `docker inspect`, loopback
nao funciona de dentro do container).

**Prova**: `temporal schedule describe` mostra `every: 5m0s` nos dois ambientes; a execucao do
`hardwareSampleWorkflow` agendada para `2026-10-06T21:40:00Z` (primeira apos a mudanca no dev)
completou com status `Completed`; a tabela `hardware_samples` ganhou linha nova
(`measured_at = 2026-10-06 21:40:03`) depois da mudanca -- nao verificada a tela da Visao Geral
ao vivo nesta entrega, so a tabela.


## Decisão do dono — aposentadoria do Gemini (29/09/2026), capacidade removida do código (18/10/2026)

**29/09/2026, decisão do dono: aposentar o provedor Gemini.** O ai-proxy do CMSaaS passou a
recusar o provedor com HTTP 400 a partir dessa data. O CMCRM, porém, seguiu carregando o
adaptador e oferecendo "gemini" como provedor válido no tipo `AiProvider`/`AiProviderKey`/
`AiByoProvider` — capacidade que já não existia do outro lado do gateway.

**18/10/2026 (Contrato D, Fase 2/5 do fechamento do backlog pós-vistoria de 13-16/10/2026):**
capacidade removida dos 5 pontos que a declaravam ou a exerciam —
`infra/temporal/src/ai/model-catalog.ts` (união `AiProvider`, entrada no catálogo de preços,
`PROVIDER_FALLBACK_ORDER`, `PROVIDER_VERIFICATION`), `infra/temporal/src/ai/agent-runtime.ts`
(adaptador `callGemini`, tipos `GeminiPart`, e a plumbing de `callIdPrefix`/`runCallIdBase` que
só existia para sintetizar id de tool call do Gemini), `infra/temporal/src/activities.ts` (cadeia
de fallback `AI_PROVIDERS`), `apps/web/src/api/ai.ts` e
`apps/api/src/modules/ai-agents/provider-verification.ts` (união `AiByoProvider`/
`AiProviderKey`, mais a entrada em `PROVIDER_VERIFICATION`).

**O que não mudou, de propósito:** `PROVIDER_VERIFICATION.anthropic.verified` continua `false`
(achado conhecido, fora desta fase); linha antiga em `ai_runs` continua registrando `"gemini"`
como o que de fato aconteceu — não é migração de dado, é o histórico correto; não há migration
nem credencial a desligar (`ai_credentials` já não existe desde a migration `0072`, e `provider`
nunca foi `enum`/`CHECK` — migration `0040` declarou `TEXT` de propósito). A tela de
Administração → Integrações já não oferecia escolha de provedor desde a Fase 4 (rota
`/app/admin/ai/credentials` virou redirect para `/app/admin/ai/usage`): esta entrega fecha a
capacidade no backend/runtime, não uma tela.

**Teste de contrato desatualizado, achado nesta entrega:** `e2e/tests/phase3-admin-integrations-
and-tiers.spec.ts` ainda assertava `GET /api/ai/credentials` devolvendo exatamente
`["anthropic","gemini","openai"]` — mas esse endpoint (`GET/PUT/DELETE /ai/credentials/:provider`)
já tinha sido **removido do controller** na própria Fase 4 (doc 14, D11/D17), antes mesmo da
aposentadoria do Gemini. O teste já estava quebrado por um motivo maior e anterior ao desta
entrega; o texto foi ajustado para refletir só 2 provedores (consequência mecânica), mas a
suíte e2e não foi executada (alvo é uma instância viva fora do host autorizado desta entrega, e
exigiria Playwright/navegador, fora do mandato) — devolvido ao `agent-master` para decidir o
destino do teste (reescrever contra o endpoint real ou remover).

## Decisão do dono — escolha de provedor/modelo de IA sai do CMCRM, Fase 3 (P3) do fechamento pós-vistoria, onda 1/3 (18/10/2026)

**Premissa do dono, 18/10/2026, verbatim: "A escolha do provedor do CMCRM não deve existir nele
mesmo. A escolha é feita no CMSaaS."** O CMSaaS já resolve o par `(provider, model)` a partir de
`(instalação, task_type)` desde a Fase 1 (P1) e nunca grava o par pela metade ou incoerente
desde a Fase 2 (P2) — as duas do lado do CMSaaS, fora deste repositório. Esta entrega é o lado
CMCRM: parar de mandar `provider`/`model` nos call sites, deixando `task_type` decidir por
curadoria do outro lado.

**Onda 1/3 — as duas vias menos críticas:**
`transcreverViaGateway` (`infra/temporal/src/activities.ts:1335`,
`transcribeMeetingRecordingActivity`) e `gerarEmbeddingsViaGateway`
(`infra/temporal/src/activities.ts:956`, `embedDocumentChunksActivity`) deixam de enviar
`provider`/`model` ao proxy; `task_type` continua obrigatório e inalterado
(`sistema:transcricao-reuniao`, `sistema:embeddings-documento`). `packages/ai-gateway/src/gateway.ts` tornou os dois campos opcionais na assinatura de `transcreverViaGateway` e
`gerarEmbeddingsViaGateway` — sem string vazia, sem valor inventado, porque `JSON.stringify`
descarta uma chave `undefined` e omitir o campo é o que faz o CMSaaS contar a origem do par como
"curadoria" em vez de "consumidor" (telemetria do P1). `EMBEDDING_PROVIDER`/`EMBEDDING_MODEL` e
`TRANSCRICAO_PROVIDER`/`TRANSCRICAO_MODEL` continuam existindo e sendo gravados em
`recordSystemAiRun` — são o registro de faturamento local (`ai_runs`), não o pedido ao proxy; não
fazem parte do contrato de saída desta onda.

**Prova de aceite (medida contra `saasmanager-01` real, instalação de desenvolvimento, não
simulada):** chamada direta aos dois endpoints do ai-proxy sem `provider`/`model` — só
`task_type` — devolveu HTTP 200 nos dois: `embed-text` com vetores reais
(`openai/text-embedding-3-small`) e `transcribe-audio` com transcrição real de áudio de 1s
(`openai/whisper-1`, `billed_cost_usd: 0.00013`). O contador de consumo do CMSaaS
(`GET /api/ai-usage/summary`) confirma as duas chamadas somadas ao ciclo corrente, por `task` e
por `provider` (`openai`). A dimensão dedicada de origem (`consumidor`/`curadoria`/`ausente`) não
é exposta por essa API pública (`group_by=origin`/`pair_origin` devolve HTTP 400 — só
`actor`/`task`/`agent`/`trigger`/`provider`/`day`); o contador de origem por par vive numa tabela
interna do CMSaaS (`ai_task_pair_origin_stats`), em host de outro produto, fora do mandato deste
agente. A prova aqui é o par mais barato que ainda prova dentro do que é alcançável: corpo real
de sucesso sem enviar o par, e o mesmo par batendo no contador de faturamento público.

**Teste de paridade (`infra/temporal/test/agent-catalog-parity.spec.ts`) e suíte de
`infra/temporal` (114 testes) verdes** — a mudança não toca catálogo de agente nem tipo
compartilhado entre `apps/api` e `infra/temporal`, e os dois call sites só existem no worker.

**O que não entra nesta onda, de propósito, não por esquecimento:** `generate-text`
(`briefing.ts`, `opportunity-enrichment.ts`, `presales.service.ts`), chat de visão
(`cnpj-vision.ts`, `vision-cnpj-extractor.ts`) e chat de agente (`agent-runtime.ts:1091`) ficam
para as ondas 2 e 3 — o chat de agente é o último de todos porque ali o par vem do *spec* do
agente, e tirar o par muda a semântica do catálogo, não só o transporte. `PROVIDER_FALLBACK_ORDER`
(`infra/temporal/src/ai/model-catalog.ts:271-274`) e o laço `for (const tentativa of
AI_PROVIDERS)` (`activities.ts:2063`) também não saem nesta onda nem na próxima: só depois de o
retry existir dentro do proxy do CMSaaS (P4, em andamento em paralelo) — tirá-los antes trocaria
resiliência por fragilidade.

## Decisão do dono — escolha de provedor/modelo de IA sai do CMCRM, Fase 3 (P3) do fechamento pós-vistoria, onda 2/3 (18/10/2026)

**Mesma premissa da onda 1** (seção acima). Esta entrega avança os dois itens seguintes do plano:
`generate-text` (três call sites) e chat de visão (dois call sites).

**Convertidos — 2 de 3 de `generate-text`:**
`generateMeetingBriefing` (`infra/temporal/src/documents/briefing.ts:66`, task_type
`sistema:briefing-reuniao`) e `PresalesService.rascunharFicha`
(`apps/api/src/modules/presales/presales.service.ts:225`, task_type `sistema:ficha-presales`)
deixam de enviar `provider`/`model`. `MODELO_DA_FICHA` ("gpt-4o-mini") foi removida de
`presales.service.ts` — não tinha outro uso. `gerarTextoViaGateway`
(`packages/ai-gateway/src/gateway.ts`) ganhou os dois campos opcionais, mesmo padrão da onda 1
(sem string vazia). `BRIEFING_MODEL`/`BRIEFING_MODEL_SPEC` continuam existindo porque
`recordSystemAiRun` (`activities.ts:1388`, bookkeeping local de `ai_runs`, não o pedido ao proxy)
ainda grava `provider: "openai", model: BRIEFING_MODEL` — **risco residual, não corrigido nesta
onda:** se a curadoria escolher outro par para `sistema:briefing-reuniao`, esse registro local
passa a mentir, porque `TextoResultado` (retorno de `generate-json`/`generate-text` no
`ai-gateway`) não devolve o par efetivamente usado. Corrigir isso exigiria o proxy devolver o par
no corpo da resposta — fora do escopo desta onda.

**Bloqueado, não convertido — `extractOpportunityEnrichment`
(`infra/temporal/src/documents/opportunity-enrichment.ts:88`, task_type
`sistema:enriquecimento-edital`):** prova real contra `saasmanager-01` (instalação de
desenvolvimento) sem `provider`/`model` devolveu HTTP 400, `code: "pair_unresolved"`, mensagem
literal: *"provider/model não informados e a curadoria não tem par definido para a tarefa
'sistema:enriquecimento-edital' na instalação 'cmcrm-dev-01 (dev)' (inst_bed57121b7635e0c)."* Por
desenho (P4), a chamada falha fechada, sem cair em provedor nenhum por padrão. Continua enviando
`provider: "anthropic", model: ...` como hoje. Fica para quando a curadoria tiver par cadastrado
para essa tarefa — cadastrar esse par é tarefa do CMSaaS, host de outro produto, fora do mandato
deste agente.

**Bloqueado, não convertido — chat de visão (`infra/temporal/src/ai/cnpj-vision.ts:44` e
`apps/api/src/modules/cnpj-enrichment/vision-cnpj-extractor.ts:29`, os dois com task_type
`sistema:ocr-cnpj`):** achado diferente do anterior — aqui a curadoria **tem** par (não é
"ausente"). Prova real sem `provider`/`model`, com corpo no formato nativo da Anthropic
(`max_tokens` + `content` do tipo `text`), devolveu HTTP 200 com `provider_response.model:
"claude-sonnet-5-5"` — um modelo que este agente não enviou. O problema é outro: os dois call
sites montam o corpo no dialeto NATIVO da OpenAI (`image_url`, `response_format: json_schema`
`strict: true`), de propósito, porque a rota `chat` transporta o corpo como está, sem tradução
(documentado no próprio cabeçalho de `cnpj-vision.ts`). Repetindo a prova com o corpo exatamente
como os dois call sites o montam hoje (imagem via `image_url`), sem `provider`/`model`, a
resposta foi HTTP 502, `code: "provider_error"`, mensagem da Anthropic: *"messages.0.content.1:
Input tag 'image_url' found using 'type' does not match any of the expected tags"*. Ou seja: a
curadoria escolheu Anthropic para `sistema:ocr-cnpj`, mas o corpo que o CMCRM monta hoje só fala
o dialeto da OpenAI — tirar `provider`/`model` destes dois call sites, como estão, quebraria o
OCR de CNPJ em produção a cada chamada. Convertê-los exigiria reescrever o corpo para um formato
agnóstico de provedor (ou a rota `chat` aceitar tradução do lado do CMSaaS) — mudança de corpo,
não de transporte, fora do escopo desta onda ("param de enviar provider e model", não "mude o
formato da chamada"). Fica para uma decisão própria do dono, possivelmente junto da onda 3.

**Prova de aceite:** as quatro chamadas reais acima, direto contra `saasmanager-01` (instalação de
desenvolvimento), feitas por um script de uso único (`infra/temporal/scripts/_prova-p3-onda2*.ts`,
apagado depois de rodar, nunca comitado) que leu `apiKey`/`baseUrl` da mesma fonte que o produto
usa em runtime (banco + `.env`), sem este agente ler o valor da credencial em nenhum momento.

**Teste de paridade (`infra/temporal/test/agent-catalog-parity.spec.ts`, 3 testes), a suíte de
`packages/ai-gateway` (9 testes) e a suíte de área de `apps/api` presales
(`presales-sheet.spec.ts` + `presales-pair.spec.ts`, 22 testes) verdes.** `tsc --noEmit` limpo nos
dois processos (`infra/temporal`, `apps/api`) depois de rebuildar `packages/ai-gateway/dist`. Não
foi executada a suíte inteira do repositório, por mandato.

**O que ainda não entra, de propósito:** `extractOpportunityEnrichment` e o chat de visão (ver
acima, bloqueados por medição desta onda, não por ordem), chat de agente
(`agent-runtime.ts:1091`) e o laço de fallback (`model-catalog.ts:271-274`, `activities.ts:2063`)
— estes dois últimos na onda 3, como já registrado na onda 1.


## Decisão do dono — pontuação de lead vira mecanismo: número determinístico agora, IA só na explicação depois (13/10/2026)

**13/10/2026, decisão do dono**: aprovado o desenho medido pelo lead do CMCRM (relatório de
análise, mesma data) — a pontuação de lead é um **número determinístico calculado no banco**;
a explicação em texto por IA ("De acordo sob a pontuação do lead") e a tela saem num contrato
separado, ainda não entregue.

**Decisão do agent-master sobre os pesos, mesma data, em cima da medição real** (tenant
30c1dade-538f-4626-91b1-9abe9b51f5c9, 90 leads): entram com os pesos conservadores propostos
(origem do lead, ±5, único fator com variação medida) e os fatores que a medição mostrou **não
serem medíveis nesta base** (contato nomeado, responsável atribuído, correspondência ambígua —
variância zero nos 90 leads) entram com **peso ZERO, declarado no código, não removido**. Idade
do lead também entra com peso zero, mas por razão diferente: é o único fator com amostra
suficiente (n=90) e a medição aponta claramente para excluí-lo (corr=0,008; taxa de conversão
oscila 33%-46% por faixa de idade sem tendência). Motivo de declarar em vez de remover: o
mecanismo já existe e passa a discriminar sozinho quando a base ganhar variância — recalibrar
um peso então é mudar um número num objeto único, não redesenhar a função.

**O que foi implementado nesta rodada** (`production/apps/api/src/modules/leads/lead-score.ts`):
função pura `computeLeadScore()`, mesmo molde de `assessOpportunityRisk`
(`analytics/risk-assessment.ts`) e `assessAccountHealth` (`account-intelligence/account-health.ts`)
— base neutra 50 (não 100: não há "lead perfeito" óbvio do qual descontar), resultado limitado a
[0, 100], pesos num único objeto exportado `LEAD_SCORE_WEIGHTS` com comentário por fator
classificando MEDIDO/EMPRESTADO/ZERO. `GET /leads` e `GET /leads/:id` passam a devolver
`score`/`scoreSeverity`/`scoreFactors` (calculado em memória sobre as colunas já trazidas, sem
consulta extra — obrigatório para `list()`, que devolve até 500 linhas). Nenhuma migration:
o cálculo é em leitura, não persiste.

**Fora desta rodada, de propósito** (**PROIBIDO** pelo mandato): tela, agente de IA, migration.
O relatório completo da medição e do desenho (fatores testados, consultas, exemplo real de
prompt/resposta ilustrativo) está em `/tmp/retorno-pontuacao-lead-cmcrm-13-10.txt` no host
`cmcrm-dev-01` — não versionado (é artefato de análise, não de produto).

## Decisão do dono — escolha de provedor/modelo de IA sai do CMCRM, Fase 3 (P3) do fechamento pós-vistoria, onda 3/3, ÚLTIMA (18/10/2026)

**Mesma premissa das ondas 1 e 2** (seções acima). Esta entrega fecha os dois itens finais do
plano — e os dois ficam **bloqueados por medição**, não por falta de tentativa.

**Item 1 — chat de agente (`agent-runtime.ts:1091`), NÃO convertido.**

Portão (a) — resolve pela curadoria, chamada sem `provider`/`model`: **passou** para os três
agentes com execução real em produção (`qualidade-crm`, `analise-ia`, `comunicacao`) — nenhum
devolveu `pair_unresolved`. Só o rótulo de fallback `"agente"` (usado quando `agentKey` é nulo)
não tem par cadastrado; é caminho de borda, não o caminho real.

Portão (b) — conclui com o corpo real que `agent-runtime.ts` monta hoje (dialeto OpenAI, com
`tools`/`tool_choice`/`parallel_tool_calls`, já que `"openai"` é sempre o primeiro da ordem de
fallback): **passou para `analise-ia` e `comunicacao`** (curadoria resolveu os dois para
`gpt-5-mini`, HTTP 200, resposta real) **e FALHOU para `qualidade-crm`** — curadoria resolveu
para `gpt-6-luna`, e a chamada devolveu HTTP 502 `provider_error`: *"OpenAI: Function tools with
reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions. To use function
tools, use /v1/responses or set reasoning_effort to 'none'."* Mesma classe de defeito do OCR de
CNPJ na onda 2 (achado do dono: "o par resolve" não é prova suficiente) — aqui não é dialeto
OpenAI-vs-Anthropic, é Chat Completions-vs-Responses API dentro do próprio OpenAI, e
`callOpenAi()` só fala Chat Completions. Converter quebraria toda execução real do agente
`qualidade-crm` (o mais usado dos três, por task_type `extracao`). **Decisão: não converter.** O
par continua sendo enviado como hoje; nenhum código de `agent-runtime.ts`/`model-catalog.ts`
mudou para este item.

**Item 2 — laço de fallback do CMCRM (`PROVIDER_FALLBACK_ORDER`/`providerChain` em
`model-catalog.ts:271-274`, laço `for (const tentativa of AI_PROVIDERS)` em
`activities.ts:2063`), NÃO removido.**

Portão obrigatório: o retry do proxy (P4) cobre o caso em que o CONSUMIDOR manda o par e o
primeiro provedor falha de forma definitiva? Prova real: chamada a `generate-text`
(`task_type: "sistema:briefing-reuniao"`) com `provider: "openai"` e um `model` inexistente,
par explícito como o CMCRM ainda manda em `ocr-cnpj`/`enriquecimento-edital`/`qualidade-crm`
(item 1). Resultado: HTTP 502 `provider_error`, mensagem *"Nenhum provedor da ordem de tentativa
concluiu a chamada - (1) OpenAI/gpt-9-modelo-inexistente-prova-p3: OpenAI: o modelo configurado
não existe ou não está disponível para esse provedor."* — só a tentativa **(1)** aparece; o
proxy não tentou um segundo provedor com um modelo diferente. **O retry de P4 funciona quando é
o PRÓPRIO proxy quem escolhe o par (curadoria); não cobre o caso em que o consumidor fixou um
modelo específico de um provedor específico e ele falha** — não há para onde "cair" sem trocar
também o modelo, e o proxy não faz essa substituição por conta própria. **Decisão: não remover
o laço.** Removê-lo agora faria `ocr-cnpj`, `enriquecimento-edital` e o agente `qualidade-crm`
perderem resiliência real a falha definitiva de provedor — exatamente o risco que o portão deste
item existia para medir. Achado de desenho para a próxima fase, registrado em
`docs/08-PENDENCIAS.md`: o retry de P4 precisaria aprender a trocar de modelo (não só de
provedor) para cobrir também o par enviado pelo consumidor, ou os call sites que ainda mandam
par precisariam parar de mandar — o que depende de resolver os dois impedimentos deste item e
do item 1.

**Prova de aceite:** as cinco chamadas reais acima, direto contra `saasmanager-01` (instalação de
desenvolvimento), feitas por um script de uso único (`infra/temporal/scripts/_prova-p3-onda3.ts`,
apagado depois de rodar, nunca comitado), mesma disciplina das ondas 1 e 2: leu `apiKey`/`baseUrl`
da mesma fonte que o produto usa em runtime (banco + `.env`), sem este agente ler o valor da
credencial em nenhum momento.

**Nenhum código de produto mudou nesta onda** — os dois itens do escopo, medidos, não passaram
no portão que autorizaria a mudança. `agent-catalog-parity.spec.ts` e a suíte de
`infra/temporal` permanecem no estado da onda 2 (não há diff para re-testar); não executada de
novo nesta entrega por não haver mudança de código que a afete.

**Com isto, a Fase 3 (P3) do fechamento pós-vistoria do lado CMCRM está encerrada.** Das seis
vias de IA do produto, quatro convertidas (ondas 1 e 2) e duas permanecem enviando `provider`/
`model` por medição, não por omissão: `enriquecimento-edital` (curadoria sem par), OCR de CNPJ e
chat de agente (dialeto/API incompatível com o que a curadoria resolve) — e o laço de fallback
local permanece porque o retry do proxy não cobre o caso em que o consumidor ainda manda o par.

## Decisão do dono — escolha de provedor/modelo de IA sai do CMCRM, Fase 3 (P3) do fechamento pós-vistoria, onda 4/4 — reabertura pontual (18/10/2026)

**A onda 3 havia declarado a Fase 3 (P3) encerrada** (seção acima) com `enriquecimento-edital`
bloqueado por falta de par na curadoria. Esse bloqueio foi removido do lado do CMSaaS: a
curadoria do produto rodou (mecanismo próprio de avaliação) e gravou
`sistema:enriquecimento-edital -> anthropic/claude-sonnet-5-5` em `recommended_models`, 23:47:39
de 18/10/2026 — mudança de dado, não de código, já valendo sem republicação. O dono mandou esta
onda avulsa para converter só essa via, agora destravada.

**Item único — `extractOpportunityEnrichment`
(`infra/temporal/src/documents/opportunity-enrichment.ts:88`, task_type
`sistema:enriquecimento-edital`), CONVERTIDO.**

Portão (a) — chamada real contra `saasmanager-01` (instalação de desenvolvimento), sem
`provider`/`model`, só `task_type`, pelo caminho real do produto (`extractOpportunityEnrichment`
chamado com o mesmo shape de entrada de `activities.ts:1218`): HTTP 200, `success: true`.

Portão (b) — corpo completo da resposta:
`{"success":true,"text":"{\"vertical\": \"Saúde pública\", \"description\": \"Contratação de
serviços de tecnologia da informação pela Secretaria Municipal de Saúde, com valor estimado de
R$ 500.000,00 e prazo de execução de 12 meses.\", \"deadline\": null, \"procurement_modality\":
\"Pregão Eletrônico\", \"procurement_subtype\": null}","input_tokens":599,"output_tokens":124,
"billed_cost_usd":0.003169}`. A rota efetivamente usada foi `generate-json` (o call site manda
`json: true`), não `generate-text` como a premissa inicial da tarefa supunha — mas o corpo
montado é o mesmo (`task_type` + `prompt`, sem campo nativo de provedor), então o argumento de
segurança (nenhum dialeto específico de provedor no corpo) se aplica igual. `TextoResultado`
(tipo de retorno de `generate-json`/`generate-text`) não devolve o par efetivamente usado — mesmo
risco residual já registrado na onda 2 para `briefing-reuniao` — mas a chamada concluída com
texto real, tokens reais e custo real cobrado é a prova de que ALGUM modelo respondeu sem que
este agente o tivesse enviado.

**Mudança de código:** removidas as duas linhas `provider: ENRICHMENT_PROVIDER` e
`model: ENRICHMENT_MODEL` da chamada a `gerarTextoViaGateway` em `opportunity-enrichment.ts:88`.
`task_type` continua indo. Nenhuma string vazia no lugar — `gerarTextoViaGateway` já tinha os
dois campos opcionais desde a onda 2, então não houve mudança de assinatura/tipo. `ENRICHMENT_
PROVIDER`/`ENRICHMENT_MODEL` continuam existindo e exportados: `activities.ts` ainda os usa para
gravar `provider`/`model` em `recordSystemAiRun` e na coluna `model` de
`opportunity_enrichment_suggestions` — mesmo risco residual de registro local desatualizado já
aceito nas ondas anteriores, fora do escopo desta onda (mudar isso seria mudar o que é gravado,
não o que é enviado).

**Prova de aceite:** a chamada real acima, direto contra `saasmanager-01` (instalação de
desenvolvimento), feita por um script de uso único
(`infra/temporal/scripts/_prova-p3-onda4.ts`, apagado depois de rodar, nunca comitado), mesma
disciplina das ondas 1-3: leu `apiKey`/`baseUrl` da mesma fonte que o produto usa em runtime
(banco + `.env`), sem este agente ler o valor da credencial em nenhum momento.
`agent-catalog-parity.spec.ts` (3 testes) e a suíte de `packages/ai-gateway` (9 testes) verdes;
`tsc --noEmit` limpo em `infra/temporal`. Não executada a suíte inteira, por mandato.

**O que não mudou, de propósito:** OCR de CNPJ (`cnpj-vision.ts`,
`vision-cnpj-extractor.ts`) e chat de agente (`agent-runtime.ts:1091`) continuam bloqueados pelas
mesmas razões medidas na onda 2/3 (corpo em dialeto fixo; `gpt-6-luna` exige `/v1/responses`). O
laço de fallback local (`model-catalog.ts:271-274`, `activities.ts:2063`) **não foi removido** —
ainda cobre `ocr-cnpj` e `qualidade-crm`, que continuam mandando o par; `docs/08-PENDENCIAS.md`
foi atualizado para refletir que agora são dois call sites nessa lista, não três.

**Das seis vias de IA do produto (contagem da onda 3), cinco convertidas; resta OCR de CNPJ**,
por medição (dialeto fixo), não por omissão. O chat de agente (`agent-runtime.ts:1091`),
categoria separada por ser tool-calling e não uma das seis vias de `generate-text`/`json`/
`transcribe`/`embed`, continua bloqueado pela mesma razão medida na onda 3 (`gpt-6-luna` exige
`/v1/responses`).

## Decisão do dono — pontuação de lead ganha tela: coluna + nota de limitação explícita, Fase 4 (K-E1+E3) (19/10/2026)

**Retoma a decisão de 13/10/2026 (seção acima)**, que entregou só o mecanismo
(`computeLeadScore()`) e deixou a tela **PROIBIDA** por mandato daquela rodada. Hoje o dono
aprovou o desenho da tela e pediu os dois itens que faltavam: a coluna de pontuação na lista de
leads e a declaração, na própria tela, da limitação medida do dado.

**O que foi implementado** (`production/apps/web/src/pages/leads/LeadsPage.tsx`,
`production/apps/web/src/api/leads.ts`): nova coluna "Pontuação" na lista de leads,
consumindo `score`/`scoreSeverity` que `GET /leads` já devolvia desde 13/10 — **nenhuma
mudança na API**. A coluna mostra o número, um selo "parcial" colorido pela severidade
(`quente`→verde, `neutro`→cinza, `frio`→vermelho, mesmo mapeamento de tom já usado em
`companies/ui.tsx`/`OpportunitiesPage.tsx` para risco de oportunidade) e um botão "i" que
abre um popover com a nota de limitação:

> "Só a origem do lead é mensurável hoje. Idade foi excluída (correlação 0,008)."

Texto fixo, não gerado a partir de `scoreFactors` — o dono decidiu a frase, não um resumo
dinâmico dos fatores. Popover local (`ScoreInfoPopover`), radix-ui direto, mesma anatomia do
`InfoPopover` de `pages/opportunities/` — **não importado de lá** (aquele componente é
deliberadamente local à pasta, por comentário do próprio arquivo); reimplementado em
`LeadsPage.tsx` seguindo a mesma técnica já usada no `Badge` local desta página (Fase 3, doc
VOCABULARIO-DE-CLASSES.md: duplicar por página, não promover a um pacote compartilhado).
`radix-ui` já era dependência direta de `apps/web` (adicionada para o `InfoPopover` de
oportunidades) — nenhuma dependência nova.

**Fora desta rodada, por mandato explícito**: nenhum peso de `LEAD_SCORE_WEIGHTS` mudou,
nenhum fator novo entrou, o botão "Analisar com IA" (`LeadDetailPage.tsx`, outra keytask)
não foi tocado, nenhuma tela de provedor/par de IA foi criada.

**Prova de determinismo:** duas chamadas seguidas a `GET /leads/:id` (via login real,
`DEV_USER_EMAIL`/`DEV_USER_PASSWORD` de `e2e/.env`, contra a API de `cmcrm-dev-01` já no
ar) para o mesmo lead devolveram o mesmo número — `score: 55, scoreSeverity: "neutro"` nas
duas consultas. Script de uso único, rodado dentro de `apps/api` para reusar o carregamento de
`.env` do próprio produto (sem este agente ler o valor de nenhuma credencial), apagado depois
de rodar, nunca comitado — mesma disciplina das ondas de P3. O lead criado para a prova
(`channelHandle: "prova-determinismo-f4@teste.local"`) ficou no tenant de desenvolvimento,
dado de teste reversível, não apagado (sem rota de exclusão de lead no contrato atual).

**Teste de paridade (`infra/temporal/test/agent-catalog-parity.spec.ts`) não roda**: mudança é
só de `apps/web`, não toca nenhum dos dois processos de deploy (`infra/temporal`/`apps/api`).
Suíte de área verde: `apps/web` (`pnpm test`, 27 arquivos/196 testes) e o unit de
`apps/api/test/unit/lead-score.spec.ts` (8 testes, inalterado). `tsc -b` limpo em
`apps/web`. Não executada a suíte inteira do repositório, por mandato. Achados pré-existentes
e não tocados: 1 aviso de lint `no-useless-assignment` e o arquivo solto
`infra/temporal/internal-ca.crt.bak.20261006`.

## Explicação da pontuação do lead sob demanda, com cache — Fase 4 (K-E2), 19/10/2026

**Entrega**: bloco "Por que esta pontuação?" na ficha do lead (`production/apps/web/src/pages/leads/LeadDetailPage.tsx`),
DISTINTO do botão "Analisar com IA" já existente (laço de ferramentas do agente `qualidade-crm`,
`runAgent`) — os dois convivem na mesma tela, em cartões separados, sem compartilhar estado nem
rótulo. O novo botão chama `POST /leads/:id/score-explanation`
(`production/apps/api/src/modules/leads/leads.controller.ts`/`leads.service.ts`), que:

1. Lê a linha do lead já com RLS/escopo de visibilidade (`selectDetail`) e recalcula
   `computeLeadScore()` (determinístico, já existia desde 13/10) para pegar `score`/`severity`/
   `scoreFactors` reais.
2. Procura cache em `ai_runs` (`agent_key = "sistema:explicacao-pontuacao-lead"`,
   `target_type = "lead"`, `target_id = <leadId>`, `status = "concluido"`) — **não** uma coluna
   nova em `leads`: reaproveitar o ledger que já existe evita qualquer migration (ver "Por que não
   há migration" abaixo). Se achar, devolve o texto gravado, `cached: true`, sem chamar o CMSaaS.
3. Se não achar, chama `gerarTextoViaGateway` (`generate-text`, `natureza: "sincrono"`) com
   `taskType: "sistema:explicacao-pontuacao-lead"` e **sem `provider`/`model`** — o par é resolvido
   pela curadoria do CMSaaS a partir de (instalação, task_type), premissa de projeto do dono
   (18-19/10/2026): a escolha de provedor não existe no CMCRM. O prompt
   (`buildScoreExplanationPrompt`) é montado só a partir dos `scoreFactors` reais devolvidos por
   `computeLeadScore()` — nunca inventa um fator que não esteja na lista, nunca menciona modelo/
   provedor/custo, só fala do lead.
4. Em sucesso, grava UMA linha em `ai_runs` (status `concluido`, `output: {explanation}`) — é essa
   linha que vira o cache do próximo clique/abertura. **Em falha, nenhuma linha é gravada** — o
   desenho do dono proíbe cache de erro, e o próximo clique tenta de novo.

**Catálogo** (`infra/temporal/src/platform/catalogo-de-tarefas.ts`): nova chave
`sistema:explicacao-pontuacao-lead`, capability `text`, 16ª entrada (era 15 desde a ADR 0015).
Só um lado precisava mudar — `catalogoDeTarefasDeIa()` só existe em `infra/temporal`, o heartbeat
a envia ao CMSaaS (`heartbeat-payload.ts`); não há cópia em `apps/api` para esta lista (diferente
do catálogo de AGENTES, que é duplicado de propósito entre os dois processos e por isso tem teste
de paridade). `agent-catalog-parity.spec.ts` continua verde porque não testa `sistema:*` — só os
9 agentes de chat.

**Por que não há migration**: a primeira versão desta entrega adicionava duas colunas a `leads`
(`score_explanation`/`score_explanation_generated_at`) com a migration `0091`. Foi revertida —
aplicar essa migration no banco de desenvolvimento seria "migrar banco", fora do que este agente
pode fazer no host (`cmcrm-dev-01`) por mandato do dono. Reaproveitar `ai_runs` (que já existe,
já tem `target_type`/`target_id`/`output`/RLS por organização desde a migration `0012`) resolve o
mesmo problema sem precisar de nenhuma mudança de schema — e é o MESMO padrão que
`cnpj-enrichment.service.ts` já usa para o job assíncrono de OCR.

**Armadilha evitada**: o botão "Analisar com IA" (`agent-runtime.ts`, laço de `tools`) não foi
tocado — nem renomeado, nem movido. A nova chamada vai por `generate-text`, caminho de
faturamento diferente no CMSaaS; reaproveitar o laço de ferramentas quebraria a cobrança deste
bloco, exatamente o risco nomeado no plano da fase.

**Prova real (sem o agente ler nenhuma credencial)** — mesma disciplina das ondas de P3: script de
uso único (`apps/api/_prova-k-e2-direct.ts`, apagado depois de rodar, nunca comitado), executado
com o MESMO `NODE_EXTRA_CA_CERTS`/`.env` que o processo real da API usa, contra o tenant real de
desenvolvimento (`30c1dade-538f-4626-91b1-9abe9b51f5c9`, o mesmo medido na pontuação de 13/10) e o
lead real "Lucas Rocha":

- **Fase A (chamada real, sem par ainda)**: `gerarTextoViaGateway` contra `saasmanager-01` de
  verdade devolveu `{"ok":false,"codigo":"pair_unresolved","httpStatus":400,"motivo":"A IA está
  indisponível para esta tarefa (nenhum modelo foi configurado ainda para esta instalação). Tente
  novamente mais tarde."}` — a mensagem crua do CMSaaS confirmava "nenhum par definido para a
  tarefa sistema:explicacao-pontuacao-lead", exatamente o estado previsto (tarefa nova, curadoria
  ainda não gravou o par). A primeira execução deste teste caiu em `codigo: "network"` por dois
  problemas do SCRIPT, não do produto — faltava `NODE_EXTRA_CA_CERTS` (TLS com a CA interna) e
  faltava recompilar `packages/ai-gateway/dist` depois de editar `src/gateway.ts` (o pacote só é
  consumido compilado, "Cada consumidor importa o dist/ compilado" no próprio `package.json`);
  corrigidos os dois, a chamada chegou de verdade ao CMSaaS. Cache antes e depois: 0 — nenhuma
  linha foi gravada no erro.
- **Fase B (cache não repete a chamada)**: 1 linha semeada manualmente em `ai_runs` (simulando uma
  geração bem-sucedida futura, já que o par ainda não existe para gerar uma de verdade); duas
  leituras seguidas devolveram `cached: true` com o mesmo texto, sem nenhuma chamada nova ao
  gateway (nenhum log de "cache miss" nas duas); contagem de linhas ficou em 1 antes e depois das
  duas tentativas. Linha de semente removida ao final — nenhum dado de teste ficou no tenant.

**O que falta, e não depende deste agente**: a curadoria do CMSaaS ainda não gravou um par
(provider, model) para `sistema:explicacao-pontuacao-lead` — contrato paralelo, de quem administra
o CMSaaS, não deste código. Até lá, todo clique real do botão devolve o estado de indisponibilidade
acima, nunca uma explicação inventada, nunca stack. Registrado em `docs/08-PENDENCIAS.md`.

**Não verificado em navegador**: login real E2E (`DEV_USER_EMAIL`/`DEV_USER_PASSWORD` de
`e2e/.env`) voltou 401 "e-mail ou senha inválidos" — credencial pré-existente, parada desde
18/09/2026 por timestamp do arquivo, não tocada por mandato ("não mexer em credencial de produto
já existente"). A prova acima cobre a lógica de ponta a ponta (chamada real ao CMSaaS, cache real
em `ai_runs`) sem precisar da sessão HTTP; falta só o clique visual na tela, bloqueado por essa
credencial — recomendação para o dono, não commit.

**Suíte de área**: `infra/temporal` (`catalogo-de-tarefas.spec.ts` + `agent-catalog-parity.spec.ts`,
7 testes) verde; `packages/ai-gateway` (9 testes) verde depois do rebuild; `apps/api`
(`test/unit/lead-score.spec.ts`, 8 testes, inalterado) verde; `apps/api/test/migrations/migrate-lifecycle.spec.ts`
verde (confirmou que a migration `0091` revertida não deixou rastro — suíte continua em 90);
`apps/web` (`pnpm test`, 27 arquivos/196 testes, mesmo número do K-E1) verde. `tsc --noEmit` limpo
em `apps/api` e `apps/web`. ESLint limpo nos arquivos tocados. Não executada a suíte inteira do
repositório, por mandato. Achados pré-existentes e não tocados: 1 aviso de lint
`no-useless-assignment`, 1 aviso `sonarjs/no-nested-conditional` (ternário de conversão da ficha do
lead, já existia antes desta entrega) e o arquivo solto `infra/temporal/internal-ca.crt.bak.20261006`.

---

**19/10/2026 (Fase 4 do fechamento pos-vistoria, tarefa K-V3 - correcao de item 2 da onda 3 acima):**

Medicao de hoje separou o que a entrada de 18/10/2026 ("Item 2") tratava como um bloco so.
`PROVIDER_FALLBACK_ORDER`/`providerChain` (`model-catalog.ts:271-274`) nunca teve um unico
chamador em todo o repositorio: `grep -rn 'providerChain' --include='*.ts' .` (fora
`node_modules`) so encontrava a propria definicao, e `PROVIDER_FALLBACK_ORDER` so era lido
dentro de `providerChain`. Nao era parte do laco de resiliencia que o item 2 discutia - era
codigo morto, escrito e nunca ligado a ele. **Removido** (12 linhas: o comentario, a constante e
a funcao).

O laco real - `AI_PROVIDERS` (`activities.ts:2031`) e o `for (const tentativa of AI_PROVIDERS)`
que o percorre (`activities.ts:2090`, antes referenciado como `:2063`; a linha moveu por edicoes
anteriores nao relacionadas) - **nao foi tocado**. Continua sendo ele, sozinho, a resiliencia de
`ocr-cnpj`, `qualidade-crm` e do chat de agente enquanto o retry de P4 nao cobrir par explicito
(mesmo impedimento registrado na onda 3, `docs/08-PENDENCIAS.md`). A decisao de 18/10 de nao
remover o laco continua de pe - ela nunca dependia de `providerChain` existir.

**Prova:** grep por `providerChain` e `PROVIDER_FALLBACK_ORDER` em todo `*.ts` (fora
`node_modules`) vazio depois da remocao; `tsc --noEmit` limpo em `infra/temporal`;
`agent-catalog-parity.spec.ts` (suite de area, nao a inteira - dois processos de deploy
independentes, worker do Temporal e `apps/api`, sem modulos compartilhados) verde, 3 testes.
`git diff --stat`: um arquivo, `model-catalog.ts`, 12 linhas removidas, nada mais.

Achados pre-existentes e nao tocados, por mandato: 1 aviso de lint `no-useless-assignment` e o
arquivo solto `infra/temporal/internal-ca.crt.bak.20261006`.

## Fase 5 do fechamento pós-vistoria — P5-R2, as 3 pendências pequenas herdadas — 19/10/2026

**Item 1 — lint `no-useless-assignment`: contrato dizia "1 ocorrência pré-existente", medição
achou 4.** `npx eslint .` (escopo completo do workspace, não só `pnpm lint` — que roda só
`eslint apps/api apps/web packages` e por isso nunca viu nenhuma das quatro) encontra 4 erros
reais da regra, todas em `infra/temporal`, nenhuma em `apps/api`/`apps/web`/`packages` (onde
`pnpm lint` roda hoje limpo, 0 erros, 219 avisos): `src/ai/agent-runtime.ts:1202`,
`src/documents/opportunity-enrichment.ts:99`, `src/presales/port-client.ts:83`,
`src/workflows.ts:848`. `git log -L` em cada linha confirma que as 4 são antigas, não
regressão de hoje nem de nenhuma tarefa paralela desta fase: `11bba3e` (09/08/2026),
`cc31bc0` (23/09/2026) e `9d8548c` (27/08/2026, as duas últimas). Uma delas
(`agent-runtime.ts`) está no arquivo explicitamente vetado a este contrato ("outra tarefa
desta fase é dona"). Por mandato explícito do contrato ("se a medição contradisser qualquer
parágrafo, pare e devolva"), **nenhuma das 4 foi tocada** — nem as 3 fora do arquivo vetado,
para não decidir sozinho qual delas é "a" ocorrência que o contrato tinha em mente. Fica como
achado medido, não como conserto: devolvido ao dono/`agent-master` decidir se quer as 3
(exceto `agent-runtime.ts`) corrigidas numa tarefa própria, e se o `pnpm lint` da raiz deveria
cobrir `infra/temporal` (hoje não cobre, por isso o achado nunca apareceu em nenhuma Fase
anterior que só rodou o script padrão).

**Item 2 — `infra/temporal/internal-ca.crt.bak.20261006` (arquivo solto, não versionado,
backup da rotação de CA de 06/10/2026): removido.** `grep -rn "internal-ca.crt.bak"
--include=* . --exclude-dir=node_modules` só encontra prosa em `docs/05-DECISOES.md` e
`docs/08-PENDENCIAS.md` — nenhum código, `.env`, compose ou script lê o arquivo. Confirmado
nominalmente que o worker aponta para `internal-ca.crt` (sem `.bak`): `infra/temporal/.env`
(`NODE_EXTRA_CA_CERTS=.../internal-ca.crt`) e o script `worker` do `package.json`
(`NODE_EXTRA_CA_CERTS=./internal-ca.crt tsx src/worker.ts`). `lsof` confirmou nenhum processo
com o arquivo aberto antes da remoção. Por ter mexido sob `infra/temporal/`, o worker foi
reiniciado por inteiro (PID antigo 1965095/1965096/1965112 morto por PID, nunca por
`pkill -f`; novo grupo 2092676/2092677/2092693 no ar) e o efeito provado no destino, não no
repositório: contagem de processos do host antes/depois igual (116→117, a diferença é o
processo novo), log `/home/sakae/logs/dev-worker.log` mostra `Worker state changed →
RUNNING` e `worker pronto, aguardando tasks` depois do restart, sem nenhum erro de CA/TLS.

**Item 3 — login do e2e em 401: eram DOIS problemas, não um, e os dois foram corrigidos.**
(a) `e2e/.env` → `CMCRM_API_URL_BASE` apontava para `https://192.168.3.197:3000/api` — um IP
que hoje não serve a API (conexão recusada; `192.168.3.197` responde a `ping`, mas não é mais
este host). A API real está em `https://192.168.3.110:3000/api` (confirmado: `ss -ltn` mostra
`0.0.0.0:3000` em escuta, `/api/health` responde 200 por HTTPS neste host — o mesmo IP já
presente em `WEB_ORIGIN` de `apps/api/.env`). Corrigido o host na variável. (b) A senha de
teste (`DEV_USER_PASSWORD`) não batia mais com o `password_hash` gravado (`password_changed_at`
em 17/09/2026, antes da própria data que o achado da Fase 4 registrou como "parada desde
18/09"). **Trocada só a senha da conta de TESTE do e2e** — nunca `cmcrm_app` (role do Postgres,
não tocada, não rotacionada) nem nenhuma credencial de produção — pelo MESMO caminho de escrita
que o produto usa (`withTenant()`, não `withAuth()`: a primeira tentativa de conserto usou
`withAuth()` por engano, que é SÓ-SELECT por desenho — RLS aceitou a query e devolveu 0 linhas
atualizadas, em silêncio, sem erro; `password_changed_at` continuava com a data antiga depois,
achado medido na própria verificação, não presumido), com senha gerada aleatoriamente por este
agente e nunca lida ou digitada por ele — script descartável em
`apps/api/_fix-e2e-login2.ts`, apagado depois de rodar, nunca comitado, mesma disciplina das
ondas de P3/P4. Linha de histórico gravada em `password_history` e podada ao limite da política
da organização, mesmo comportamento de `AuthService.definirSenha`. **Prova pelo CORPO, não só
pelo código**: `POST /auth/login` contra a API real, com o `e2e/.env` corrigido, devolveu
`HTTP/1.1 200 OK` e corpo com `{accessToken, expiresIn: 900, mustChangePassword: false,
refreshToken, user: {email, id, name, organizationId, role}}` — sessão real, emitida de
verdade, não suposta. Conta: `ea1f527f-4fcf-4182-9efd-67498b9fb557`, organização
`1dbdf52d-558f-4f77-91d3-d9a6eb0fd9e3` (a mesma conta de referência da suíte desde a F5 do doc
17). Nem `e2e/.env` nem o `password_hash` são rastreados pelo git (`.env` fora do
versionamento, `password_hash` é dado, não código) — esta entrega não tem `git diff` de
produto para os itens 2 e 3, só a remoção do arquivo solto (que também não estava versionado) e
este registro de decisão.

## Fase 5 do fechamento pós-vistoria — P5-R3, última pendência (lint `no-useless-assignment`) fechada — 19/10/2026

As 4 ocorrências medidas em P5-R2 (`src/ai/agent-runtime.ts:1202`,
`src/documents/opportunity-enrichment.ts:99`, `src/presales/port-client.ts:83`,
`src/workflows.ts:848`, todas em `infra/temporal`) foram lidas uma a uma antes de qualquer
edição — eram o MESMO padrão nas 4: uma variável recebe um valor inicial (`= null`, `= {}`) e,
logo em seguida, um `try { x = A } catch { x = B }` reatribui `x` nos DOIS ramos antes do
primeiro uso real (sempre um `return`/`push` depois do bloco). O valor inicial nunca é lido por
caminho nenhum — é atribuição morta de verdade, não uma guarda de legibilidade disfarçada. A
regra estava certa nas 4; não havia comportamento a preservar por trás do inicializador. Conserto
aplicado: remover o inicializador (`let x: T | null;` / `let x: Record<string, unknown>;`),
deixando a análise de atribuição definitiva do próprio TypeScript confirmar que os dois ramos do
try/catch cobrem todo caminho até o uso — nenhuma supressão, nenhuma mudança de comportamento.

O veto a `agent-runtime.ts` (aberto em P5-R2, "outra tarefa desta fase é dona do arquivo") foi
levantado pelo dono para esta tarefa: a conversão do chat de agente para conversa multi-turno
foi medida e não entra nesta obra (exige o proxy ganhar suporte a conversa multi-turno — outro
escopo), então nenhuma tarefa concorrente toca o arquivo.

**Prova**: `tsc --noEmit` limpo em `infra/temporal` (0 erros). `npx eslint infra/temporal`
depois do conserto: 0 ocorrências de `no-useless-assignment` (restam 84 problemas
pré-existentes e fora de escopo — complexidade cognitiva, template literal aninhado,
`sonarjs/pseudo-random`, `@typescript-eslint/no-explicit-any` — nenhum deles tocado, nenhum novo
introduzido pelo conserto). Testes da ÁREA dos 4 arquivos (não a suite inteira, já rodada nesta
obra): `agent-runtime.spec.ts`, `ai-runtime-fase2.spec.ts`,
`ai-agent-run-workflow-failure.spec.ts`, `sla-sweep-workflow.spec.ts`,
`agent-catalog-parity.spec.ts` — 5 arquivos, 20 testes, todos verdes. Não existe teste dedicado
para `opportunity-enrichment.ts` nem `port-client.ts` hoje (medido por `grep -rl` em `test/`,
nenhum resultado) — achado registrado aqui, fora do mandato desta tarefa criar teste novo que
não foi pedido.

**Reinício do worker, por mexer sob `infra/temporal/src/`** (sem `tsx watch`, ao contrário de
`apps/api`): identificado o grupo de processos do worker em execução pelo RECURSO, não por
`pkill -f` — `cwd` do processo raiz (`/home/sakae/projects/cmcrm/production`) e seus
descritores de saída apontando para `/home/sakae/logs/dev-worker.log` confirmaram que PGID
2092647 (7 processos, raiz `pnpm temporal:worker` desde 10:13:41) era o worker deste repositório
e não outro processo de outro lead na mesma máquina. Terminado com `kill -TERM -2092647` (grupo
inteiro, nunca `pkill -f` por linha de comando); log mostrou `Worker state changed → DRAINING →
DRAINED → STOPPED` antes do processo cair, encerramento gracioso confirmado, não um corte a
seco. Novo worker subido com `nohup pnpm temporal:worker >> /home/sakae/logs/dev-worker.log 2>&1
& disown` a partir da raiz do repositório (`production/`). Grupo novo: PGID 2123584, 8
processos. Prova no DESTINO: `/home/sakae/logs/dev-worker.log` mostra bundle de workflow
recompilado (inclui `workflows.ts` com o conserto), `Worker state changed → RUNNING` às
10:46:27Z e `worker pronto, aguardando tasks` logo depois, sem nenhum erro de bundling ou de
conexão.

**Sem hardening por conta própria**: o laço de `AI_PROVIDERS` em `activities.ts:2031/2090` não
foi tocado (fora do escopo dos 2 itens e explicitamente protegido pelo contrato). Nenhuma das 4
ocorrências exigiu mudança de comportamento para o lint passar — não houve necessidade de
supressão com motivo escrito em nenhuma das 4.

Com isto, a Fase 5 (P5) do fechamento pós-vistoria do lado CMCRM não tem mais pendência aberta
desta frente.

## Fase 5 do fechamento pós-vistoria — P5-2A, última conversão de via, retomada e fechada (19/10/2026)

**Por que esta tarefa voltou**: a onda 2 do P3 (seção acima, "chat de visão") tinha ficado
**bloqueada por medição**, não por falta de tentativa — a curadoria resolve
`anthropic/claude-sonnet-5-5` para `sistema:ocr-cnpj`, mas o corpo que `cnpj-vision.ts` e
`vision-cnpj-extractor.ts` montavam era o dialeto NATIVO da OpenAI (`image_url` +
`response_format: json_schema` `strict: true`), e a rota `chat` transporta esse corpo sem
tradução — contra a Anthropic isso dava HTTP 502. Horas antes desta entrega, uma tentativa real
mediu e confirmou o mesmo bloqueio (3 de 3 falhas, `tool_choice: type "tool" and "any" are not
supported for this model`) e parou antes de editar arquivo de produção — corretamente: o defeito
era do CMSaaS. **O CMSaaS mediu os 5 modelos Anthropic do catálogo e corrigiu**: `generate-json`
deixou de montar a chamada com `tool_choice` forçado e passou a usar Structured Outputs nativo
(`output_config.format: {type:"json_schema", schema}`), que os 5 aceitam. Confirmado pelo corpo
de `/api/ready` servindo o commit `eab0b34`.

**Mudança em `packages/ai-gateway/src/gateway.ts`**: `gerarTextoViaGateway` ganhou um campo
opcional `schema?: {name, schema, strict?}`, forwardado no corpo só quando presente — mesmo
padrão já usado para `provider`/`model` opcionais nas ondas 1/2 do P3. Sem essa adição não havia
como os dois call sites pedirem um schema estrito por `generate-json`; nenhuma outra função do
pacote foi tocada. Teste novo em `gateway.spec.ts` prova o forward condicional (schema presente
vai; ausente não aparece no corpo). 10 testes da suíte, todos verdes. `dist/` reconstruído
(`pnpm build`) para os consumidores locais — gitignored, não entra no commit.

**Os dois call sites convertidos**, mesmo formato nos dois:
`infra/temporal/src/ai/cnpj-vision.ts:40` e
`apps/api/src/modules/cnpj-enrichment/vision-cnpj-extractor.ts:22`. Deixam de montar
`messages`/`image_url`/`response_format` (dialeto OpenAI) e de mandar `provider`/`model` —
passam a mandar `prompt` (texto puro) + `files: [{mimeType, base64Data}]` + o `schema` novo, via
`gerarTextoViaGateway(..., {json: true, files, schema})`. A resposta deixa de precisar de
unwrapping por provedor (`provider_response.choices[0].message.content`): `resultado.dados.text`
já é a string JSON, agnóstica de quem respondeu. `OPENAI_VISION_MODEL` (`vision-cnpj-extractor.ts`)
foi removida — não tinha outro uso, mesmo padrão de `MODELO_DA_FICHA` na onda 2.

**Risco residual, não corrigido nesta tarefa (mesmo já aceito em `briefing.ts` e
`opportunity-enrichment.ts`)**: o campo `model` devolvido por `CnpjVisionResult`
(`cnpj-vision.ts`, usado para bookkeeping em `ai_runs`) continua vindo do catálogo local
(`resolveModelSpec("openai", "extracao")`), não do par que de fato atendeu a chamada —
`generate-json` não devolve isso. Se a curadoria trocar o par para `sistema:ocr-cnpj`, o registro
local passa a dizer "openai"/"gpt-4o-mini" mesmo quando quem respondeu foi outro provedor.
Corrigir exigiria o proxy devolver o par usado no corpo — fora do escopo desta tarefa.

**Prova real, contra `saasmanager-01` (instalação `cmcrm-dev-01 (dev)`), com o cartão de CNPJ
real `e2e/fixtures/cartao-cnpj-seara.pdf` (convertido para PNG via `pdftoppm`)**, por script de
uso único em cada pacote (`apps/api/scripts/_prova-p52a-api.ts`,
`infra/temporal/scripts/_prova-p52a-temporal.ts`, os dois apagados depois de rodar, nunca
comitados — mesmo padrão da onda 2):

- via `infra/temporal` (worker, assíncrono): `{"cnpj":"02.914.460/0001-50","model":"gpt-4o-mini","usage":{"inputTokens":5079,"outputTokens":22,"cachedInputTokens":0,"costUsd":0.013491}}`
- via `apps/api` (wizard de Setup, síncrono): `{"cnpj":"02.914.460/0001-50"}`

Os dois concordam no CNPJ real do documento. HTTP 200 nos dois, custo real cobrado na primeira
chamada (a segunda não expõe `billed_cost_usd` no retorno de `extractCnpjFromImage` desta via,
por desenho — só o CNPJ sai para o wizard).

**Reinício do worker, por mexer sob `infra/temporal/src/`** (sem `tsx watch`): grupo antigo
identificado pelo RECURSO (cwd + saída em `/home/sakae/logs/dev-worker.log`), PGID 2123584 (5
processos). Terminado com `kill -TERM -- -2123584` (grupo inteiro). Novo worker subido com
`nohup pnpm temporal:worker >> /home/sakae/logs/dev-worker.log 2>&1 & disown`: PGID 2146957 (3
processos). Log confirma bundle recompilado, `Worker state changed → RUNNING` e `worker pronto,
aguardando tasks`, sem erro.

**Verificação**: `tsc --noEmit` limpo em `apps/api` e `infra/temporal`. `npx eslint` nos dois
arquivos convertidos: 0 ocorrências. Testes da ÁREA: `packages/ai-gateway` (10 testes, 1 novo),
`apps/api/test/unit/vision-cnpj-extractor.spec.ts` (atualizado para o novo contrato, 4 testes),
`infra/temporal/test/agent-catalog-parity.spec.ts` (3 testes) — todos verdes. Não existe teste
dedicado para `cnpj-vision.ts` (worker) hoje — achado registrado, não criado por não ter sido
pedido (fora do escopo de 3 itens desta tarefa).

**Sem hardening por conta própria**: `agent-runtime.ts` e o laço de `AI_PROVIDERS` em
`activities.ts:2031/2090` não foram tocados — protegidos pelo contrato desta tarefa, mesma
decisão do dono já registrada nas ondas anteriores (o chat de agente exige o proxy ganhar
conversa multi-turno com tool_result, fora de escopo).

Com isto, a última via de escolha de provedor/modelo hardcoded identificada no fechamento
pós-vistoria (P3/P5) está convertida. Não há pendência conhecida restante desta frente.


## Fase 5 do fechamento pós-vistoria — P5-2A, item D1, `ai_runs.provider`/`.model` passam a `null` em `sistema:ocr-cnpj` (19/10/2026)

**O que motivou**: a entrada anterior deste documento (P5-2A, 19/10/2026) já tinha registrado o
risco como conhecido e deliberadamente não corrigido — o `model` que `cnpj-vision.ts` devolvia
para bookkeeping em `ai_runs` vinha do catálogo local (`resolveModelSpec("openai", "extracao")`),
não do par que de fato atendeu a chamada depois da conversão para `generate-json`. O risco deixou
de ser hipotético: medido no banco do CMSaaS, `ai_proxy_usage_logs` já tem 3 chamadas de
`sistema:ocr-cnpj` como `anthropic|claude-sonnet-5-5`, enquanto `ai_runs` continuava gravando
`provider:"openai"` fixo e um `model` que nunca foi o par real. **Perguntado o que fazer, o dono
decidiu GRAVAR NULO** — recusou expor o par real na resposta do proxy para não pôr o provedor
numa tela do produto, decorrência direta da ordem permanente "o produto não mostra o provedor em
uso; provedor é detalhe de infraestrutura, como o host".

**O que mudou, só em `infra/temporal` (o caminho de `apps/api`/`vision-cnpj-extractor.ts`, wizard
de Setup sem tenant, nunca escreveu em `ai_runs` e já não devolvia `model` — nada a fazer lá):**

- `infra/temporal/src/ai/cnpj-vision.ts`: `extractCnpjFromImage` deixou de chamar
  `resolveModelSpec` e de devolver `model` em `CnpjVisionResult`. `resolveModelSpec` continua
  existindo em `model-catalog.ts` — `briefing.ts`, `opportunity-enrichment.ts`, `agent-runtime.ts`
  e os testes de `ai-runtime-fase2.spec.ts` ainda chamam, não foi removido do catálogo.
- `infra/temporal/src/activities.ts`: `ExtractCnpjFromImageResult` perdeu o campo `model`;
  `extractCnpjFromImageActivity` não propaga mais o que não existe. `finishCnpjOcrRunActivity`
  passa a gravar `provider: null, model: null` explicitamente (antes: `"openai"` fixo e
  `input.extraction.model`) — `FinishRunPatch.provider`/`.model` (interno, usado só por
  `finishAiRun`) ganharam `| null` no tipo para permitir a gravação explícita do nulo (os outros
  chamadores — agente, briefing, transcrição, embeddings — continuam mandando string, não
  afetados). `pricing_source: "catalog"` **não foi tocado** — fora do escopo dos 2 itens pedidos;
  fica como recomendação (ver abaixo), não como pendência.

**Os consumidores já sabiam lidar com nulo, por desenho anterior**: a migration 0039
(`packages/db/migrations/0039_ai_model_selection_and_cost.ts`) já documentava, em 06/10 (data da
migration), que "execuções antigas continuam com `provider`/`model` nulos, que a UI [trata]" —
isto é, qualquer execução anterior à Fase 2 já grava nulo nesses campos, e os dois consumidores já
foram construídos para esse caso, não só para `ocr-cnpj`:
- `apps/api/src/modules/ai-runs/ai-runs.service.ts` apenas seleciona a coluna (`ai_runs.provider`,
  `ai_runs.model`) e devolve — sem transformação, sem acesso que quebre com `null`.
- `apps/api/src/modules/billing/ai-billing-card.service.ts`: `AiBillingBreakdownRow.provider`/
  `.model` já eram tipados `string | null`; a chave do agrupamento já usa `row.provider ?? ""`; já
  existe a nota condicional `if (breakdown.some((row) => row.provider === null))` que adiciona o
  aviso "execuções anteriores à Fase 2 não registram provedor/modelo — aparecem como não
  registrado, nunca com um provedor presumido". Nenhuma linha dos dois arquivos precisou mudar.

**Prova real**, contra `cmcrm-dev-01`, organização de dev `30c1dade-538f-4626-91b1-9abe9b51f5c9`,
com o mesmo cartão de CNPJ real usado na entrega anterior (`e2e/fixtures/cartao-cnpj-seara.pdf`,
convertido para PNG via `pdftoppm`), pela via HTTP completa (não script direto): sessão de teste
emitida com `SessionTokenService` (mesmo formato de claims do login real, para um usuário
`org_admin` já existente — nenhuma senha nem credencial foi criada ou alterada), upload real em
`POST /api/cnpj-enrichment/extract` (HTTPS dev, `API_DEV_HTTPS=true`), job assíncrono no Temporal
(worker reiniciado antes — ver abaixo), poll em `GET /api/cnpj-enrichment/extract/:runId`:

- Job concluído (`runId 40d92786-6950-4cae-9618-b0c4ed72beef`): `"status":"concluido"`,
  `"cnpj":"02914460000150"` — mesmo CNPJ real do cartão, enriquecimento BrasilAPI junto
  (`SEARA ALIMENTOS LTDA`).
- Linha de `ai_runs` (consulta direta, `packages/db`): `provider: null`, `model: null`,
  `cost_usd: "0.013491"` (custo real cobrado, não descartado), `tokens_input: 5079`,
  `tokens_output: 22`, `status: "concluido"`.
- Tela de governança (`GET /api/ai-runs/:id`, o mesmo endpoint que `/app/admin/ai/runs` consome):
  HTTP 200, corpo com `"provider":null,"model":null"` — JSON `null`, nunca a string `"undefined"`,
  nenhum erro.
- Card de billing (`GET /api/billing/ai-card`): HTTP 200; `breakdown` tem a entrada
  `{"provider":null,"model":null,"pricingSource":"catalog","runCount":1,"costUsd":0.013491,...}`
  e o custo aparece corretamente somado em `ownKeyEstimated.systemCostUsd` (0.013491) e em
  `totalCostUsd` — confirma que o custo nunca dependeu de `provider`/`model` (vem de
  `billed_cost_usd`/`custoCobradoUsd`, devolvido pelo proxy).

**Reinício do worker, por mexer em `infra/temporal/src/`** (sem `tsx watch`, não recarrega):
grupo antigo identificado pelo RECURSO (cwd + saída em `/home/sakae/logs/dev-worker.log`), PGID
2146957 (7 processos). Terminado com `kill -TERM -- -2146957` (grupo inteiro, não `pkill -f`).
Novo worker: `nohup pnpm temporal:worker >> /home/sakae/logs/dev-worker.log 2>&1 & disown`, PGID
2265647 (6 processos). Log confirma bundle recompilado, `Worker state changed → RUNNING` e
`worker pronto, aguardando tasks`, sem erro — e processou o job real do CNPJ acima.

**Testes da área**: `infra/temporal` — `pnpm typecheck` limpo, `pnpm test` 114 passed / 2 skipped
(nenhum teste dedicado a `cnpj-vision.ts`/`finishCnpjOcrRunActivity` existe hoje — mesmo achado já
registrado na entrega anterior, não criado por não ter sido pedido). `apps/api` — `pnpm typecheck`
limpo, `vision-cnpj-extractor.spec.ts` (caminho do wizard, não tocado) 4 testes, todos verdes.

**Sem hardening por conta própria, fora dos 2 itens pedidos — fica como recomendação**:
`pricing_source: "catalog"` em `finishCnpjOcrRunActivity` já era uma simplificação antes desta
tarefa (o custo real vem do proxy, não de preço de catálogo) e continua assim — não foi pedido
corrigir, e corrigir isso teria exigido decidir um terceiro valor (`"proxy"`? `"billed"`?) fora do
contrato de hoje. Mesmo padrão de "detalhe de infraestrutura" poderia um dia se aplicar a
`briefing.ts`/`opportunity-enrichment.ts` (que ainda gravam par fixo, risco já aceito na entrega
anterior) — não reaberto aqui por decisão explícita do dono ("Nao reabra").

Com isto, o item D1 do fechamento pós-vistoria (Fase 5) está encerrado.

## ETAPA 3D (doc 20) — laço `AI_PROVIDERS` removido; o bloqueio da ETAPA 3C caiu por medição, não por prova provocada (20/10/2026)

A ETAPA 3C (ver entrada acima/`07-PROVA.md`) tinha deixado o laço `AI_PROVIDERS`
(`activities.ts:2036-2095`) intacto de propósito: a regra da missão exigia prova de resiliência
em estado PROVOCADO (derrubar o provedor primário de um agente real e mostrar o fallback
curado no CMSaaS respondendo), e essa prova é estruturalmente impossível para este agente —
exigiria tocar credencial de produto já existente (`InstallationAiProviderCredential`, CMSaaS),
proibido por mandato.

Esta fase mudou a pergunta, não a regra: medição no código, antes de qualquer edição, mostrou
que **não havia resiliência para provar**. Desde a conversão para `generate-text` (ETAPA 3C),
`callModel` manda só `{taskType, messages, tools}` ao ai-proxy — `provider` nunca chega à
chamada real, só rotulava `ai_runs.provider`/`model` via `resolveModelSpec`. As duas
"tentativas" do laço faziam a MESMA requisição ao CMSaaS. A prova continua impossível; deixou de
ser necessária, porque o que ela provaria (resiliência por troca de provedor) já não existia
desde a fase anterior.

**Achado de segurança/cobrança, medido, não hipotético**: um erro DEFINITIVO a meio do loop de
passos de `runAgentToolLoop` — com passos anteriores já faturados em `costTotal` — reenviava a
conversa inteira do zero na "próxima tentativa", faturando de novo o que a primeira já tinha
pago. Caminho de código real, não cenário construído para esta entrega.

**Conserto** (`activities.ts`, commit `a8e2d54`): removidos `AI_PROVIDERS`, `provider =
AI_PROVIDERS[0]` e o `for`; uma única chamada a `runAgentToolLoop`/`runAgentDryRun`.
`commonPatch.provider`/`.model` passam a gravar `null`, mesma decisão já tomada neste mesmo dia
para `sistema:ocr-cnpj` (entrada P5-2A acima): quem escolhe o par é o CMSaaS, `null` é o valor
honesto, os consumidores (`ai-runs.service.ts`, `ai-billing-card.service.ts`) já são null-safe
desde a migration 0039. `PROVIDER_VERIFICATION.anthropic` **não** foi marcado como verificado —
a remoção do laço não é a verificação formal que esse flag exige.

**Prova pelo worker REINICIADO, não por script solto**: `kill -TERM` ao PGID do grupo antigo
(nunca `pkill -f`), novo grupo subido do mesmo jeito que a entrega P5-2A documentou, e uma
execução real de agente via `POST /ai/agents/analise-ia/run` (HTTPS, `:3000`) concluindo com
`ai_runs.provider`/`model` nulos e `cost_usd`/`pricing_source: "proxy"` vindos do CMSaaS — ver
`07-PROVA.md`. `tsc --noEmit` limpo; `agent-runtime.spec.ts`, `ai-runtime-fase2.spec.ts`,
`ai-agent-run-workflow-failure.spec.ts`, `agent-catalog-parity.spec.ts` — 16 testes verdes.

**Sem hardening por conta própria**: nada tocado em `agent-runtime.ts` além do necessário para a
assinatura continuar aceitando o literal inerte; `organizations.ai_model_overrides`/observabili-
dade de cache/atribuição aproximada continuam como pendência registrada em `08-PENDENCIAS.md`,
não reabertos nesta entrega.

## MANUT-20261022 Onda 4 — `hardware_samples_hourly`: 4 colunas voltam a ser `double precision`, laço do rollup isolado por bucket

Defeito mapeado em análise prévia do mesmo dia (`/tmp/analise-20261022-CMCRM.md`, não versionado
— é rascunho de investigação): `cpu_load_percent` já era `double precision` desde a migration
0085, mas `memory_used_mb`/`total_memory_mb`/`disk_used_mb`/`disk_total_mb` ficaram `integer` por
cópia direta de `hardware_samples` (a amostra bruta, 1/minuto, onde esses 4 campos SÃO inteiros
de verdade). Em `hardware_samples_hourly` eles guardam a MÉDIA de N amostras
(`mediaDeHardware()`, `activities.ts`) — grandeza contínua, não amostra — e `Math.round(x*100)/100`
já tratava o resultado como decimal; só o tipo da coluna divergia. Toda vez que a média de uma
hora não caía em número inteiro, o insert falhava com `invalid input syntax for type integer` —
1285 ocorrências no log do Postgres desde 25/09/2026.

**Migration** `production/packages/db/migrations/0091_f11_hardware_hourly_double.ts`: os 4 campos
para `double precision`, igualando `cpu_load_percent`. `down()` arredonda antes de voltar a
`integer` (perda de precisão documentada no próprio arquivo, mesmo padrão de
`0030_sla_closing_overdue.ts`). `packages/db/src/types.ts` já usava `number | null` para esses
campos — nenhuma mudança de tipo TS necessária.

**Causa do represamento de 29.103 amostras brutas (18/09→15/10)**: não era "uma hora perde o
dado" — era a esteira inteira travando a cada disparo. O `for` de `runHardwareRollup()`
(`activities.ts`) não tinha `try/catch` por iteração; a primeira hora com média não-inteira
lançava, a exceção saía do `for`, e todas as horas mais novas (iteradas em ordem crescente de
`measured_at`) nunca eram tentadas naquele disparo — repetido toda hora, por quase um mês. Hoje
cada bucket roda em `try/catch` próprio: erro vira `logger.error` (chave da hora + mensagem) e
`continue` para o próximo, sem abortar os buckets seguintes. `HardwareRollupResult` ganhou
`bucketsComErro` para o chamador saber se algo ficou pendente. Único consumidor do tipo
(`hardwareRollupWorkflow`, `workflows.ts`) só repassa o retorno — sem quebra de contrato.

**Reprocessamento do acumulado**, script versionado
`production/infra/temporal/scripts/reprocessar-hardware-rollup-20261022.ts` (chama
`runHardwareRollup()` direto contra o Postgres real, sem passar pelo worker do Temporal — evita
reiniciar um serviço vivo fora do escopo do contrato que autorizou esta correção): 652 buckets
criados, 29.103 amostras brutas absorvidas, 0 erro. `hardware_samples_hourly` tem série contínua
2026-09-18 02:00 → 2026-10-15 11:00 (o intervalo de 16/10 até hoje continua só na bruta, dentro
da janela de retenção de 7 dias — comportamento esperado, não lacuna).

**Importante para quem administra o host**: o worker do Temporal (`infra/temporal/src/worker.ts`)
já estava rodando em memória com o código ANTIGO quando esta correção foi aplicada, e não foi
reiniciado (reinício de serviço saiu desta frente por decisão do contrato — sai numa onda
coordenada à parte). O rollup horário automático só vai usar o código corrigido depois que esse
worker (ou o container/host) reiniciar. Prova completa, corpo real do endpoint
`GET /system-health/hardware` antes/depois, em `/tmp/correcao-20261022-CMCRM.md` (host de
controle do agente, não neste repositório).

## F1-C3 — SOW, poder de compra e saúde da conta migram para a Visão geral (roadmap Fase 1)

Decisão do dono, 24/09/2026: "Essas informações precisam estar no perfil do cliente. Não
adianta ter e não mostrar". Até aqui, Share of Wallet, poder de compra e health score só
apareciam na aba "Inteligência" de `CompanyDetailPage.tsx` — três cliques depois de abrir a
ficha da empresa. Os dados em si já existiam prontos (`GET /companies/:id/intelligence`,
`AccountIntelligenceService.getPanel`); faltava só mostrar.

**Sem segunda implementação da busca**: a lógica de buscar + repetir polling de execução em
andamento (que vivia só dentro do componente `AccountIntelligencePanel`) virou o hook exportado
`useAccountIntelligencePanelData(companyId)` (`AccountIntelligencePanel.tsx`). `CompanyDetailPage`
chama esse MESMO hook — não existe um segundo código que chame
`getAccountIntelligencePanel` de outro jeito. Os 3 cards (`ShareOfWalletCard`,
`PurchasingPowerCard`, `HealthScoreCard`) ganharam `export` e são os mesmos usados pela aba
Inteligência, sem cópia de marcação. A aba Inteligência não mudou — o teste de baseline
(`AccountIntelligencePanel.test.tsx`, 7 casos) roda sem alterar nenhuma asserção.

**Estados na Visão geral, extraídos em `CompanyIntelligenceOverview` (subcomponente local de
`CompanyDetailPage.tsx`, só para não empurrar a complexidade cognitiva do componente da página
acima do limite do lint)**: carregando (esqueleto), erro (banner, nunca um "vazio" de sucesso —
diferença deliberada do padrão já aceito na aba Inteligência, que hoje funde os dois), sem
análise gerada ainda (aviso com link que troca a aba ativa para "Inteligência", via
`Tabs`/`RadixTabs.Root` agora controlado por `CompanyDetailPage` em vez de estado interno —
único call site do componente `Tabs` neste arquivo, então controlar não afeta outro
consumidor), cache velho (reaproveita `cache.staleLabel`, já calculado pelo backend) e, quando
há análise, a linha de proveniência (`describeGeneration`, exportada) com data/modelo/confiança
— o selo "Gerado por IA"/"Calculado no banco" já vem de dentro de cada card reaproveitado.

**Prova**: `pnpm --filter web run typecheck` limpo; `npx eslint` nos dois arquivos tocados — 0
erro (3 warnings novos de `react-refresh/only-export-components`, aceitos: o hook e os dois
helpers exportados do mesmo arquivo do componente não são componentes, a regra é só sobre Fast
Refresh em dev, não falha o lint); `vitest run src/pages/companies` — 7/7 verdes, mesmas
asserções de antes. Commit em `obra-f1/c3`, worktree `/home/sakae/wt-f1-c3` em
`cmcrm-dev-01`, sem tocar `master`.

## F1-C3 — ajuste pós-revisão de UX: staleLabel e cards de IA duplicavam o aviso de "sem análise" (28/10/2026)

Achado do `ui-ux-reviewer` sobre a entrega F1-C3 (24/09/2026, acima): no estado "nunca gerado",
`CompanyIntelligenceOverview` mostrava DUAS mensagens de "sem análise" ao mesmo tempo — o banner
("Sem análise ainda — gere a análise de IA na aba Inteligência...") e `cache.staleLabel` do
backend ("A análise de IA desta conta ainda não foi gerada."). Raiz: o contrato do backend
(`account-intelligence.service.ts`) marca `isStale: true` tanto para "nunca gerado"
(`staleReason: "nunca_gerado"`) quanto para cache realmente velho (`"evento_novo"`/`"idade"`) —
os três casos compartilham o mesmo campo `isStale`, mas só os dois últimos são "cache velho" de
verdade.

**Correção, só em `CompanyIntelligenceOverview` (`CompanyDetailPage.tsx`)**: `staleLabel` agora
só aparece quando `generated` existe (ou seja, quando `isStale` é verdade por idade/evento novo,
nunca por "nunca gerado"). `ShareOfWalletCard`/`PurchasingPowerCard` — que sem `generated` só
mostram "Depende da análise de IA." — deixam de renderizar nesse estado; o banner já cobre a
ação. `HealthScoreCard` continua sempre (vem do banco, não depende de IA).

**Prova**: `CompanyIntelligenceOverview.test.tsx` novo (2 casos: sem análise — sem staleLabel,
sem os dois cards, com Health score; análise velha por idade — com staleLabel e os 3 cards).
`vitest run src/pages/companies` — 9/9 (2 arquivos). `tsc -b` limpo. `eslint` sem erro novo
(176 avisos pré-existentes, nenhum nas linhas tocadas). Commit `bc3d496`, branch `obra-f1/c3`,
forge e GitHub.

**Fora do escopo desta correção**: o mesmo padrão (dupla mensagem "sem análise") existe hoje no
cabeçalho da própria aba Inteligência (`AccountIntelligencePanel.tsx`, ~linha 900) — não foi
tocado, pois a revisão de UX e o contrato citaram só `CompanyDetailPage.tsx`.
## Obra do roadmap, Fase 1, item C5 — BOM da proposta aprovada, segunda seção da aba Produtos (decisão do dono 24/09/2026; implementado 28/10/2026)

**Decisão do dono (24/09/2026)**: dentro da aba Produtos que já existia (F3), como SEGUNDA
seção — não aba separada. A de cima continua a INTENÇÃO do vendedor (`opportunity_products`,
editável); a de baixo é o BOM **aprovado**, vindo do PreSales, somente leitura. Qual proposta:
a comercial ou técnico-comercial aprovada mais recente, pela MESMA regra que decide o valor da
oportunidade (D21) — para que o total do BOM e o valor da oportunidade sempre venham da mesma
fonte.

**Por que "aprovada" não é `proposals.status`**: `STATUS_NO_CRM`
(`presales-inbound/inbound-contract.ts:562-571`) mapeia `approved` E `rejected` para o MESMO
valor no CRM (`"rascunho"`) — o `status` da Proposta nunca permite distinguir as duas. Quem
sabe se uma proposta vale preço é a trilha de valor (`opportunity_value_trail`,
`ValueTrailService`, D21): toda vez que a ingestão do PreSales confirma `VALOR_VALE`
(approved/sent/accepted/expired) **e** `tipoCarregaPreco` (proposal_type ≠ `technical`) —
regras privadas de `presales-inbound.service.ts:99-122`, não exportadas —, ela grava uma linha
com `source: "proposal"` e `proposal_id`, e só então sobrescreve `opportunities.value`.
Rascunho/em aprovação/revisão/rejeitada nunca chegam a gravar essa linha.

**O que foi implementado, sem duplicar a regra do D21 em dois lugares**:
- `OpportunityProductsService.approvedBom()` (nova, `opportunity-products.service.ts`) chama
  `ValueTrailService.listarDaOportunidade()` (já existente, já ordenada por `occurredAt` DESC) e
  passa o resultado para a função pura nova `escolherPropostaAprovada()` — pega o `proposalId`
  da primeira linha com `source === "proposal"`; `null` se não houver nenhuma. Com o id em
  mãos, reaproveita 100% `ProposalsService.findById()` (já existente) para itens, totais e
  `presales.approvedAt` — nenhum cálculo de preço/desconto novo.
- Rota nova, só leitura: `GET /opportunity-products/approved-bom?opportunityId=`
  (`JwtAuthGuard`, mesmo `assertOpportunityReadAccess` do resto do módulo).
- Cliente web: `getApprovedBom()` em `apps/web/src/api/opportunity-products.ts`.
- `OpportunityProductsPanel.tsx` ganha a segunda seção ("BOM aprovado", selo "Somente
  leitura"): estados de carregando, erro (nunca vira "sem proposta" em silêncio), "nenhuma
  proposta aprovada ainda" (estado real) e, com proposta, tabela (descrição, quantidade, preço
  unitário, desconto, total da linha), total geral, versão da proposta e data de aprovação.
  Linha de intenção já promovida (`promotedProposalId`) ganha o selo "Nesta proposta aprovada"
  quando o id bate com o da proposta aprovada mostrada abaixo — comparação direta de id, nenhuma
  regra nova.

**Achado de dado, não de regra**: o banco de `cmcrm-dev-01` tinha, na data desta entrega, 0
linhas em `presales_proposal_provenance` e 0 em `opportunity_value_trail` com `source =
'proposal'` — as 75 propostas existentes eram todas `origin: "crm"` (criadas por "Promover a
Proposta"), nunca passaram pelo fluxo do PreSales. Nenhuma oportunidade do dev tinha, portanto,
uma proposta aprovada pela regra D21 para servir de exemplo numérico real nesta entrega — a
prova de "total do BOM = valor da oportunidade" veio do teste de unidade de
`escolherPropostaAprovada()` (dado sintético, mesma regra), não de um número colado do dev.

**Prova**: `test/unit/opportunity-products-approved-bom.spec.ts` (3 casos: mais recente
aprovada; ignora origem que não é proposta; sem nenhuma — 3/3). `test/unit/
opportunity-products.spec.ts` ganhou um 7º caso (`approvedBom()` sem proposta aprovada) e
teve o construtor do service atualizado (novo parâmetro `valueTrail`) — 7/7, todos passando
contra banco de teste real. `apps/web/src/pages/opportunities/OpportunityProductsPanel.test.tsx`
novo, 5 casos (vazio, erro, com dados, duas variações do casamento por `promotedProposalId`) —
5/5. `tsc --noEmit` limpo em `apps/api` e `apps/web`. `eslint` limpo nos arquivos tocados.
Suíte de integração (`test/integration/`) não roda em worktree (`.env` incompleto) — fora do
escopo desta entrega, fica para o contrato de integração.

## F1-C5 — ajuste pós-revisão de UX: separação visual do BOM aprovado (28/10/2026)

Achado do `ui-ux-reviewer` sobre a entrega F1-C5 (acima): o "somente leitura" da segunda seção
da aba Produtos dependia só de um `Badge`, com o mesmo peso visual de qualquer badge de status —
risco apontado pelo dono (24/09/2026) de alguém tentar editar o BOM por engano.

**Correção, só em `ApprovedBomSection` (`OpportunityProductsPanel.tsx`)**: a seção ganhou
cabeçalho próprio com a proveniência da proposta — `describeApprovedBomOrigin()`, nova,
monta "Aprovado no Pre-Sales — proposta v{versão no CRM}, versão {versão no Pre-Sales}, em
{data curta}" a partir de `proposal.version` e `proposal.presales.presalesVersion` (os mesmos
campos/rótulos já usados em `ProposalsPage.tsx` e `ProposalsPanel.tsx`, nenhum campo novo) —
e um contêiner com fundo/borda `bg-neutral-50` (mesmo token de `OrigemPresales` em
`ProposalsPanel.tsx`, usado ali para "isto veio de fora, é read-only"), diferente do
`bg-surface` da lista editável de cima. Um divisor (`border-t`) separa as duas seções. A tabela
em si já não tinha affordance de edição (sem hover de linha, sem cursor de texto) — não
precisou mudar.

**Prova**: `OpportunityProductsPanel.test.tsx` ajustado (1 asserção, nova frase de
proveniência) — 5/5. `tsc -b` limpo. `eslint` sem erro novo (173 avisos pré-existentes, nenhum
nas linhas tocadas). Commit `8a16110`, branch `obra-f1/c5`, forge e GitHub.
## C68B — retomada da C6C8: shared.env, EXPECTED_MIGRATIONS 91, dompurify/vitest 4.1.12 (28/10/2026)

**`shared.env` (production/infra/dedicated/)**: trabalho do `agent-admrede`, decisão do dono
28/10/2026 ("da forma mais profissional para um sistema corporativo") — `env_file` de `api` e
`worker` no `docker-compose.yml` passa a ler `./shared.env` antes do arquivo próprio
(`api.env`/`worker.env`), para a credencial comum aos dois serviços (hoje só
`APP_DATABASE_URL`) não viver duplicada em dois arquivos que podem divergir silenciosamente —
foi exatamente essa divergência que causou o `authentication failed for user "cmcrm_app"`
registrado em `08-PENDENCIAS.md`. `shared.env.example` versiona só os NOMES das chaves;
`.gitignore` cobre `shared.env` (tem segredo). `PUBLICACAO-DEMO.md` ganhou nota: a demo precisa
do seu próprio `shared.env`, mesmo desenho, nunca copiado do dev (credencial diferente).
`INTEGRATIONS_TOKEN_ENCRYPTION_KEY` **não** entrou em `shared.env` — nenhuma das duas cópias
hoje em disco (`api.env`/`worker.env`) decifra a única linha cifrada que existe
(`platform_presales_pair`); pendência devolvida ao dono, não decidida por este agente.

**`EXPECTED_MIGRATIONS` 90 → 91** (`production/apps/api/test/migrations/migrate-lifecycle.
spec.ts`): o número tinha sido bumpado em commit isolado (89→90, 13/10/2026) sem atualizar o
comentário explicativo. `packages/db/migrations/` tem 91 arquivos hoje; o comentário passou a
documentar as três migrations que faltavam (`0089_platform_commands_started_at`,
`0090_audit_log_redact_historical_secrets`, `0091_f11_hardware_hourly_double`, esta última já
registrada acima). `migrateToLatest()`/`migrateDown()` verdes contra as 91.

**`dompurify` 3.4.17 (apps/web) e `vitest`/`@vitest/mocker`/`@vitest/coverage-v8` 4.1.12 (todos
os workspaces)**: bump de patch, sem mudança de comportamento de sanitização observada (testes
de `sanitizeEmailHtml` verdes, 9/9). Efeito colateral do bump do vitest, não do dompurify:
`mock.calls` ficou mais estrito e expôs um `vi.fn()` sem assinatura de parâmetros em
`packages/ai-gateway/test/gateway.spec.ts` que só compilava por tipagem frouxa da versão
anterior — corrigido com a mesma assinatura `(_url: string, _init: RequestInit)` já usada nos
outros dois `fetchMock` do mesmo arquivo. `typecheck` (10/11 workspaces) verde.

## C8B — segunda rodada de Dependabot: sanitize-html 2.18.0, vite 8.3.5 (28/10/2026)

**`sanitize-html` 2.17.7 → 2.18.0** (`apps/api`, consumidor outbound em
`outbound-email-sanitize.ts`, e `infra/temporal`, consumidor inbound em
`email-sanitize.ts` — mesma allowlist, duas entradas separadas no lockfile).
Fecha GHSA-374f-7chj-9948 (bypass de `svg:animate` com prefixo de namespace),
GHSA-x3q4-9hxx-gx8m (região de descarte de `nonTextTags` termina cedo num
`<noscript>`) e GHSA-cv27-6wvh-8x7j (`meta http-equiv=refresh` escapa o
scheme-check), alertas 140/141/145/146/147/148. Analisado antes de subir: as
três exigem uma opção/tag que NENHUM dos dois sanitizadores usa (`svg`/`animate*`
e `meta` não estão em `allowedTags`; nenhum dos dois passa `nonTextTags`
customizado) — confirmado empiricamente comparando `2.17.7` (empacotado
isolado via `npm pack`, fora do repo) com `2.18.0` lado a lado: saída idêntica
para HTML representativo (parágrafo, lista, tabela, link, `span style`) e para
os PoCs das três advisories reproduzidos com a NOSSA config; só o PoC oficial
da x3q4 (que exige `nonTextTags` customizado) muda de resultado entre as
versões, confirmando que o pacote 2.18.0 traz o fix mas que não havia bypass
ativo em produção antes deste bump. Upgrade é higiene de dependência, não
correção de um bypass explorável no uso atual.

**`vite` → 8.3.5** (transitiva, dependência de build/dev — `apps/web` e demais
workspaces via `vitest`/`@vitejs/plugin-react`/`@tailwindcss/vite`). Fecha
alertas 142/143/144/149/150/151 (faixa vulnerável `>= 8.2.0 <= 8.2.3`). Não
entra no runtime servido ao usuário; `pnpm build` de `apps/web` e `tsc --noEmit`
de `apps/api` verdes depois do bump.

Sem teste automatizado dedicado a `sanitizeOutboundEmailHtml`/`sanitizeEmailHtml`
inbound nesta base (`apps/api/src/modules/communications`,
`apps/api/src/modules/organizations` e `infra/temporal/src/integrations` não
têm `*.spec.ts` cobrindo sanitização) — lacuna de cobertura registrada, não
decidida nesta tarefa (fora do escopo de um bump de dependência).


## C8C — terceira rodada de Dependabot: 44 alertas, 12 pacotes (29/10/2026)

Medido pela API no início (44 abertos, todos `production/`). Todos os alvos tinham correção
publicada (patch/minor), exceto o salto de major do `@azure/msal-node` e o `deepmerge` sem
versão corrigida — os dois analisados abaixo antes de qualquer bump.

**`@azure/msal-node` 5.5.0 → 7.1.0** (`apps/api` e `infra/temporal`, direta — fecha
GHSA-xcx6-jx8p-x3h5, high). SALTO MAJOR (pula o 6.x). Usado em
`apps/api/src/modules/integrations/microsoft/oauth-client.ts` e
`infra/temporal/src/integrations/microsoft-adapter.ts`: SDK oficial do login/integração
Microsoft 365 (fluxo confidential-client/authorization-code — `getAuthCodeUrl`,
`acquireTokenByCode`, `acquireTokenByRefreshToken`, e leitura do cache serializado via
`getTokenCache().serialize()` para extrair o refresh token, porque o Temporal renova token sem
o processo original vivo). Changelog completo do intervalo (5.6.0→7.1.0) lido: as duas mudanças
"Major" (6.0.0, 7.0.0) tocam só `acquireTokenInteractive`/`ILoopbackClient` (fluxo desktop
loopback, que o CMCRM não usa); a mudança em 7.0.2/7.1.0 é hardening do fluxo confidential
client que usamos, sem remover API. Nenhuma menção a mudança no formato de
`TokenCache.serialize()`/entrada `RefreshToken` no intervalo inteiro. Sem teste automatizado
dedicado a este módulo (comentário do próprio código: sem App Registration real provisionada,
ADR 0009) — prova disponível foi `typecheck` do monorepo inteiro verde (confirma que os tipos
usados, `ConfidentialClientApplication`/`Configuration`/`AuthenticationResult`, não mudaram) e
as suítes de `apps/api`/`infra/temporal` verdes (nada quebrou ao redor).

**`sanitize-html` 2.18.0 → 2.18.1** (`apps/api`/`infra/temporal`, direta — fecha
GHSA-c9rx-x947-fp3h, medium). Patch. Achado: a 2.18.1 **remove a dependência `deepmerge`**
(confirmado no registry) — fecha GHSA-gcqx-w48m-w2h4 (deepmerge, sem versão corrigida própria)
como efeito colateral, sem precisar de override para pacote sem correção nem decisão do dono.

**`fastify` 5.12.5 → 5.12.6** (`apps/api`, direta — GHSA-389g-gv7q-r4x8, low) e **`nodemailer`
^10.0.9 → ^10.1.4** (`apps/api`/`infra/temporal`, direta — fecha 5 GHSA, inclui
GHSA-4ffr-jq9g-5ffx e GHSA-8c8m-p3m8-cjg8). Patches/minor dentro do mesmo major.

**`zod` 4.4.3 → 4.6.6** (GHSA-mrhx-c7xc-m3w5, high). Dependabot rotula "development" pelo
lockfile, mas é dependência de PRODUÇÃO real de `apps/web/package.json` (bloco `dependencies`,
validação de formulário/schema do frontend). Minor dentro do mesmo major. Uma segunda cópia
4.4.3 persistia só por ferramenta de dev (`knip`, `eslint-plugin-react-hooks`,
`zod-validation-error`) — fechada com override em `pnpm-workspace.yaml` para uma única versão
na árvore.

**Transitivas, via `pnpm-workspace.yaml` overrides**: `fast-uri` 4.2.1→4.2.3 (ajv/fastify,
runtime da API), `qs` 6.16.0→6.16.1 (googleapis, integração Google), `ip-address`
10.7.2→10.7.4 (socks/imapflow, sync IMAP), `systeminformation` 5.33.1→5.33.16 (telemetria do
heartbeat), `undici` 7.29.1→7.30.1 e 8.11.0→8.12.3 (jsdom/vitest, só devDependency — ambiente
de teste, não entra no runtime do container).

**Achado de ferramenta, registrado para não se repetir**: um override `pnpm-workspace.yaml`
sem teto superior de versão (ex.: `"undici@7": ">=7.30.1"`, sem `<8.0.0`) faz o pnpm colapsar
duas cópias de majors diferentes do mesmo pacote numa só — porque qualquer versão do major
maior também satisfaz a desigualdade sem teto. Medido ao reproduzir: a cópia que `jsdom@28`
precisa em `^7.21.0` virou `8.11.0`, violando o range real da dependência. Todo override desta
rodada ganhou teto explícito (`<8.0.0`/`<9.0.0`/`<11.0.0`).

**`seroval`**: a 5ª rodada (06/10/2026) tinha fixado `1.6.3` exato depois de uma regressão real
("Invalid hook call" em `<FunnelChart>`, `TodayPage.test.tsx`) ao testar versões 1.6.4-1.6.8.
Esta rodada precisa de `>=1.6.11` para fechar 3 avisos novos (2 high). Reteste de
`TodayPage.test.tsx` em `1.6.11`: 16/16 passam, sem "Invalid hook call" — a regressão de
1.6.4-1.6.8 não se repete em 1.6.11 (não investigado qual patch corrigiu). Override atualizado.

**Prova**: `pnpm why` de cada pacote confirma a versão-alvo em toda a árvore (ou ausência, no
caso do `deepmerge`). Suítes de `apps/api` (88/88 arquivos, 663/663 testes), `infra-temporal`
(17/18, 1 skip pré-existente, 115/117) e `apps/web` (29/29, 203/203) verdes. `typecheck` dos 10
workspaces verde. `pnpm --filter web build` verde.

**Achado de ambiente, não de dependência**: a worktree nova (`obra-f1/c8c`) não tinha
`apps/api/.env`/`infra/temporal/.env`/`apps/web/.env` (arquivos não versionados, por worktree).
Sem o `TEMPORAL_ADDRESS` do `.env`, a sonda de readiness caía no default de código (7233) em vez
da porta real do Temporal de dev (7333) e `health-readiness.spec.ts` falhava com 503 — confirmado
não ser regressão desta rodada comparando com outra worktree já configurada no mesmo commit
base. Resolvido copiando os três `.env` da worktree já configurada; nenhum valor foi exibido.

## Obra do roadmap, Fase 2, tarefa C2 — revisão e aplicação do enriquecimento da oportunidade por edital (decisões do dono 29/10/2026, implementado 29/10/2026)

Decisões do dono (AskUserQuestion, 29/10/2026, todas na recomendação do mapa funcional da Fase 1
— `/tmp/obra-f2/C2-mapa.md`, medido em `2f3200e`): (1) valor aprovado grava em `opportunities`,
migration com as 5 colunas novas, nomes iguais aos de `ProjectSheet` — `deadline` é prazo de
ENTREGA da proposta, nunca `expected_close_date`; (2) quem aprova/rejeita é quem já edita a
oportunidade (`business.write`, sem papel novo); (3) campo já preenchido exige decisão explícita
(atual × sugerido), aplicar grava o valor anterior para desfazer; (4) sugestão `sugerido` nova
do mesmo campo supera as anteriores pendentes (status `'superada'`, não `'rejeitado'`), nos dois
caminhos de inserção; (5) `ai_run_id` novo em `opportunity_enrichment_suggestions`, preenchido
pela activity de IA no mesmo INSERT (`null` no caminho `'cnpj'`, que não chama IA).

**Migration `0092_opportunity_enrichment_review`**: 5 colunas nulas em `opportunities`
(`vertical`/`description`/`deadline`/`procurement_modality`/`procurement_subtype`) + `ai_run_id`
(FK `ai_runs`, `on delete set null`) + `previous_value` (texto) em
`opportunity_enrichment_suggestions` + `status` ganha `'superada'` no `check`. `EXPECTED_MIGRATIONS`
91→92 no mesmo commit. Aplicada no dev (`pg_dump -Fc` antes,
`/home/sakae/backups/cmcrm-pre-0092-20261029-083555.dump`) — `kysely_migration` confirma
`0092` como última linha; `cmcrm-dedicated-api` (imagem 512d6a7, em produção no dev) continuou
`healthy` depois (nenhum caminho de runtime conta linha de `kysely_migration` para saúde, só um
teste de ciclo de vida fora do processo da aplicação).

**Desenho da decisão/desfazer**: NUNCA via `OpportunitiesService.update()` — esse método dispara
`avisarMudancaDaOportunidade` (aviso ao PreSales), fora do escopo desta fase pelo próprio mapa
funcional (item a). `OpportunityEnrichmentSuggestionsService.decide()`/`.desfazer()` fazem o
UPDATE em `opportunities` e o UPDATE da sugestão (status/reviewed_by/reviewed_at) na MESMA
transação (regra 11 do contrato). Desfazer é mecanismo próprio (a missão autoriza "equivalente"
ao `ai_action_undo_log`): `previous_value` para campo escalar, remoção do item específico do
array para `risks` (mesmo princípio de `executeMarkOpportunityAtRisk`, que também não guarda um
array anterior inteiro).

**Achado de ambiente, mesma classe já registrada na memória do produto** ("Dev cmcrm_app
password mismatch"): `APP_DATABASE_URL` nos `.env` copiados dos checkouts de referência
(`apps/api/.env`, `infra/temporal/.env`, datados de 18/09) estava com a senha de `cmcrm_app`
desatualizada — `packages/db/.env` (datado de 10/10) tinha o MESMO valor desatualizado nos dois.
A senha atual está em `infra/dedicated/shared.env` (usado pelos containers, hostname interno
`postgres:5432`); sincronizado para os `.env` desta worktree trocando só host/porta para
`127.0.0.1:5648` (a porta do Postgres exposta no host) — nenhum valor exibido em nenhum momento.

**Prova de ponta a ponta com dado real**: ver `docs/07-PROVA.md`, entrada "C2" — API/web
próprios da worktree via `nohup` (portas 3210/4280), chamada REAL a `claude-opus-5` via
`saasmanager-01` (achado novo de DNS a nível de HOST, não só container — ver `08-PENDENCIAS.md`,
contornado só no PROCESSO do script de prova, nunca no host), 7 estados confirmados numa
oportunidade real (`9ad0c41b-08b9-4135-909c-2d405f13200f`) + estado "sem sugestão" numa segunda
(`20046c42-198e-4fb4-94b1-7d3595aa9da3`) + "sem permissão" confirmado via `BusinessWriteGuard`
real (usuário novo, perfil `visualizador` já existente na organização, sem senha criada).

## Obra do roadmap, Fase 2, item C4 — SOW e poder de compra comparáveis entre contas (decisão do dono C4-6, 29/10/2026)

**Decisão do dono (C4-6, AskUserQuestion da abertura da Fase 2)**: "conta sem análise: rótulo
'sem estimativa' (nunca zero), filtro E ordenação, sempre ao fim da ordenação." SOW
(`sowEstimate`) e poder de compra (`purchasingPower`) viviam só dentro do jsonb
`account_intelligence_snapshots.sections` (migration 0054) — impossível ordenar/filtrar a lista
de empresas por eles sem materializar coluna.

**Migration 0093**: duas colunas novas em `account_intelligence_snapshots` —
`sow_percent numeric(5,2)` e `purchasing_power_level text`, as duas nullable, com `check`
replicando os limites/enum do contrato do agente. Backfill das 15 linhas já existentes no
mesmo `up()`. Gravadas no MESMO ponto/transação que `sections`
(`AccountIntelligenceService.consolidateRun`), sem trigger nem job separado.

**A regra central — como "sem base" virou NULL em vez de 0**: o agente `inteligencia-conta`
(`submit_account_analysis`) zera os QUATRO campos numéricos de `sowEstimate`
(`percent`/`potentialAnnual`/`currentAnnual`/`gap`) quando não há base real ("sem base, zeros e
o porquê no rationale", `agent-runtime.ts`) — um SOW real de 0% só zera `percent`. `NULL` (=
"sem estimativa") só quando os QUATRO são zero simultaneamente (`deriveSowPercent`,
`account-intelligence.service.ts`); qualquer outro caso materializa o `percent` real, mesmo que
seja 0. `purchasingPower.level` é diferente: o schema do agente não tem sentinela equivalente
(classificação categórica sempre obrigatória) — `purchasing_power_level` só é `NULL` quando a
empresa não tem NENHUMA análise (sem linha; o `LEFT JOIN` da lista já resolve isso de graça).
Limite conhecido e aceito, documentado em `/tmp/obra-f2/C4-analise.md`: um SOW real cujos
quatro campos coincidissem em zero seria indistinguível do sentinela — ambiguidade que já
existe no contrato do próprio agente, não introduzida por esta coluna.

**`CompaniesService.list()`**: `LEFT JOIN account_intelligence_snapshots` (nunca `JOIN` — empresa
sem análise continua na lista, com as colunas vindas `null` do join). Filtros novos
(`sowMin`/`sowMax`, `sowSemEstimativa`, `purchasingPowerLevel`, `purchasingPowerSemEstimativa`)
aplicados com o combinador `$if` do Kysely (mesmo padrão já usado em
`people.service.ts`/`health-series.service.ts`) para não estourar a complexidade cognitiva do
método. Ordenação por `sow`/`poder_compra` usa `nulls last` explícito nos dois sentidos —
Postgres só dá isso de graça em ASC; em DESC o default é `NULLS FIRST`. `model` da análise
(dado de governança de IA, achado M3 da Fase 6 do doc 14) continua escondido de quem não tem
`ai.governance`, mesmo critério de `AccountIntelligenceService.getPanel` — `viewerHasAiGovernance`
virou `public` para `CompaniesService` reusar; `viewerEmail` entra como parâmetro OPCIONAL no
FIM da assinatura de `list()` (nunca no meio) porque `economic-groups.service.ts` e
`analytics.service.ts` já chamavam `list(tenantContext)` sem ele — inserir um parâmetro
obrigatório teria quebrado os 4 call sites existentes.

**`AccountIntelligencePanel.tsx` (`ShareOfWalletCard`)**: mesma regra duplicada no front
(a web não importa `apps/api`) — sentinela "sem base" mostra "Sem estimativa (sem base
suficiente para calcular)." em vez de "0%"/barra zerada.

**`CompaniesPage.tsx`**: coluna nova "SOW / Poder de compra" com confiança/data/marca de IA
sempre visíveis ao lado do valor (mesma disciplina de proveniência já exigida em C3); filtros
(SOW faixa/sem estimativa, poder de compra/sem estimativa) e ordenação (SOW/poder de compra,
asc/desc) resolvidos no BACKEND, mesmo padrão dos filtros de enriquecimento (Fase 4 do doc 14)
— nunca filtro em memória sobre as 500 linhas que por acaso vieram. O estado de erro de
carregamento (`erroDeCarregamento`, Fase 8 do doc 19 — "uma leitura que falhou não pode virar
lista vazia") já vinha antes de qualquer checagem de lista vazia; não foi tocado.

**Tenant-export/import**: medido, sem mudança necessária — `tenant-export.ts` faz
`select * from <table>` (não enumera coluna) e `import-tenant-export.ts` usa
`Object.keys(payload)` + `assertKnownColumn` contra `information_schema.columns` — coluna nova
entra sozinha, desde que a migration já tenha corrido no banco de destino.

**Ambiente de dev — dois achados operacionais, não de produto**:
- O container `cmcrm-test-postgres` (nome fixo, `container_name`, compartilhado por TODAS as
  worktrees do host) tinha a migration 0092 (C2, outra frente da mesma Fase 2) aplicada de uma
  sessão anterior, sem o arquivo correspondente nesta worktree/branch — o migrator do Kysely
  recusa com "corrupted migrations: previously executed migration ... is missing". Resolvido
  como o próprio `docker-compose.test.yml` já documenta (banco efêmero, `tmpfs`, "nunca precisa
  sobreviver entre execuções"): `db:test:down` + `test:setup` recriou do zero, só com as
  migrations desta branch.
- Para aplicar a 0093 no banco de DEV (container persistente, não efêmero), a mesma situação
  se repetiu: `kysely_migration` já tinha a 0092 (C2 aplicou antes), mas o arquivo não existe
  nesta worktree. Resolvido copiando TEMPORARIAMENTE o arquivo de migration de
  `/home/sakae/wt-f2-c2` para rodar `migrate:up` (reconciliação de disco, nunca de banco — o
  arquivo nunca foi commitado nem editado) e removendo-o em seguida; `git status` confirmado
  limpo depois. `pg_dump -Fc` antes de aplicar.
- `apps/api/.env`/`apps/web/.env`/`packages/db/.env` não existem em worktree nova (mesmo achado
  já registrado nesta página por outra frente) — copiados de uma worktree já funcionando
  (`wt-f2-c2`), nunca exibidos.

**Prova de ponta a ponta, dado real no dev**: migration aplicada (`kysely_migration` lista
`0093_account_intelligence_sow_purchasing_power`); backfill das 15 linhas pré-existentes (todas
com SOW real, nenhum sentinela antes desta obra); duas linhas novas gravadas pelo caminho real
de escrita (`AiRunsService.create`/`complete` + `AccountIntelligenceService.consolidateRun`,
replicado via SQL equivalente ao INSERT real — conteúdo da análise escrito por mim, sem gastar
orçamento de IA só para popular um estado de tela, gravação pela MESMA forma de linha que o
código produz) para cobrir os dois estados que os 15 reais não tinham: confiança baixa
("Metalúrgica Vale do Aço", 18%, confiança 0,32) e o sentinela "sem base"
("Transportes Rodoviários Integrados", sem estimativa, confiança 0,35). API (porta 3101) e web
(porta 4101) da worktree `/home/sakae/wt-f2-c4` em pé no dev, confirmado por `/api/health`,
`/api/health/readiness` e uma chamada real a `GET /companies?sortBy=sow&sortDir=desc`
autenticada (usuário `prova-c4@cmcrm-dev.test`, org "Painéis doc 21 1789680974698", senha num
arquivo 600 em `/tmp/obra-f2/`, nunca exibida).

**Testes**: `account-intelligence-sow-purchasing-power.spec.ts` (4 casos: SOW real materializa;
sentinela "sem base" materializa NULL; SOW real de 0% não cai no sentinela; empresa sem análise
não tem linha) e `companies-sow-purchasing-power-list.spec.ts` (4 casos: ordenação asc/desc com
NULLS LAST; filtro sem estimativa; faixa; filtro por nível) — 8/8 verdes contra o banco de
teste. `AccountIntelligencePanel.test.tsx` ganhou 1 caso novo (sentinela mostra "sem
estimativa", nunca "0%") — 8/8 (era 7/7). `tsc`/`eslint` limpos nos arquivos tocados (0 erro).

**Fronteira respeitada**: nenhum arquivo de `opportunities`/`opportunity_enrichment_suggestions`
(C2) tocado; nenhuma worktree de outra frente (C2/C10/X2) alterada — só lida, para resolver a
reconciliação de migration acima.

## Obra do roadmap, Fase 2, TAREFA X2 — enriquecimento de CNPJ passa a falar com o data-proxy do CMSaaS, nunca mais com a BrasilAPI direto (29/10/2026)

Ordens do dono que esta tarefa materializa: 23/09/2026 ("o produto instalado nunca fala com
fornecedor externo" — proxy no CMSaaS), 27/10/2026 ("comunicação entre sistemas sempre via
Tailscale" e "dev com dev, demo com demo"), 28/10/2026 ("proxy completo no ciclo").

**O que mudou**: `brasilapi.client.ts` (chamada direta a `brasilapi.com.br`) foi removido.
`apps/api/src/modules/cnpj-enrichment/data-proxy.client.ts` (`fetchCnpjFromDataProxy`) é o
único ponto de saída de rede para dado cadastral de CNPJ agora — `POST
<CMSAAS_BASE_URL>/api/data-proxy/cnpj`, autenticado com a mesma chave de instalação
(`resolveCmsaasApiKey`) já usada pelo OCR de imagem deste módulo. Os 7 caminhos mapeados na
TAREFA X1 (`/tmp/obra-f1/X1-volume.md`) continuam todos passando por `CnpjEnrichmentService`/
`EnrichmentService`, agora sobre o novo cliente — nenhuma rota pública, nenhum DTO do frontend
mudou de formato.

**Medido ao vivo contra o proxy do dev** (CNPJ real, `/tmp/obra-f2/X2-campos.md` no agente que
fez a tarefa): o provider que respondeu hoje é `opencnpj` (não `brasilapi`), com nomes de
campo parcialmente diferentes (`cnae_principal` em vez de `cnae_fiscal`, `telefones` como
array de objetos em vez de duas strings concatenadas, `qsa` com rótulo textual em vez de
código numérico de identificador, `capital_social` em formato BR com vírgula decimal) e ~10
campos que a BrasilAPI direta sempre devolveu e o proxy, hoje, não devolve (descrição de CNAE,
CNAEs secundários, motivo da situação cadastral, códigos de natureza jurídica/porte,
complemento de endereço, código IBGE, Simples/MEI, histórico de regime tributário) — mapeados
como `null`/`[]`, nunca inventados.

**Três estados até a tela, nunca confundidos**: `found` (mapeia os campos presentes);
`not_found` (`CnpjLookupNotFoundError`, mesma mensagem de antes); `unavailable`
(`CnpjLookupUnavailableError`, estado NOVO) para `status: "unavailable"` explícito do proxy, e
também para CMSaaS inalcançável, timeout, 5xx, 429, 401/403 — nunca aparece como "não
encontrado" nem como resultado vazio. `CnpjEnrichmentService.lookup()` devolve 503 (antes 502)
para este caso. Sem retry automático em nenhum caminho (nenhum existia antes; `Retry-After` só
é capturado para log/diagnóstico).

**Decisão de desenho — `source` continua `"brasilapi"`**: deixou de significar "o fornecedor
que respondeu" (hoje normalmente `opencnpj`) e passou a significar só "a fonte cadastral
gratuita da Receita Federal", a MESMA categoria que `EnrichmentService.BRASILAPI_PRECEDENCE`
já usava para decidir, campo a campo, quem ganha contra a Econodata paga. Mudar esse valor
para o fornecedor real quebraria essa regra de precedência sem necessidade. O fornecedor real
e a data real da observação (`fetched_at` do proxy) passaram a viajar em
`CnpjEnrichmentResult.provider`/`.observedAt` (campos novos) e de lá para
`company_enrichment_fields.source_detail`/`.observed_at` por campo — sem migration nova (as
duas colunas já existiam, migration 0050, fixas em `"Receita Federal"`/`null` desde sempre).
Efeito colateral correto: a ficha da empresa (`CompanyEnrichmentCard.tsx`) já sabia renderizar
`observedAt` quando presente e só não tinha o que mostrar — agora mostra a data real, inclusive
quando o proxy serve uma resposta `stale` do próprio cache dele (a data antiga É o aviso, sem
precisar de um estado novo na tela). `ENRICHMENT_SOURCE_LABELS.brasilapi` mudou de "Receita
Federal (BrasilAPI)" para "Receita Federal" — o parêntese nomeava um fornecedor que o CMCRM não
chama mais.

**Gap de ambiente, registrado, não corrigido aqui**: `cmcrm-dev-01` fora de container (bare
host) não resolve o FQDN MagicDNS de `CMSAAS_BASE_URL` — `/etc/resolv.conf` do host usa só o
AdGuard da casa, sem o resolvedor Tailscale (100.100.100.100). O conserto do `agent-admrede`
(ADM4, 28/10/2026, `dns:` no `docker-compose.yml`) cobre só os containers `cmcrm-dedicated-*`;
um processo via `nohup` direto no host (como a prova de ponta a ponta desta tarefa exige) cai
no mesmo buraco. Resolvido só para o teste/prova desta tarefa com uma técnica local reversível
(Node `--import` tentando o resolvedor Tailscale antes do padrão do SO, fora do repositório,
nunca commitada) — infra fora do mandato deste executor; registrado para o dono avaliar se as
outras frentes da Fase 2 que também falam com o CMSaaS por `nohup` (C2/C4/C10) vão precisar do
mesmo contorno.

## TAREFA X2B (obra do roadmap, Fase 2, 29/10/2026)

**Segredo vazado da X2, corrigido**: a senha de `admin-x2-prova@teste.invalido` (conta de teste
isolada, só usada pela prova da X2) tinha ficado em texto na mensagem final e em
`/tmp/obra-f2/X2-retorno.md`. Trocada pelo próprio endpoint de autoatendimento do produto
(`POST /api/auth/change-password`), não por `UPDATE` direto — é o único caminho que paga hash
`scrypt`, política de senha e histórico de reuso ao mesmo tempo. O mesmo endpoint já revoga as
outras sessões como efeito colateral (`change-password`), e a sessão sobrevivente foi encerrada
com `logout` em seguida — zero sessão aberta ao final, sem desenhar mecanismo novo de revogação.
Valor antigo redigido nos dois pontos onde aparecia no retorno da X2; valor novo em
`/home/sakae/.obra-f2/x2-prova.senha` (600, sakae, `cmcrm-dev-01`), nunca em texto depois disso.

**Os 10 campos ausentes (TAREFA X2) agora chegam**: o CMSaaS (`obra-f2/x2s`, `3be2f9a`) passou a
emitir `cnae_principal_descricao`, `cnaes_secundarios`, `motivo_situacao_cadastral`,
`codigo_natureza_juridica`, `codigo_porte`, `complemento`, `codigo_municipio_ibge`,
`simples_optante`/`*_data_opcao`/`*_data_exclusao`, `mei_optante`/`*_data_opcao`/
`*_data_exclusao` e `regime_tributario` dentro do mesmo `fields` do data-proxy;
`data-proxy.client.ts::buildResult` passou a mapeá-los para `CnpjEnrichmentResult` (shape já
existia, aditivo, zero migration). `companySizeCode`/`municipalityIbgeCode`/`taxRegimeHistory`
continuam `null`/`[]` quando quem respondeu É o OpenCNPJ (gap real do fornecedor, não do
mapeamento — ver `docs/08-PENDENCIAS.md`).

**Achado da prova real — `qsa` quebrado por mudança paralela, corrigido na mesma entrega**: a
mesma mudança da X2S normalizou `qsa` (quadro de sócios) de passthrough bruto — chaves em
português, diferentes por fornecedor (`nome_socio`/`cnpj_cpf_socio`/`identificador_socio`) —
para um objeto já achatado nas chaves em inglês que `CnpjPartner` usa (`name`/`document`/
`qualification`/...). O `mapPartners`/`QsaEntryFromProxy` escrito na TAREFA X2 ainda lia as
chaves antigas; a chamada real contra o proxy do dev devolvia os 8 sócios da Petrobras com
`name: ""`, `document: null` — silenciosamente vazio, sem erro. Não é lacuna de regra de
negócio (é o MESMO mapeamento 1:1 de sempre, só com os nomes de chave que a X2S de fato
publica, documentados em `X2S-campos.md`): corrigido sem decisão nova, `kind`/
`partnerIdentifier` continua `null` (decisão já registrada na X2 — os 3 fornecedores não
compartilham um código comum aqui, o formato do documento decide em `classifyPartner`).
Confirmado depois do fix: os 8 sócios saem com nome, documento mascarado, qualificação, data de
entrada e faixa etária corretos.

**Prova de ponta a ponta real (dev)**: `POST /api/cnpj-enrichment/lookup` na API da worktree
(`/home/sakae/wt-f2-x2`), CNPJ `33000167000101` (Petrobras), contra o CMSaaS dev real (TLS com
`NODE_EXTRA_CA_CERTS` para a CA interna, DNS resolvido por uma entrada estática em `/etc/hosts`
do host que já existia — não criada por esta tarefa) — `201`, os 10 campos novos e os sócios
corretos na mesma resposta. Detalhe em `/tmp/obra-f2/X2B-retorno.md`.

## TAREFA X2C (obra do roadmap, Fase 2) — 2 achados Médios da revisão de segurança independente, corrigidos (29/10/2026)

**Achado Médio #1 — `data-proxy.client.ts` embutia `err.message` cru na exceção que chega ao
cliente**: o `catch` do `fetch()` para o CMSaaS (erro de rede/DNS) montava a mensagem de
`CnpjLookupUnavailableError` com `err.message` interpolado; `CnpjEnrichmentService.lookup()`
propaga essa mensagem via `ServiceUnavailableException`, e `AllExceptionsFilter` manda
`message` cru na resposta — e `POST /cnpj-enrichment/lookup` é público. Corrigido: a causa real
vai só para `logger.warn()` do servidor; o cliente recebe a mesma frase fixa que os outros dois
estados de indisponibilidade deste arquivo já usavam ("o enriquecimento de CNPJ está
indisponível agora — tente novamente em instantes"), nos dois caminhos (público e autenticado,
porque os dois passam pela mesma função). Prova real: chamada direta a `fetchCnpjFromDataProxy`
com a chave de instalação real e `baseUrl` numa porta fechada (`127.0.0.1:59999`) — a causa real
("fetch failed"/ECONNREFUSED) aparece no log do `Logger` do Nest, a mensagem do erro devolvido é
a frase fixa. Detalhe em `/tmp/obra-f2/X2C-retorno.md`.

**Achado Médio #2 — `lookup` anônimo gastava a mesma cota/chave do uso autenticado no
CMSaaS**: `POST /cnpj-enrichment/lookup` não tinha `PostInstallAuthGuard` (só `extract` tinha,
desde CMCRM-P3-002 na Fase 3) — era público PARA SEMPRE, não só durante o wizard de Setup, e
`SimpleRateLimitGuard` (20/min por IP) dava a MESMA cota, isolada por IP, a quem não tem sessão
e a quem tem. Mapeamento real de quem chama `lookupCnpj()` (componente único
`CnpjEnrichmentField.tsx`): `OrganizationStepPage.tsx` (wizard, sem sessão, correto ser
anônimo) e `CreateCompanyDialog.tsx`/`ImportCompaniesDialog.tsx` (dentro de `/app`, que
`shell.tsx` já exige sessão para renderizar — só que o front nunca anexava o token nessa
chamada específica). Corrigido com o MESMO padrão que `extract` já usa, sem decisão de produto
nova:
- `lookup` ganhou `PostInstallAuthGuard` — público só enquanto NENHUMA organização existe
  (wizard); a partir da primeira organização, exige sessão real.
- front (`api/cnpj-enrichment.ts::lookupCnpj`) passou a anexar `Authorization: Bearer` quando
  há sessão ativa (`getActiveUser()`), mesmo padrão que `extractCnpjFromDocument` já usava.
- novo guard `CnpjLookupRateLimitGuard` lê `request.tenantContext` (populado pelo
  `PostInstallAuthGuard`/`JwtAuthGuard` que roda antes) e aplica DOIS orçamentos isolados no
  mesmo `RateLimitBucketStore`: autenticado continua com 20/min por IP (o teto de sempre, só que
  num balde que não compete mais com o anônimo); anônimo cai para 5/min por IP E 30/min no
  TOTAL do caminho anônimo (teto global que não existia antes — o cenário medido era vários IPs
  abaixo do teto por IP, juntos esgotando a instalação).
- `extract` (guard e motivo diferentes — custo real de OpenAI, não orçamento do data-proxy) não
  foi tocado.

Prova: 22 testes de unidade novos/atualizados (`cnpj-lookup-rate-limit.guard.spec.ts` — cota por
IP, cota global, isolamento autenticado/anônimo; `data-proxy-client.spec.ts` — mensagem fixa ao
cliente, causa real só no log). Typecheck e eslint de `apps/api`/`apps/web` limpos. Detalhe em
`/tmp/obra-f2/X2C-retorno.md`.

## TAREFA UIF (obra do roadmap, Fase 2) — achados da revisão de interface independente aplicados em C2 e C4 (29/10/2026)

Captura 1850×1000 do `agent-master` no dev integrado, 6 achados, nenhum bloqueante. Nenhuma
migration, nenhuma mudança de API — todos de apresentação. Detalhe completo (o que cada item
faz, de onde vem o dado, quem consome, invariante, como volta atrás) em
`/tmp/obra-f2/UIF-analise.md`.

**Achado 1 — hierarquia de status na lista de sugestões (C2)**: a aba de Enriquecimento mostrava
TODAS as sugestões (decisão de C2, mantida) na ordem `field asc, created_at desc`
(`opportunity-enrichment-suggestions.service.ts:213-214`) — uma `superada` (lixo histórico da
decisão C2-4) podia aparecer antes de uma `sugerido` (que exige ação), só por ordem alfabética
de campo. Corrigido no FRONTEND (`EnrichmentSuggestionsPanel.tsx`), não no `orderBy` do
backend: o recolhimento de `superada` num bloco "Histórico (N)" é estado de UI (aberto/fechado),
não propriedade de query SQL. Lista principal agora ordena `sugerido` → `aceito`/`rejeitado`
(mesmo nível) → nada de `superada`; `superada` vai para "Histórico (N)", recolhido por padrão.

**Achado 2 — sugestão pendente com valor igual ao atual (C2)**: quando `suggestion.value` já é
igual ao campo atual (ex. IA confirma "Pregão Eletrônico" já cadastrado), a tela agora mostra
"(igual ao valor atual)" ao lado do valor sugerido — Aceitar/Rejeitar continuam visíveis e
exigindo decisão explícita (decisão do dono, texto do contrato), nunca aplicados por omissão.

**Achado 3 — proveniência no vocabulário da C4 (C2)**: nova linha abaixo de "Sugerido",
`{data} · {origem}`, mesmo formato da coluna SOW/poder de compra da C4. Decisão de execução
registrada: `source: "ia"` usa o MESMO texto literal da C4 ("Gerado por IA"); `source: "cnpj"`
NÃO usa esse texto — é consulta determinística à Receita Federal
(`EnrichmentService.proposeIrregularRegistrationRisk`), não IA; chamar isso de "Gerado por IA"
inventaria proveniência. `confidence` não aparece — nunca é populada (ADR, mapa C2 item c) e
nem está exposta no DTO desta tela; não foi adicionada coluna nem valor inventado.

**Achado 4 — densidade da célula SOW/Poder de compra sem estimativa (C4)**: quando os dois
(`sowPercent`/`purchasingPowerLevel`) são nulos, a célula agora mostra UMA linha ("Sem
estimativa"), em vez de repetir "sem estimativa" duas vezes — maioria das linhas na base hoje
(58 de 74 empresas de prova, ver `C4-retorno.md`). Com qualquer um dos dois preenchido, a célula
continua mostrando as duas linhas completas + proveniência (valor + confiança + data + "Gerado
por IA"), como a decisão C4-6 já exigia — nenhum comportamento de filtro/ordenação por "sem
estimativa" foi tocado.

**Achado 5 — dois caminhos de ordenação para a mesma coluna (C4)**: o cabeçalho "SOW / Poder de
compra" tinha ordenação própria em memória (TanStack, só a página carregada, nulos primeiro em
asc) competindo com o seletor "Ordenar" (query real no backend, nulos sempre ao fim, decisão
C4-6). Decisão de execução registrada: o SELETOR fica como único caminho — é o único que já
implementa a regra do dono corretamente; reimplementar a mesma regra no `accessorFn` duplicaria
regra de negócio em dois lugares. Cabeçalho perdeu `enableSorting` (mesmo mecanismo que a coluna
"Enriquecer" já usa) — mantém o rótulo, perde clique/`aria-sort`. As outras colunas da tabela não
foram tocadas.

**Achado 6 — foco visível em Aceitar/Rejeitar/Desfazer (C2)**: o `Button` de
`pages/opportunities/ui.tsx` não tinha nenhuma classe `focus-visible` (falha WCAG 2.4.7) — quem
navega por teclado não via onde o foco estava nesses três botões. Corrigido com o padrão JÁ
existente na pasta (`ui.tsx`, botão de fechar do `Dialog`:
`focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent
focus-visible:-outline-offset-2`), aplicado via `className` só nos três botões nomeados pelo
achado — não no componente `Button` partilhado, que outras abas da oportunidade
(`PresalesPanel`, `StakeholdersPanel` etc., fora do escopo desta revisão) também importam.
Registrado como defeito estrutural a corrigir na raiz numa tarefa futura dedicada a
acessibilidade transversal.

**Testes (área web, uma vez)**:
```
src/pages/opportunities/EnrichmentSuggestionsPanel.test.tsx   14 passed (8 já existentes + 6 novos)
src/pages/opportunities/OpportunityDetailPage.test.tsx        13 passed (regressão, baseline C2)
```
`tsc --noEmit` (apps/web): limpo. `eslint` nos 3 arquivos tocados: 0 erro, 0 warning novo (os 8
warnings pré-existentes de `CompaniesPage.tsx`, nested-ternary/react-hooks/incompatible-library,
conferidos linha a linha contra a versão base — mesmos 8, só deslocados pelas linhas novas).
`CompaniesPage.tsx` não tem teste de frontend próprio (confirmado por grep antes de escrever
este item — nenhum `.test.tsx` importa o componente); a prova de regressão dele é
`tsc`/`eslint` limpos + os testes de backend da C4 (`companies-sow-purchasing-power-list.spec.ts`,
`account-intelligence-sow-purchasing-power.spec.ts`), intocados por este diff.

Nenhum arquivo de API/schema/migration tocado. Nenhuma lacuna de regra de negócio — os pontos
"diga onde e por que" (achado 3) e "escolha e justifique" (achado 5) são decisões de execução
que o próprio contrato autorizou, registradas acima e em `/tmp/obra-f2/UIF-analise.md`.


## QA E2E das demos (08/11/2026) — U-CRMA-19 — `GET /users` parava de vazar e-mail/perfil para qualquer autenticado (CMCRM-019)

Achado do QA de ponta a ponta nas demos, trilha 1b (`qa-f1-cmcrm-t1b`): `GET /users` ficava só
atrás de `JwtAuthGuard`, sem `OrgAdminGuard`, e devolvia a linha inteira (e-mail, role, perfil de
permissão, motivo de desativação, `isMasterEmail`) para QUALQUER usuário autenticado — diferente
de `approval-tiers`/`pipelines`, que já separam leitura de negócio (qualquer autenticado) de
escrita administrativa (`OrgAdminGuard`).

Não dava para simplesmente pôr `OrgAdminGuard` na rota: o MESMO path (`apps/web` já fixo, sem
`includeInactive` ou com `includeInactive=true`) alimenta dois usos reais — o seletor de
responsável em Oportunidades/Tarefas/Empresas/Leads/Equipes/Alçadas/Pipelines/Meu Dia (qualquer
autenticado, só precisa de id/nome) e a tela de Administração (listagem completa, só
`org_admin`). Solução: `UsersListAdminGuard` novo
(`apps/api/src/modules/users-teams/users-list-admin.guard.ts`) decide por `includeInactive` na
query — sem o parâmetro, deixa passar; com `includeInactive=true` (o único caso real que já
usava esse parâmetro, a tela de Administração), delega para o `OrgAdminGuard` de verdade, sem
duplicar a checagem de role. `UsersTeamsService.listUsers` passou a devolver duas projeções: sem
`includeInactive`, só `id`/`name`/`teamId`/`teamName`; com `includeInactive=true`, a linha
completa de antes.

`teamId`/`teamName` ficaram na projeção mínima apesar de não constarem no pedido original
("projeção reduzida: id, nome"): `analytics.service.ts` e `economic-groups.service.ts` chamam
`UsersTeamsService.listUsers` direto (sem HTTP, nunca passam pelo guard novo) e dependem desses
dois campos para agrupar métricas por equipe — removê-los quebraria esses dois módulos (typecheck
confirmou, `tsc` apontou os 5 call sites de `analytics.service.ts`). Nenhum dos dois campos é o
dado sensível apontado no achado (que é e-mail/role/perfil), por isso ficou.

Prova: `apps/api/test/integration/users-teams.spec.ts` — membro e admin recebem só `id`/`name`/
`teamId`/`teamName` em `GET /users` sem `includeInactive`; membro recebe 403 em
`GET /users?includeInactive=true` (mesma mensagem do `OrgAdminGuard`); admin continua recebendo a
listagem completa (e-mail incluído) com `includeInactive=true`. `tsc --noEmit` de `apps/api`
limpo.


## QA E2E das demos (08/11/2026) — U-CRMA-02 completada — `updateUserAssignment` também vazava password_hash (CMCRM-002)

Achado novo da revisão de segurança independente feita na própria trilha 1b (registrado em
`/tmp/f1-cmcrm1b-a.txt` quando ainda não tinha unidade própria): `updateUserAssignment`
(`PATCH /users/:id/assignment`) usava o MESMO `.returningAll()` que `inviteUser` usava antes da
U-CRMA-02 — a linha inteira de `users`, password_hash incluso, no corpo da resposta HTTP. O dono
determinou que este achado completa a U-CRMA-02 em vez de abrir unidade nova, por ser o mesmo
defeito em outro ponto.

Troquei por `.returning(["id", "team_id as teamId", "permission_profile_id as permissionProfileId"])`
— nenhum chamador lê o corpo desta resposta (`updateUserAssignment` em
`apps/web/src/api/users-teams.ts` tipa o retorno como `Promise<unknown>` e nenhuma tela usa o
valor), então a lista é só o suficiente para confirmar o resultado.

Prova: novo teste em `apps/api/test/integration/users-teams.spec.ts` — `PATCH /users/:id/assignment`
por um org_admin não devolve `password_hash`/`must_change_password`/`password_changed_at`.


## QA E2E das demos (08/11/2026) — U-CRMB-01 completada — `SessaoPendenteGuard` também aceitava sessão revogada (CMCRM-040)

Achado novo da U-CRMB-01 original (registrado em `/tmp/f1-cmcrm1b-a.txt`): `sessao-pendente.guard.ts`
é uma cópia deliberada do `JwtAuthGuard` DE ANTES da correção de CMCRM-040 — usado só por
`POST /auth/change-password` e `GET /auth/password-policy` (as duas rotas que precisam funcionar
com a senha pendente) — e tinha a mesma lacuna: nunca consultava `user_sessions` nem o
`SessionRevocationCache`. Um token cuja sessão foi revogada (logout, troca de senha) continuava
entrando nessas duas rotas até expirar por conta própria. O dono determinou que este achado
completa a U-CRMB-01 em vez de abrir unidade nova.

Corrigido com a MESMA checagem que o `JwtAuthGuard` já tinha (`sessaoRevogada(sid)`, mesmo
`SessionRevocationCache` compartilhado — nunca duas fontes de verdade sobre revogação). Mantive
o padrão de duplicação deliberada que o próprio arquivo já documentava para a verificação de
claims (guard separado, não um decorator de exceção lido pelo `JwtAuthGuard`), em vez de extrair
uma abstração nova não pedida pelo contrato.

Prova: novo teste em `apps/api/test/integration/auth-session-revocation.spec.ts` — `GET
/auth/password-policy` com o access token antigo devolve 401 depois do logout (mesmo padrão do
teste já existente para `GET /session` via `JwtAuthGuard`).


## QA E2E das demos (08/11/2026) — Item B — `license_verified_at`: heartbeat passa a declarar QUANDO a licença verificou de verdade (lacuna da U-INT-03-cmcrm/INT-025, 42b4035)

A trilha 1 (`qa-f1-cmcrm-t1`, commit `42b4035`) implementou `applied_license` no heartbeat mas
devolveu `verified_at` sempre `null` como lacuna — faltava coluna nova em
`platform_installation_status` e migration estava fora do mandato daquela sessão (a faixa de
migrations desta fase é da `qa-f1-cmcrm-t1b`, ver `docs/08-PENDENCIAS.md`). Fiz merge de
`forge/qa-f1-cmcrm-t1` nesta branch para trazer `heartbeat-payload.ts`/`cmsaas-client.ts` antes
de fechar a lacuna.

Migration 0095: `license_verified_at timestamptz` nullable em `platform_installation_status`.
`runCmsaasHeartbeat` (`activities.ts`) grava `new Date().toISOString()` nesta coluna SÓ quando
`licenseVerified` é `true` NESTA rodada (assinatura Ed25519 verificou de verdade) — numa falha de
rede ou assinatura inválida, a coluna fica como estava (nunca avança, nunca é limpa para `null`).
Não usei `last_heartbeat_at` (avança em toda tentativa, verificada ou não) nem `license_verified`
isolada (viraria `false` sem preservar QUANDO foi a última verificação boa) — os dois eram
exatamente o que a lacuna original já tinha descartado como aproximação errada.
`montarLicencaAplicada` (`heartbeat-payload.ts`) agora lê `license_verified_at` e só reporta o
valor quando `license_verified` da MESMA linha também é `true` (mesmo critério dos outros campos
de `applied_license` — não verificada é stale demais para confiar).

`EXPECTED_MIGRATIONS`/`TOTAL_DE_MIGRATIONS` (apps/api e packages/db, respectivamente) foram para
95: achado um drift PRÉ-EXISTENTE nesta branch (a migration 0094 da U-CRMA-04, 723901f, tinha
subido o contador real para 94 sem atualizar a constante, que ainda estava em 93) — corrigido
junto com a 0095, pela mesma razão que a C68B já registrou para este mesmo par de constantes
("sobe a cada migration nova. Vive aqui e em [...] — os dois precisam subir juntos").

Prova: `infra/temporal/test/heartbeat-applied-license.spec.ts` — `verified_at` reflete
`license_verified_at` em ISO 8601 quando a linha verificou; fica `null` quando `license_verified`
da mesma linha é `false`, mesmo com `license_verified_at` preenchida de uma verificação anterior.
Reversibilidade da migration provada por `packages/db/test/migrations-roundtrip.spec.ts` (round-trip
completo down-all+up, 95 migrations) e `apps/api/test/migrations/migrate-lifecycle.spec.ts`.

## QA E2E das demos (08/11/2026) — U-CRMA-24 — D-GANHO-PERDA: regra real para marcar oportunidade como ganha/perdida (CMCRM-027)

**Decisão do dono, 08/11/2026 (D-GANHO-PERDA):** GANHO exige valor > 0 e data de fechamento;
PERDA exige motivo de uma LISTA FECHADA; o histórico já gravado fica INTOCADO — a regra vale
só para a transição nova.

Antes desta correção, `OpportunitiesService.moveStage` (`opportunities.service.ts`) só exigia
`outcomeReason` não-vazio para mover para uma etapa tipo `perdida`, e nada para `ganha` — dava
para ganhar direto de "Novo Lead" sem valor nem data, e perder com motivo de 1 caractere (`"*"`).

Implementação: ao mover para etapa tipo `ganha`, o serviço agora recusa (400) se o valor
persistido da oportunidade não for > 0, ou se não houver `expectedCloseDate` (da própria
oportunidade ou enviado no mesmo request) — não existe uma coluna "closedAt" de usuário; o
fechamento real é sempre inferido depois, pela primeira transição em
`opportunity_stage_history` (`listClosed`, linhas ~183-234), então "data de fechamento" aqui é
o único campo de data que o usuário de fato controla antes de fechar.

Ao mover para etapa tipo `perdida`: se a organização já tiver ao menos um termo ATIVO em
`taxonomy_terms` com `kind = 'loss_reason'` (mecanismo que já existia, nascido vazio de
propósito — ver comentário de `organizations/taxonomy.seed.ts`), `outcomeReason` precisa bater
(case-insensitive, aparado) com o `label` de um desses termos, e o erro 400 lista os aceitos.
Enquanto a lista estiver vazia, continua texto livre, mas com no mínimo 3 caracteres — fecha a
lacuna do motivo de 1 caractere sem inventar uma taxonomia que o dono não escolheu.

Guardado o grão: `opportunities.outcome_reason` continua guardando o TEXTO (label), não o
`slug` do termo — a única coluna que já existia para a linha, e todos os consumidores
(`OpportunityCard`, `OpportunityDetailPage`, `analytics.service.ts` `lossReasons`) já leem/
agrupam por esse texto direto; trocar para slug exigiria join extra em cada um deles para
mostrar o rótulo de volta, sem necessidade real.

"Histórico já gravado fica intocado": a validação está só em `moveStage` (a função que decide
uma transição NOVA) — nenhuma leitura (`findById`, `listClosed`, relatórios) foi tocada, então
uma oportunidade antiga ganha com valor 0 continua aparecendo exatamente como antes.

Prova: `apps/api/test/integration/opportunity-stage-outcome-rules.spec.ts` — 8 casos (ganha sem
valor recusa, ganha sem data recusa, ganha válida aceita; perdida com motivo de 1 caractere
recusa quando não há lista, perdida com motivo livre aceita quando não há lista, perdida fora
da lista recusa quando há lista cadastrada, perdida com motivo da lista aceita; e uma
oportunidade "legada" marcada ganha com valor 0 direto no banco, sem passar por `moveStage`,
continua legível por `findById`).

## QA E2E das demos (08/11/2026) — U-CRMA-23 — Detalhe da oportunidade ganha Ganhar/Perder/Editar + confirmação no Avançar (CMCRM-026); Excluir fica como lacuna

O achado (CMCRM-026) descrevia a tela de detalhe como só tendo "Avançar" (sem confirmar, e só
entre etapas `aberta` — ganho/perda só existiam arrastando o cartão no Kanban), com a causa
dependendo do CMCRM-041. O CMCRM-041 já estava corrigido pela F1 (`4a1efee`, `findNextOpenStage`
filtrado por `pipelineId`) antes desta sessão começar — confirmado lendo o código, não suposto.

Implementado em `OpportunityDetailPage.tsx`:
- `findOutcomeStage(stages, opportunity, "ganha" | "perdida")` — mesmo filtro por `pipelineId`
  do `findNextOpenStage`, para os botões novos "Ganhar"/"Perder".
- "Avançar" deixou de mover direto no primeiro clique: toda mudança de etapa (avançar, ganhar,
  perder) agora abre o MESMO diálogo de confirmação que antes só aparecia quando faltava campo
  obrigatório (`pendingAdvance`/`PendingAdvanceBlock`) — mensagem genérica ("Confirmar mudança
  para X?"), não mais "faltam dados obrigatórios" (que ficava errada quando não faltava nada).
- "Ganhar" também pede a data de fechamento inline (D-GANHO-PERDA, mesma decisão da U-CRMA-24)
  — o campo aparece no mesmo formulário mesmo quando a etapa não tem
  `requiresExpectedCloseDate` marcado na configuração do pipeline, porque a exigência agora é
  do backend (`moveStage`), não do pipeline. Não adicionei um campo de "valor" neste diálogo:
  não havia um antes, e corrigir valor é papel do "Editar" novo, não de um formulário de
  confirmação de etapa.
- "Editar" (botão novo): chama `updateOpportunity` (`PATCH /opportunities/:id`), que já existia
  no cliente da API (`apps/web/src/api/opportunities.ts`) sem NENHUMA tela que o chamasse —
  confirmado por busca no repositório inteiro. Campos: nome, valor, origem. Deliberadamente SEM
  `companyId`/`dealType` (reclassificar já tem o botão dedicado "Mover para…", que grava
  histórico — editar não deve pular essa trilha) e SEM `ownerUserId` (reatribuir dono tem fluxo
  próprio, a fila de oportunidades sem dono, com seu próprio controle de quem pode atribuir —
  ver `opportunities.service.ts`, `perfilPodeAtribuir`; editar aqui não deveria bypassar esse
  controle).

**"Excluir" NÃO foi implementado — divergência da causa, devolvida em vez de improvisada
(regra 2 do contrato f2-cmcrm2-a).** O achado pedia "reaproveitar os diálogos do Kanban" para
Editar/Excluir, mas medido no código: o Kanban (`OpportunitiesPage.tsx`) não tem diálogo de
Editar nem de Excluir — move oportunidade só por arrastar entre etapas. E não existe NENHUM
endpoint de exclusão de oportunidade no backend (`@Delete` existe em 14+ outros módulos —
teams, products, stakeholders, sales-targets etc. — mas nunca em `opportunities.controller.ts`).
Dado que "oportunidade" é a entidade cujo histórico sustenta win rate, ciclo de vendas e motivo
de perda agregado (`analytics.service.ts`) — os mesmos consumidores que a U-CRMA-24 já tratou
com cuidado para não quebrar —, a ausência de exclusão não parece lacuna de implementação:
parece a MESMA cautela deliberada que já protege `outcome_reason`/valor histórico noutros
pontos do produto. Inventar agora um endpoint de exclusão (soft ou hard) seria fabricar decisão
de negócio sem o dono (mesmo princípio já registrado para `loss_reason` nascer vazio, ver seed
de taxonomias). Recomendação para o dono decidir, se quiser mesmo um "Excluir": soft-delete
(coluna `deleted_at`, nunca `DELETE` físico), restrito a `org_admin`, bloqueado para
oportunidade já `ganha`/`perdida` (quebraria os agregados de relatório), com confirmação
explícita e linha de auditoria — e então um U-CRMA-23b trataria só essa parte.

Prova: `apps/web/src/pages/opportunities/OpportunityDetailPage.test.tsx` — 18 testes (4 novos:
Ganhar exige e aceita data de fechamento; Perder exige e aceita motivo; Ganhar/Perder não
oferecem etapa de outro pipeline; Editar chama `updateOpportunity` com nome/valor/origem, sem
tocar dono nem pipeline — mais 3 testes pré-existentes atualizados para a confirmação agora
sempre exigida no Avançar, sem mudar a regra que eles já verificavam).

## QA E2E das demos (08/11/2026) — U-CRMA-13 — "Em risco" passa a mostrar o mesmo número em Oportunidades e Relatórios (CMCRM-013)

Achado: o KPI "Em risco" de `OpportunitiesPage.tsx` e o de Relatórios (`ReportsPage.tsx`,
aba Pipeline em risco) citavam o mesmo rótulo com DUAS regras diferentes — Oportunidades
recalculava no front com `opportunityRiskLevel` (`format.ts`, heurística local de
risks/stageKey), Relatórios lê `GET /analytics/pipeline-risk`, que usa a avaliação ponderada
do servidor (`assessOpportunityRisk`, `risk-assessment.ts`: fatores com peso, incluindo risco
declarado, situação cadastral e silêncio). No ambiente de QA isso dava "Relatórios = 3,
Oportunidades = 1 de 3".

Decisão aplicada (escolha do agent-master pela recomendação do achado): ELEGER a regra do
servidor como única fonte do KPI, sem renomear rótulo nem badge. `OpportunitiesPage.tsx` agora
busca `getPipelineRisk()` (mesma chamada que Relatórios já fazia) e usa `items.length` para o
"Em risco" da faixa "Carteira de negócios" (`emRiscoServidor`, passado a
`resumirCarteiraDeNegocios`). Os badges por linha (Kanban/tabela/detalhe) CONTINUAM usando a
heurística local de `format.ts` — não estavam no achado e mudar a régua de severidade de 3
níveis para a de 4 níveis do servidor é decisão de UI maior, fora do escopo desta unidade.

Prova: `apps/web/src/pages/opportunities/OpportunitiesPage.test.tsx` (teste novo) — 3
oportunidades abertas, 2 delas `stageKey: "novo-lead"` (a heurística local do front conta só
1 como risco); `getPipelineRisk` mockado devolvendo os 3 itens, como o servidor devolveria de
verdade. A tela mostra "3 de 3 abertas", não "1 de 3" — confirmado que o teste falha
(mostra "1 de 3 abertas") se o conserto for revertido.

## QA E2E das demos (08/11/2026) — U-CRMA-14 — `opportunities.origin` vira lista fechada + migração consolida as grafias existentes (CMCRM-014)

Achado: `opportunities.origin` sempre aceitou texto livre (`CreateOpportunityDto.origin` era
`@IsString()` puro), enquanto `leads.origin` já era lista fechada em código (`LEAD_ORIGINS`)
desde antes desta fase. Resultado: a mesma origem virava duas (ou mais) chaves num `GROUP BY
origin` sempre que alguém digitava "Indicacao" numa oportunidade e "Indicação" noutra — a
pizza de origem do Meu Dia e a distribuição por origem de Relatórios contavam a mesma origem
como coisas diferentes.

Decisão aplicada — **D-LEGADO (dono, 08/11/2026)**: "origem vira LISTA FECHADA na escrita +
MIGRAÇÃO que consolida as variantes existentes."

- **Lista fechada**: `OPPORTUNITY_ORIGINS` (novo arquivo
  `apps/api/src/modules/opportunities/dto/opportunity-origins.ts`) = os 9 slugs de
  `LEAD_ORIGINS` (`leads/dto/create-lead.dto.ts`) + `"lead-convertido"`. O 10º valor é
  necessário porque `LeadsService.convert()` sempre grava `origin: "lead-convertido"` na
  oportunidade nascida de um lead (decisão anterior a esta unidade, não revisitada aqui) — sem
  ele na lista, a própria conversão de lead quebraria. `CreateOpportunityDto.origin` passa a
  `@IsIn(OPPORTUNITY_ORIGINS)` (era `@IsString()`); `UpdateOpportunityDto` herda a mesma regra
  via `PartialType`.
- **Migração (0103)**: normaliza `opportunities.origin` existente por
  `lower(trim(origin))` contra os slugs conhecidos e seus acentos mais comuns (ex.
  "Indicação"/"indicação" → `indicacao`) e só então acrescenta o `CHECK`
  `opportunities_origin_ck` (mesmo idioma de `opportunities_deal_type_ck`, migration 0052).
  Uma origem que não bate com NENHUM slug conhecido cai em `'manual'` — no dev, uma única linha
  (um título de projeto de fixture de E2E gravado por engano no campo errado, não uma variante
  de grafia de origem real); nenhuma categoria nova foi inventada sem o dono.
- **Normalização na agregação**: `today-overview.service.ts` (pizza do Meu Dia) e
  `analytics.service.ts` (`distributionByOrigin`, Relatórios) passam a rotular pelo slug via
  `opportunityOriginLabel()`, não mais pelo valor bruto da coluna — senão, após a migração, as
  duas telas passariam a mostrar o SLUG ("indicacao") em vez do rótulo pt-BR ("Indicação"),
  uma regressão de leitura que a origem livre não tinha.
- **UI**: `CreateOpportunityDialog.tsx` e o formulário "Editar" de `OpportunityDetailPage.tsx`
  trocam o `<input>` de texto livre por `<select>` com as 9 opções (sem `"lead-convertido"`,
  que só o sistema grava); a ficha (`OpportunityDetailPage.tsx`) e o QuickView mostram o rótulo
  via `opportunityOriginLabel()`, não mais o slug/valor bruto.
- Fora de escopo (não tocado, não era o achado): os badges "Em risco" por linha e a régua de
  severidade de `format.ts` (achado CMCRM-013/U-CRMA-13, unidade separada); a origem continua
  OPCIONAL (não virou campo obrigatório).

**EXPECTED_MIGRATIONS**/**TOTAL_DE_MIGRATIONS** (95→96) atualizados nos dois lugares que têm
que subir juntos (`apps/api/test/migrations/migrate-lifecycle.spec.ts`,
`packages/db/test/migrations-roundtrip.spec.ts` — lição já registrada da integração CMI1).

Prova (migração — contagem por origem antes/depois no banco de teste):
`packages/db/test/migrations-roundtrip.spec.ts`, teste novo. Volta para antes da 0103, grava
direto por SQL 4 oportunidades com origin = "Indicação", "indicacao", "INDICACAO  " (3
grafias da mesma origem) e "Projeto TR Grupo X" (desconhecida); ANTES da migração: 4 chaves
distintas. Aplica só a 0103; DEPOIS: 2 chaves — `{ origin: "indicacao", total: "3" }` e
`{ origin: "manual", total: "1" }`. Confirmado que o teste falha (a 0103 nem aplica — o
`CHECK` rejeita a própria tabela: "check constraint... is violated by some row") se a parte de
normalização da migration for removida. O mesmo teste prova o `CHECK` fechando a lista: um
INSERT direto com `origin: "Indicação"` depois da 0103 é rejeitado
(`opportunities_origin_ck`).

Prova (validação da lista): `apps/api/test/unit/opportunity-origin.spec.ts`, teste novo — 15
casos (`it.each`), os 9 slugs de `OPPORTUNITY_ORIGINS` + `"lead-convertido"` aceitos,
"Indicação"/"INDICACAO"/"outro-qualquer"/"" rejeitados pelo `CreateOpportunityDto`, e origin
omitido continua válido (campo opcional).

**Ajuste (f2-cmcrm2-g, 09/11/2026)**: achado devolvido em f2-cmcrm2-f — a lista fechada não
aceitava `"presales"`, que é o default que `criarOportunidade` (integração PreSales,
`presales-inbound.service.ts`) grava quando o contrato não manda `origin` explícito (caso
comum). Como a 0103 ainda não tinha sido aplicada em banco nenhum fora do teste efêmero desta
fase, o conserto foi feito na PRÓPRIA 0103 (CASE de consolidação + `CHECK`), não numa migração
nova, e em `OPPORTUNITY_ORIGINS`/`OPPORTUNITY_ORIGIN_LABEL` (`opportunity-origins.ts` e a cópia
em `apps/web/src/api/opportunities.ts`), rótulo "PreSales". Mesmo tratamento de
`"lead-convertido"`: fica de fora das opções escolhíveis no formulário (nunca é o usuário quem
escolhe), mas aparece no rótulo e, condicionalmente, como opção extra no `<select>` da ficha
quando a oportunidade já nasceu com essa origem (`OpportunityDetailPage.tsx`). Varredura das
demais origens que o produto grava hoje (conversão de lead, importação, API pública, ações de
IA) não achou nenhuma outra faltante — os únicos dois pontos que fazem `insertInto("opportunities")`
no backend são `opportunities.service.ts` (DTO validado por `OPPORTUNITY_ORIGINS`) e
`presales-inbound.service.ts` (porta de máquina, só este valor). Prova: nova `it` em
`presales-inbound-create-opportunity.spec.ts` ("grava origin=presales quando o PreSales nao
manda origin explicito") e novo caso `"presales"` em `migrations-roundtrip.spec.ts`.

## QA E2E das demos (08/11/2026) — U-CRMA-08 — varredura fecha `ai_runs` presas em 'em_execucao' quando o worker do Temporal morre no meio (CMCRM-008)

Achado: `ai_runs` nasce 'em_execucao' e só fecha quando o worker do Temporal conclui e escreve
de volta. `finishAiRunOnWorkflowFailureActivity` (achado real de 13/10/2026) já fecha o caso
comum — retry esgotado DENTRO do próprio workflow, que ainda está de pé para rodar o próprio
`catch`. O que faltava: se o WORKER morre (container reciclado, OOM, incidente) ANTES de
chegar lá, nada mais reconciliava a linha contra o status real do workflow — ela ficava
'em_execucao' para sempre. Foi assim que 2 execuções reais de `inteligencia-conta` ficaram
presas desde 24/09/2026 (ainda presas no QA de 08/11, já com o conserto de 13/10 em produção —
prova de que aquele conserto não cobria este caso).

Nota: já existia uma "janela de abandono" (`ABANDONED_JOB_WINDOW_MS`,
`apps/api/src/modules/jobs/jobs.service.ts`, achado de 24/09/2026) — mas ela só REINTERPRETA a
leitura em 2 lugares (`JobsService.listMyActiveAiJobs`, `AccountIntelligenceService.getPanel`),
nunca escreve no banco. Os outros consumidores do achado (Auditoria de IA, Consumo de IA,
expurgo, métricas) continuavam vendo a linha como presa para sempre, porque a coluna real
nunca fechava.

Conserto: `expireStuckAiRunsActivity` (nova, `infra/temporal/src/activities.ts`) — varredura
que, para toda run 'em_execucao' mais velha que `AI_RUN_EXPIRATION_WINDOW_MS` (mesma janela de
`ABANDONED_JOB_WINDOW_MS`, duplicada de propósito — `infra/temporal` não é dependência de
workspace de `apps/api`), consulta o workflow real no Temporal (`ai-agent-run-<runId>`, mesmo
`workflowId` determinístico de `AiAgentsTemporalClientService.startRun`):
- `RUNNING` de verdade → NÃO fecha (não é lixo, é só um agente lento; decorrer do tempo não é,
  por si só, motivo para fechar nada).
- Qualquer outro status, ou workflow não encontrado → fecha como `'falha'` (mesmo vocabulário
  de `finishAiRunOnWorkflowFailureActivity`, já reconhecido por `AdminAiRunsPage.tsx`/
  Auditoria de IA), com o status real do Temporal no motivo. **Nunca `'concluido'`** —
  decorrer do tempo não é evidência de sucesso.

Infra nova (mesmo molde de `pipelineHealthSnapshotWorkflow`/`ensure-health-snapshot-schedule.ts`):
`expireStuckAiRunsWorkflow` (workflows.ts) e `ensure-ai-run-expiration-schedule.ts` (Schedule
`cmcrm-ai-run-expiration`, a cada 10min — mais frequente que a retenção porque uma run presa
trava tela, não é um expurgo em dias). **O script NÃO foi executado** (criaria um Schedule
real no Temporal do dev, fora do que este contrato autoriza nesta branch — registrar o
Schedule de verdade é passo do adm-rede, à parte).

Migração nova (0104, só o arquivo — Passo 0 do contrato): a varredura é cross-tenant por
natureza (precisa achar runs presas em QUALQUER organização antes de decidir) — `ai_runs`
nunca tinha policy de RLS para a conexão `app.is_scheduler` (`withScheduler()`), então o
`SELECT` cross-tenant lia zero linhas sem ela. Revisão consciente do risco (CMCRM-P3-005,
`with-scheduler-allowlist.spec.ts`, que já allowlista o ARQUIVO `activities.ts` — esta unidade
documenta aqui o uso NOVO dentro dele, não coberto por nenhuma revisão anterior): a policy
nova lê só `id`/`organization_id`, nunca `prompt`/`output`/`error_message`/`input_snapshot`; o
fechamento real por linha continua dentro de `finishAiRun()` (`withTenant`, organização certa).

Prova — sanidade dupla, as duas confirmadas nesta sessão (não só lidas no código): (1) com a
policy da migration 0104 neutralizada (`using (false)`), as 3 provas abaixo que deveriam fechar
ou pular uma run falham com "0 encontradas" — a varredura cross-tenant depende mesmo da policy
nova. (2) `infra/temporal/test/expire-stuck-ai-runs.spec.ts`, 4 testes novos, contra o banco de
teste real (`describeWorkflow` injetado, sem precisar de servidor Temporal):
- run presa (31min) + Temporal `"COMPLETED"` → fecha `'falha'`, motivo cita "COMPLETED", nunca
  `'concluido'`.
- run presa + Temporal não encontra o workflow → fecha `'falha'`, motivo cita "não encontrado".
- run presa + Temporal ainda `"RUNNING"` de verdade → continua `'em_execucao'`, não fecha.
- run recente (1min, dentro da janela) → nunca consultada no Temporal, continua `'em_execucao'`.

`EXPECTED_MIGRATIONS`/`TOTAL_DE_MIGRATIONS` (96→97) atualizados nos dois lugares que sobem
juntos (lição já registrada da integração CMI1).

## QA E2E das demos (08/11/2026) — U-CRMA-23 — D-EXCLUIR-OPORTUNIDADE: exclusão lógica de oportunidade (CMCRM-026)

Decisão do dono (08/11/2026), em resposta à divergência devolvida na primeira passada desta
unidade (pipeline/etapa só "Desativar", nunca excluir — ver U-CRMB-06 abaixo — levantou a
pergunta simétrica para oportunidade): oportunidade PODE ser excluída, mas só de forma
LÓGICA — nunca `DELETE` físico —, só pelo Administrador da Organização, e só enquanto
`status = aberta` (ganha/perdida não se desfazem). A excluída some das telas e dos
relatórios/agregados; a linha continua no banco.

Conserto: migration 0105 (`opportunities.deleted_at`, nulo = estado normal, + índice parcial
`opportunities_not_deleted_idx` para a leitura que filtra `deleted_at is null`).
`OpportunitiesService.remove()` (novo) — `DELETE /opportunities/:id`, atrás de `OrgAdminGuard`
(mesma guarda já usada por `PipelinesController`, Fase 22; `member` recebe 403 antes de chegar
no handler). Recusa com 400 se `status !== aberta`. Auditoria não é campo novo: o `UPDATE`
que grava `deleted_at` cai no trigger genérico `audit_opportunities` (migration 0013), que já
grava `old`/`new` completo em `audit_log` para toda escrita na tabela — nada para escrever
aqui além do próprio `UPDATE`.

Leitores de `opportunities` conferidos (doc comment do próprio arquivo diz "nenhum outro
módulo consulta esta tabela direto" — na prática vários bypassam o módulo; mapeados um a um):

- **Já filtravam por composição** (consomem só `OpportunitiesService.list/listClosed/
  listStageTransitions`, nunca a tabela direto): `AnalyticsService` (relatórios, KPI "Em
  risco", win rate, ciclo de venda, gargalo por etapa) — nenhuma edição necessária aqui, a
  exclusão já chega filtrada.
- **Passaram a filtrar `deleted_at is null` nesta unidade** (bypass real do módulo dono,
  consertado): `OpportunitiesService` (todo método de leitura: `list`, `listClosed` fica
  intocado de propósito — ver nota abaixo —, `selectDetail`/`findById`/`assertEditableInTransaction`/
  `update`/`reroute`/`moveStage`/`listStageTransitions`/`listUnassigned`/`assignUnassigned`/
  `listSlaEvents`), `SearchService.searchOpportunities` (busca global), `TodayOverviewService`
  (painel "Meu Dia": foco, distribuição por origem, ranking de equipe), `AccountFactsService`
  (Empresa 360/inteligência: saúde da conta, timeline de atividade recente, benchmarking de
  pares, "última atividade"), `PresalesService` (integração com o PreSales: valores sugeridos
  do edital, confirmação de acesso ao stream, etapa corrente ao despachar, contexto carregado
  para notificação/demanda — `carregarContexto` passou a 404 numa oportunidade excluída, mesmo
  comportamento de "não encontrada" que já tinha para id inexistente).
- **Não precisaram de edição** (não alcançáveis por uma oportunidade excluída, dado que só
  `status = aberta` pode ser excluída): `listClosed()` (filtra `status in (ganha, perdida)` —
  uma linha excluída nunca está aí), `opportunity-enrichment-suggestions.service.ts` (todo
  chamador passa primeiro por `assertEditableInTransaction`, já filtrado, na mesma transação).
- **Mapeados, NÃO editados nesta unidade** (escopo/tempo desta entrega; bypass do mesmo tipo,
  registrar como achado de arquitetura para unidade futura, não lacuna de regra de negócio):
  `ai-actions`/`ai-analysis`/`ai-autonomy`/`ai-action-execution` (Agentes de IA), `infra/
  temporal/src/ai/agent-runtime.ts` e `copilot-scoped-tools.ts` (runtime dos agentes),
  `infra/temporal/src/activities.ts` e `health/*-snapshot.ts` (SLA, snapshots de saúde),
  `calendar-events`, `dedup`, `enrichment`, `integrations/readai`, `opportunity-messaging`,
  `presales-inbound`, `proposals`, `value-trail`, `privacy/tenant-export`, `users-teams`. Uma
  oportunidade excluída é sempre `status = aberta` — qualquer um destes que leia `where
  status = aberta` sem checar `deleted_at` pode, hoje, voltar a contá-la num agregado de IA
  ou KPI operacional fora dos quatro consumidores já corrigidos.

Prova: `apps/api/test/integration/opportunity-logical-delete.spec.ts`, 3 testes novos, via
Supertest contra a rota real (`JwtAuthGuard` sobrescrito, `OrgAdminGuard` roda de verdade):
`member` → 403 (linha não toca `deleted_at`); `ganha` → 400, "ganha/perdida não se desfazem"
(linha intocada); `aberta` → 204, some de `GET /opportunities` e de `GET /opportunities/:id`
(404), e a linha continua no banco com `deleted_at` preenchido e `status` ainda `aberta`.

`EXPECTED_MIGRATIONS`/`TOTAL_DE_MIGRATIONS` (97→98) atualizados nos dois lugares que sobem
juntos.

### Fechamento (QA F2, 08/11/2026): os 14 leitores "mapeados, não editados" acima passam a filtrar

Fecha a lacuna deixada pela unidade acima — política de zero pendência, não pode ficar para
depois. Em vez de remendo por arquivo, ponto CENTRAL novo:
`whereOpportunityNotDeleted()` (`packages/db/src/query-scopes.ts`, exportado pelo pacote
`db`), um `.where("opportunities.deleted_at", "is", null)` reutilizável via `.$call()`
(idioma nativo do Kysely para compor condição em qualquer `SelectQueryBuilder`) — o mesmo
pacote que `apps/api` e `infra/temporal` já importam para `createDb`/`withTenant`, então um
helper só ali alcança os dois runtimes sem duplicar a condição.

Aplicado nos 13 dos 14 leitores mapeados que de fato exibem/contam a oportunidade em tela,
relatório ou ferramenta de IA: `ai-analysis` (cartões de variação mês a mês),
`ai-autonomy/automatic-action.service.ts` (dono da oportunidade-alvo de uma ação automática),
`calendar-events` (vínculo de evento à oportunidade), `enrichment` (sugestão de risco de CNPJ
irregular), `integrations/readai` (match de reunião por empresa+oportunidade única),
`opportunity-messaging` (as 2 queries de thread — já saíam filtradas por composição via
`OpportunitiesService.list`, o `.$call` novo filtra na origem, não só no `.filter` em JS
depois), `presales-inbound` (avanço de etapa via webhook; lista de oportunidades abertas da
empresa candidata), `proposals` (lista GLOBAL de propostas — `listByOpportunity`/`findById`
não precisaram, já validam via `OpportunitiesService.findById` antes), `value-trail`
(resolução da oportunidade ao registrar mudança de valor — defesa em profundidade: o chamador
real já garante não-excluída, mas o leitor não devia depender disso em silêncio),
`infra/temporal/src/ai/agent-runtime.ts` (11 tools de leitura do agente de IA — `get_opportunity`,
`list_my_opportunities`, `list_open_opportunities_summary`, `query_stage_bottlenecks`,
`query_pipeline_forecast`, `query_pipeline_hygiene` [SQL puro, `and deleted_at is null`
direto no texto — `.$call` não alcança `sql` puro], `list_company_proposals`,
`query_top_accounts`, `list_company_opportunities`, `list_my_stalled_opportunities`,
`list_my_pipeline_gaps`, `query_pipeline_snapshot`), `copilot-scoped-tools.ts` (as 2 tools do
Copiloto — listar oportunidades, achar proposta por empresa), `activities.ts` (SLA sweep —
`stalled`/`closingOverdue`, as 2 consultas que decidem alerta/reatribuição; e o vínculo
documento→oportunidade do enrichment por IA; e o match automático de reunião do Read.ai por
domínio+oportunidade única), `health/pipeline-health-snapshot.ts` (10 subconsultas SQL puro
do snapshot de pipeline) e `health/account-health-snapshot.ts` (filtro movido para a condição
do `left join`, não para o `where` — um `where o.deleted_at is null` solto dropparia a conta
inteira da agregação quando a única oportunidade dela estivesse excluída; a condição no join
preserva a conta com contagem zero, que é o comportamento certo de `left join`).

**Exceções deliberadas, sem edição:**
- `queryWinRateSeries` (`agent-runtime.ts`, SQL puro) — filtra `status in ('ganha', 'perdida')`;
  uma oportunidade excluída só existe com `status = 'aberta'` (`OpportunitiesService.remove()`
  recusa excluir ganha/perdida, e exclusão não muda `status`), então o filtro de status já a
  exclui estruturalmente, sem precisar repetir `deleted_at`.
- `privacy/tenant-export.ts` — dump genérico por tabela (`select *`), sem filtro nenhum por
  desenho: é a exceção que o próprio `whereOpportunityNotDeleted()` documenta no comentário.
  A excluída PRECISA sair no export LGPD (decisão do dono na unidade acima), e já sai —
  `deleted_at` preenchido é a própria marca, sem precisar de coluna nova.
- `dedup.service.ts` (`computeRefCounts`) — conta/amostra quantas linhas de `opportunities`
  (entre ~12 tabelas genéricas) referenciam a empresa perdedora, para o preview de merge. A
  fusão real (`UPDATE ... SET company_id = vencedora`) que roda depois é igualmente genérica
  e NÃO filtra `deleted_at` — reatribuir FK é consistência referencial, não exibição, e
  precisa acontecer para a excluída também (senão a FK ficaria apontando para uma empresa que
  vai deixar de existir). Filtrar só o preview e não a fusão real criaria um número que mente
  sobre o que vai acontecer. Mesmo raciocínio se aplicaria a um UPDATE genérico futuro na
  mesma família.
- `users-teams.service.ts` linhas 754-758 (`UPDATE opportunities SET owner_user_id = ...`,
  dentro da reatribuição em massa ao desativar um usuário) — arquivo da trilha 1 (usuários),
  fora desta trilha; não editado. Mesma família do achado do `dedup.service.ts` acima
  (reatribuição de posse é consistência, não exibição): reportado para quem for tocar o
  arquivo, não é uma lacuna de regra de negócio desta trilha.

**Não precisavam de edição** (já filtram por composição, nunca leem `opportunities` direto):
`ai-actions`, `ai-action-execution` — os dois só chamam `OpportunitiesService.findById`/
`.update`/`.moveStage`, que já filtram desde a unidade original.

Prova: `infra/temporal/test/sla-sweep-deleted-opportunity.spec.ts` (novo) — organização
sintética com 2 oportunidades paradas há 10 dias (acima do limite de alerta padrão, 7 dias),
uma excluída e uma viva; `runSlaSweep()` roda contra o Postgres de teste real; a excluída não
gera `sla_events`, a viva gera `alerta_sla`. Verificado que o teste FALHA revertendo o
`.$call(whereOpportunityNotDeleted)` da consulta `stalled` (a viva continua passando, só a
excluída passa a reprovar) — não é teste que passaria de qualquer jeito. `tsc --noEmit` limpo
em `infra-temporal` e `api` depois do build de `db`.

## QA E2E das demos (08/11/2026) — U-CRMB-06 — pipeline e etapa ganham exclusão real; nome de etapa único por pipeline (CMCRM-042)

Achado: `PipelinesController` só tinha `PATCH` (pipeline, `/default`, `stages/:id`, `stages/:id/
order`, `stages/:id/active`) — nenhum `DELETE` real de pipeline nem de etapa (só "Desativar"
etapa, que já existia e continua existindo, papel diferente: não apaga, só bloqueia entrada de
oportunidade nova). E `uniqueStageKey()` sempre acha uma `key` livre anexando sufixo numérico
quando a base colide — a `key` fica única, mas o NOME exibido no Kanban podia se repetir
dentro do mesmo pipeline sem aviso nenhum.

Conserto:
- `DELETE /pipelines/:id` e `DELETE /pipelines/stages/:id` (`PipelinesService.removePipeline`/
  `.removeStage`), atrás de `OrgAdminGuard` — mesma guarda de todo o resto do controller.
  Guarda de "em uso": conta oportunidades por `pipeline_id`/`stage_id` **sem filtrar
  `deleted_at`** — a FK (`opportunities.stage_id`/`pipeline_id` → `stages`/`pipelines.id`,
  sem `onDelete`) não sabe de exclusão lógica (U-CRMA-23), e uma oportunidade já excluída
  continua com a FK apontando para a etapa; contar só as não-excluídas deixaria passar um
  `DELETE` que o Postgres recusaria do mesmo jeito com um 23503 cru. Em uso → `409` com a
  contagem; sem uso → apaga de verdade (etapa: fecha o buraco em `stage_order`; pipeline:
  apaga as próprias etapas primeiro, mesma transação).
- Migration 0106: `stages_pipeline_name_uidx` (`unique (pipeline_id, lower(trim(name)))`),
  com o mesmo passo de consolidação de duplicatas existentes da migration 0103 (mantém a mais
  antiga, acrescenta " (2)", " (3)"... às mais novas, na ordem de criação, sem tocar em `key`/
  `stage_order`). `assertStageNameFree()` (novo, mesmo padrão de `assertDealTypeFree()`) recusa
  em português na criação e na renomeação — `ConflictException`, 409 — antes de a unicidade
  real do índice precisar entrar em ação.

Prova: `apps/api/test/integration/pipelines-delete-and-stage-name.spec.ts`, 6 testes novos,
contra `PipelinesService` real (banco de teste): nome duplicado na criação (recusa pt-BR,
inclusive variando espaço/maiúscula) e na renomeação; `DELETE` de etapa em uso → 409
"1 oportunidade(s) estão nesta etapa"; `DELETE` de pipeline em uso → 409 "oportunidade(s) usam
este pipeline"; `DELETE` de etapa sem uso exclui de verdade e fecha o buraco em `stage_order`
(3 etapas, remove a do meio, as duas restantes ficam 1/2 sem gap); `DELETE` de pipeline sem
uso apaga pipeline e etapa junto (pipeline 404 depois, etapa não existe mais na tabela).

`EXPECTED_MIGRATIONS`/`TOTAL_DE_MIGRATIONS` (98→99) atualizados nos dois lugares que sobem
juntos.

## QA E2E das demos (08/11/2026) — U-CRMB-17 — oportunidade da conversão de lead nasce sem responsável (CMCRM-039)

Achado: `LeadsService.convert()` já repassava `dto.ownerUserId` para
`OpportunitiesService.create()` (linha certa desde sempre) — a causa real era o diálogo de
conversão (`ConvertLeadDialog.tsx`) nunca ter tido o campo "Responsável", então
`dto.ownerUserId` chegava `undefined` e a oportunidade nascia com `owner_user_id: null`.

Conserto: `LeadsService.convert()` ganha um default — `dto.ownerUserId ?? lead.ownerUserId ??
viewer.userId` (dono do LEAD se tiver; senão quem está convertendo; nunca fica sem dono por
omissão de UI). `ConvertLeadDialog.tsx` ganha o campo "Responsável" (mesmo padrão de
`<select>` populado por `listUsers()` já usado em `CreateOpportunityDialog.tsx`),
pré-preenchido com o dono do lead (`lead.ownerUserId`), mas segue editável — quem converte pode
atribuir a outra pessoa antes de confirmar.

Consumidores conferidos (do próprio achado): Oportunidades por responsável (`list()`/Kanban
já leem `owner_user_id`, sem mudança aqui — só passam a receber o valor preenchido),
`PATCH /opportunities/sem-dono/:id/dono` (fila de sem-dono deixa de ganhar uma entrada nova
por conversão, já que a oportunidade nasce com dono), KPIs de carteira em "Meu Dia" (lêem
`owner_user_id` de `opportunities`, não de `leads` — nenhuma mudança de leitura necessária),
Análise de IA (sinal "sem responsável" — passa a não disparar para oportunidade convertida).

Prova: `apps/api/test/integration/lead-convert-owner-default.spec.ts`, 3 testes novos, contra
`LeadsService.convert()` real (banco de teste): lead COM dono e DTO sem `ownerUserId` → a
oportunidade herda o dono do lead; lead SEM dono e DTO sem `ownerUserId` → a oportunidade fica
com quem converteu; `ownerUserId` explícito no DTO continua vencendo o default (regressão).

## QA E2E das demos (08/11/2026) — U-CRMB-19 — cobertura de stakeholders ignorava decisor confirmado na própria oportunidade (CMCRM-046)

Achado: duas modelagens de "decisor" nunca se falavam. O KPI "Cobertura de stakeholders" de
Meu Dia (`TodayService.getMetrics()`) lia só `PeopleService.listCompanyIdsWithDecisionMaker`
— empresas com pelo menos uma pessoa com `people.decision_role` preenchido, QUALQUER papel,
não só decisor. Enquanto isso, a aba Stakeholders da Oportunidade 360 confirma papel/decisor
POR OPORTUNIDADE em `opportunity_stakeholders.role`/`.confirmed_by_user_id`
(`StakeholdersService`, migration 0079). Confirmar um decisor ali nunca tocava o campo que o
KPI lê — resultado medido: "0 de 5" numa oportunidade aberta com decisor real confirmado.

Conserto: `StakeholdersService.listOpportunityIdsWithConfirmedDecisionMaker()` (novo) — conta
oportunidades com stakeholder confirmado de papel `decisor-economico`/`decisor-tecnico`
(mesmo subconjunto de `PERSON_DECISION_ROLES`, não qualquer papel). `TodayService.getMetrics()`
passa a tratar esse sinal como PRINCIPAL (por oportunidade); `decisionMakerCompanyIds`
(`people.decision_role`, por empresa) continua de FALLBACK, para quem nunca abriu a aba
Stakeholders mas já tinha um decisor cadastrado direto na empresa — `coveredCount` conta a
oportunidade aberta se qualquer um dos dois sinais bater. `StakeholdersModule` entrou nos
imports de `TodayModule` (sem ciclo: `Stakeholders`→`Opportunities`, nunca o inverso).

Consumidores conferidos: Meu Dia (painel comercial) — é o próprio KPI corrigido; `GET /today`
(mesmo método, `TodayController` só repassa); `today-overview-resilience.spec.ts` — roda sem
regressão (o fallback de zeros da `TodayOverviewService` em falha de upstream não muda, não
depende da fonte do dado); `TodayPage.test.tsx` — testa só a renderização a partir de um mock
de resposta, não a apuração; sinais de IA sobre decisor ausente — nenhum lê
`stakeholderCoverage` diretamente (grep conferido: nenhum módulo de `ai-*` referencia este
campo), nenhuma mudança necessária ali.

Prova: `apps/api/test/integration/today-stakeholder-coverage.spec.ts`, 3 testes novos, contra
`TodayService.getMetrics()` real (`TodayModule` completo via Nest, banco de teste): decisor
confirmado NA OPORTUNIDADE conta (1 de 2) mesmo numa empresa sem `people.decision_role`;
fallback por empresa ainda conta (1 de 1) quando ninguém confirmou stakeholder na oportunidade;
stakeholder confirmado com papel que NÃO é decisor (`comprador`) não conta (0 de 1) — prova que
a nova contagem é por PAPEL decisor, não por "ter algum stakeholder confirmado".

## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMA-01 completada — `POST /users/:id/role`: caminho que faltava para promover/rebaixar Administrador da Organização (CMCRM-001, CMCRM-021)

Achado do QA de ponta a ponta nas demos: não existia NENHUM caminho, nem UI nem endpoint, para
promover alguém a `org_admin` ou rebaixar um `org_admin` existente. `inviteUser` sempre gravava
`role: "member"` (`users-teams.service.ts`), e `setMasterEmail` exige um alvo JÁ `org_admin` —
o próprio comentário do método já admitia "não existe um segundo org_admin candidato". O produto
confundia dois conceitos: `role` (`org_admin`|`member`, CHECK da migration 0003) é a fronteira
binária que `OrgAdminGuard` aplica; `permission_profile_id` é o recorte fino de capacidades —
um usuário tem os dois, independentes. Essa confusão também explicava CMCRM-021 (contagem de um
perfil de acesso "errada"): `userProfileLabel` no frontend mostrava `"Administrador da
Organização"` para qualquer `org_admin`, escondendo o perfil real que ele também tinha — a
contagem por `permission_profile_id` em `permission-profiles.service.ts` sempre esteve correta,
só a tela misturava os dois conceitos numa coluna só.

**Decisão desta correção**: `role` e `permission_profile_id` passam a ter representação visual
e caminho de alteração SEPARADOS, nunca mais um escondendo o outro:
- Novo endpoint `POST /users/:id/role` (`{ role: "org_admin" | "member" }`), restrito a
  `org_admin` (`OrgAdminGuard`). Rebaixar reusa `assertNotLastOrgAdmin` — a mesma regra de
  `deactivateUser`/`removeUser`, a organização nunca fica sem nenhum `org_admin` ativo.
  Rebaixar o e-mail mestre é recusado com mensagem legível (400) em vez de estourar o CHECK
  `users_master_email_per_org` da migration 0064 como 500.
- `AdminUsersPage.tsx`: nova coluna "Função" (`userRoleLabel`) e botão
  "Promover a Administrador"/"Rebaixar a membro" (`SetRoleButton`), mesmo padrão simples e
  reversível de `MasterEmailButton`. `userProfileLabel` (coluna "Perfil") deixou de mostrar
  `"Administrador da Organização"` no lugar do perfil real.

Esta decisão **proíbe** reintroduzir uma função que leia `role` e `permission_profile_id` como
se fossem o mesmo dado — são dois eixos independentes do mesmo usuário, e a tela precisa
continuar mostrando os dois.

Prova: novo bloco `describe("POST /users/:id/role...")` em
`apps/api/test/integration/users-teams.spec.ts` — promove e rebaixa com sucesso; `member` recebe
403 real (`OrgAdminGuard`); rebaixar o ÚLTIMO `org_admin` ativo é recusado
(`assertNotLastOrgAdmin`).


## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMA-03 completada — convidar e-mail já cadastrado NA MESMA organização devolve 409, não mais 500 (CMCRM-003)

Achado do QA de ponta a ponta nas demos: `inviteUser` já recusava e-mail repetido em OUTRA
organização (`AuthService.emailJaUsadoEmOutraOrganizacao`), mas não tinha checagem nenhuma para
o MESMO e-mail na MESMA organização — o `INSERT` estourava o unique index e o filtro global de
exceções convertia a violação em 500 genérico, escondendo do administrador que a causa real era
"esse e-mail já existe aqui".

Corrigido com o mesmo idioma que `setMasterEmail` já usa para o mesmo tipo de erro
(`isUniqueViolation(error)` → `ConflictException`, 409, mensagem em pt-BR), só que desta vez em
volta do `INSERT INTO users` de `inviteUser`. Não há caminho novo de validação: é o padrão que
já existia no arquivo, replicado no segundo ponto que faltava.

Esta decisão **proíbe** um `INSERT` novo em `users` sem passar pelo mesmo idioma
(`isUniqueViolation` → `ConflictException` em pt-BR) quando o e-mail é a chave de conflito —
nunca deixar a violação de unicidade cair no filtro global de exceções.

Prova: novo teste em `apps/api/test/integration/users-teams.spec.ts` — convidar duas vezes o
MESMO e-mail na mesma organização devolve 409 com mensagem em pt-BR na segunda tentativa, nunca
500.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMB-24 completada — "Trocar senha" no menu do usuário (CMCRM-044)

Achado do QA de ponta a ponta nas demos: a tela `/senha` (`TrocaDeSenhaPage.tsx`) sempre
existiu e funcionava (204 real) — mas foi escrita para o primeiro acesso/redefinição pelo
administrador, e nenhum menu da aplicação apontava para ela. Quem quisesse trocar a própria
senha por iniciativa própria não tinha caminho pela UI (só chegava lá sendo forçado por
`PASSWORD_CHANGE_REQUIRED` ou por uma redefinição feita por um `org_admin`).

Corrigido com um item "Trocar senha" no menu do usuário (`AppBar.tsx`, dropdown do avatar),
ao lado de "Minha conta" — navega para `/senha`, a mesma rota e o mesmo componente de sempre.
A rota já exige sessão ativa (`senha.tsx`, `beforeLoad`) e não depende de
`PASSWORD_CHANGE_REQUIRED` para funcionar, então nenhuma mudança de backend foi necessária.

Trecho do menu (prova visual da tela renderizada fica com quem delegou):

    <DropdownMenu.Item
      onSelect={() => {
        void navigate({ to: "/senha" });
      }}
      className="cursor-pointer rounded-md px-2.5 py-2 type-body text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent"
    >
      Trocar senha
    </DropdownMenu.Item>


## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMA-06 completada — versão real no heartbeat em vez de "0.0.0-unknown" (CMCRM-006)

Achado do QA de ponta a ponta nas demos: a tela Atualizações mostrava versão `0.0.0-unknown`.
A causa mapeada apontava para `appVersion.ts`/`heartbeat-payload.ts` — mas a leitura do código
mostrou que a lógica de `getAppVersion()` já estava CORRETA desde a Fase 1
(`fleet-manager:docs/cdc/14`, commit `6900864`, bem antes deste plano de QA): `.git` não existe
dentro da imagem, então o fallback honesto é mesmo `"0.0.0-unknown"`, e `APP_VERSION_OVERRIDE`
já tinha precedência quando setado (provado em `app-version.spec.ts`, caso "APP_VERSION_OVERRIDE
tem precedência"). O que faltava não era lógica: era ALGUÉM setar essa variável na imagem
publicada.

Duas ressalvas sobre o achado original, registradas aqui para quem ler o catálogo depois:

1. `heartbeat-payload.ts:55` não usa `getAppVersion` — quem usa é `system-info.ts:84` (chamado
   por `activities.ts`). A linha do achado em `heartbeat-payload.ts` só cita
   `APP_VERSION_OVERRIDE` em comentário, por analogia com `CMSAAS_AUDIT_CWD`.
2. "Situação desconhecida" na tela Atualizações (`AdminUpdatesPage.tsx:106-111`) é um estado
   HONESTO e documentado em comentário — enquanto o CMSaaS não tiver nenhuma release
   registrada para o CMCRM, não há "atualizada"/"desatualizada" possível. Isso é estado de
   negócio do CMSaaS, não um defeito de código do CMCRM: esta correção não tocou nele.

Corrigido em `infra/dedicated/Dockerfile.worker`: o mesmo `ARG IMAGE_REVISION` que já alimenta o
carimbo OCI (commit cheio, passado por `build.sh` sem mudança nenhuma nele) agora também vira
`ENV APP_VERSION_OVERRIDE=${IMAGE_REVISION}` — sobrevive no processo `tsx` em runtime (não há
segredo aqui, ao contrário do `CMSAAS_LICENSE_PUBLIC_KEY` do mesmo Dockerfile, que por isso
precisa ser literal). Builds manuais sem `--build-arg IMAGE_REVISION` continuam funcionando como
antes (ARG vazio → `APP_VERSION_OVERRIDE=""` → `trim()` falsy → cai no mesmo fallback de sempre).

Prova: novo teste `infra/temporal/test/app-version-override-build.spec.ts` lê o Dockerfile real
e falha se a linha `ENV APP_VERSION_OVERRIDE=${IMAGE_REVISION}` for removida ou vier antes do
`ARG IMAGE_REVISION` — confirmado vermelho ao reverter a linha, verde com ela presente.

Pendência que segue para quem construir a imagem (fora deste mandato, dev-only): a demo só
passa a reportar a versão real depois de rebuildada com este Dockerfile.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMA-21 completada — CNPJ duplicado na criação e análise rotulada errado (CMCRM-023)

Achado do QA de ponta a ponta nas demos: criar uma empresa com um CNPJ já cadastrado nascia
sem aviso nenhum, e quando o quadro de sócios tinha pessoa física em comum (natural — é a
MESMA empresa, os mesmos sócios), a análise de vínculo econômico rotulava isso como "sugestão
de sócio pessoa física em comum" em vez de dizer a coisa óbvia: é o mesmo CNPJ. Duas causas
distintas, corrigidas separadamente:

1. `CompaniesService.create` (`companies.service.ts`) nunca consultava duplicidade por
   `tax_id` normalizado antes do `insert`. Corrigido com um pré-check dentro da mesma
   transação de `withTenant`, usando a MESMA normalização (`regexp_replace(tax_id, '\D', '',
   'g')`) que `DedupService.companyDedupCandidates` já usa para achar `cnpj_igual` — comparar
   com normalização diferente teria achado um par aqui e outro na tela Duplicatas. Duplicado:
   409 (`ConflictException`) com o `id` da empresa existente no corpo, para a UI linkar direto
   para ela em vez de só avisar.

2. `analyzeEconomicLink` / `regraMesmaEmpresa` (`economic-link.ts`) excluía deliberadamente
   quem tivesse o CNPJ EXATAMENTE igual ao analisado (`!== proprioCnpj`) — pensada para "não
   confundir a empresa consigo mesma". Só que esta função é chamada só por `analyzeCnpj`
   (preview de criação, `CreateCompanyDialog`), ANTES de a empresa existir: não há "self" para
   excluir. A exclusão jogava fora exatamente o caso mais grave (o duplicado exato), que caía
   sem raiz nem holding pra segurar na regra 4 (pessoa física em comum). Corrigido: a regra 1
   agora inclui o CNPJ exatamente igual, com explicação dedicada ("Mesmo CNPJ (...): empresa já
   cadastrada, não uma nova") em vez de reaproveitar a frase de "mesma raiz, filial diferente".
   Um teste que travava o comportamento ANTIGO (`economic-link-rules.spec.ts`, "não confunde a
   própria empresa consigo mesma...") foi corrigido para o veredito certo (`mesma-empresa`, não
   `sem-vinculo`), e dois testes novos reproduzem o achado (CNPJ exato → `mesma-empresa`; CNPJ
   exato COM sócio pessoa física em comum → ainda `mesma-empresa`, nunca
   `sugestao-por-pessoa-fisica`).

Fora do escopo desta unidade, registrado para quem ler depois: "importacao" (CSV) aparece como
consumidor no achado original, mas `CompaniesService.importCsv` tem caminho de insert PRÓPRIO
(não chama `create`) — a prova de que o CSV também passa a recusar CNPJ inválido/duplicado é
da unidade U-CRMB-13, não desta.

Prova: `apps/api/test/unit/companies-duplicate-cnpj.spec.ts` (novo, 2 casos: 409 com o id da
empresa existente para CNPJ repetido mesmo formatado diferente; CNPJ diferente continua
criando normal) e `apps/api/test/unit/economic-link-rules.spec.ts` (19 casos, 2 novos/1
corrigido para CMCRM-023) — ambos verdes; `tsc --noEmit` de `apps/api` limpo.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMB-13 completada — import de CSV ganha prévia/confirmação e valida CNPJ (CMCRM-032)

Achado do QA de ponta a ponta nas demos: o dropzone de `ImportCompaniesDialog` chamava
`importCompaniesCsvWithProgress` direto no `onChange`/drop do arquivo — gravava na hora, sem
prévia nem confirmação — e `CompaniesService.importCsv` só validava "coluna 'nome' vazia";
CNPJ nunca era checado (o validador de dígito verificador, `isValidCnpj`, só existia no
formulário manual via `CnpjEnrichmentField`/`CreateCompanyDto`).

Corrigido dos dois lados:

1. `CompaniesService.importCsv` (`companies.service.ts`) ganhou `options.dryRun`: quando
   `true`, valida e devolve a prévia linha a linha (mesmo formato `ImportResult` de sempre) SEM
   gravar nada; `false` (padrão) grava como antes. A validação de CNPJ reaproveita o MESMO
   `isValidCnpj` de `cnpj.util.ts` que o cadastro manual já usa (CMCRM-022/U-CRMA-20) — linha
   com dígito verificador inválido vai para `skipped`, nunca para o `insert`.
2. `CompaniesController.importCsv` passa a ler `?dryRun=true` da query string e repassar ao
   serviço (`companies.controller.ts`).
3. `ImportCompaniesDialog.tsx`: o drop do arquivo agora chama com `dryRun: true` e mostra a
   prévia ("X serão importadas, Y serão ignoradas, motivo") com dois botões — "Cancelar" (volta
   ao dropzone, nada foi gravado) e "Confirmar importação" (chama de novo com `dryRun: false`,
   só aí grava e recarrega a lista via `onImported()`).

Fora do escopo desta unidade, registrado para quem ler depois: o achado também citava "empresa
com CNPJ já cadastrado é criada de novo sem aviso" como consequência da importação sem prévia —
a checagem de DUPLICIDADE por tax_id contra o banco (não apenas o dígito verificador) é da
unidade U-CRMA-21 (`CompaniesService.create`); `importCsv` continua com caminho de insert
PRÓPRIO (nunca chama `create`), então essa unidade não herda automaticamente a checagem de
duplicidade — ficou só a validação de dígito, que é o que CMCRM-032 pediu.

Prova: `apps/api/test/unit/companies-import-csv.spec.ts` (novo, 2 casos: linha com CNPJ de
dígito inválido é ignorada e só a válida é gravada; `dryRun: true` devolve a prévia e NADA
aparece no banco até a confirmação com `dryRun: false`) — ambos verdes; `tsc --noEmit` de
`apps/api` e `apps/web` limpos; sem teste de componente/E2E novo (a casa não tem teste de
componente React — `grep` não achou nenhum `.spec.tsx` no repositório — e Playwright/E2E está
fora do que esta unidade manda provar).

## QA E2E das demos (08/11/2026) — F2, trilha 1 — achado novo, lacuna da U-CRMB-13 fechada — import de CSV passa a recusar CNPJ duplicado

A lacuna registrada acima ("fora do escopo desta unidade... `importCsv` continua com caminho
de insert PRÓPRIO... não herda automaticamente a checagem de duplicidade") foi decidida pelo
`agent-master` para ser corrigida nesta mesma fase: o import de CSV de empresas gravava
sem conferir CNPJ duplicado — nem contra o que já existe NA ORGANIZAÇÃO, nem entre duas linhas
do MESMO arquivo.

Corrigido em `CompaniesService.importCsv` (`companies.service.ts`), reaproveitando a MESMA
normalização (`normalizeCnpj`) e a mesma regra de comparação (`regexp_replace` sobre `tax_id`,
restrito ao tenant via `withTenant`) que a U-CRMA-21 já usa no cadastro manual (CMCRM-023),
para os dois caminhos acharem o mesmo par:

1. Duplicidade DENTRO do arquivo: a primeira linha com um CNPJ normalizado é mantida; qualquer
   linha seguinte com o MESMO CNPJ normalizado vai para `skipped` com a razão "CNPJ duplicado
   no próprio arquivo (já aparece na linha N)".
2. Duplicidade contra o BANCO: depois do passo 1, as linhas restantes com CNPJ são conferidas
   de uma vez contra `companies` do tenant; a que já existe vai para `skipped` com o nome da
   empresa existente e o novo campo `existingCompanyId` (mesmo formato do 409 de
   `ConflictException` que `create` já devolve).
3. Os dois passos rodam também em `dryRun: true` — a prévia já mostra a linha como inválida,
   com `existingCompanyId`, ANTES de qualquer confirmação; `dryRun: false` (confirmação) nunca
   grava a duplicata.

`ImportResult`/`ImportCompaniesResult` (back e front) ganharam o campo opcional
`existingCompanyId` no item de `skipped`; `ImportCompaniesDialog.tsx` não precisou de mudança
— já renderiza `row`/`reason` de forma genérica.

Prova: `apps/api/test/unit/companies-import-csv.spec.ts` (2 casos novos: CSV com duas linhas do
MESMO CNPJ mantém só a primeira; CSV com CNPJ já cadastrado na organização aparece em
`skipped` com `existingCompanyId` tanto no `dryRun: true` quanto na confirmação, sem duplicar
no banco) — 4/4 verdes; `tsc --noEmit` de `apps/api` e `tsc -b` de `apps/web` limpos.

## QA E2E das demos (08/11/2026) — F2, trilha 1 — ressalva de segurança sobre a U-CRMA-01 (`09c752b`) — `assertNotLastOrgAdmin` ganha trava de agregado por organização

A U-CRMA-01 (acima) corrigiu o caminho que faltava para promover/rebaixar Administrador da
Organização, reaproveitando `assertNotLastOrgAdmin` com `for update` nas linhas
"remanescentes" (`id != target.id`). A revisão de segurança independente desta fase achou que
essa trava, por si só, não fecha a corrida que o comentário do método dizia fechar.

Com dois `org_admin` ativos A e B: rebaixar A trava (`for update`) a linha de B; rebaixar B
trava a linha de A. Os dois conjuntos travados são DISJUNTOS — nenhuma das duas transações
contende pelo lock da outra. As duas liam a outra como "o remanescente" e passavam JUNTAS,
deixando a organização com ZERO `org_admin` (achado "alto": trava a organização fora dela
mesma, sem administrador nenhum capaz de reabrir — a recuperação seria manual no banco).

Uma primeira tentativa de conserto — `for update` no AGREGADO inteiro (todos os `org_admin`
ativos da organização, sem excluir o alvo) — parecia fechar a lacuna, mas reabriu outra: quem
chama já trava a PRÓPRIA linha do alvo antes de entrar no método (`setUserRole`/
`loadTargetUser`), então a desativação de A chega já com A travada e tenta travar {A,B}; a de B
chega com B travada e tenta travar {A,B}. A trava A e quer B; B trava B e quer A — AB-BA, e o
Postgres devolve `deadlock detected` em vez de recusar com a mensagem de negócio esperada
(medido rodando o teste de corrida descrito abaixo contra essa versão intermediária).

**Conserto final**: `pg_advisory_xact_lock(hashtext(organization_id))` — um recurso ÚNICO por
organização (não uma linha de `users`), pedido ANTES de contar os administradores restantes.
Como as duas transações concorrentes só disputam ESSE lock (nenhuma precisa de uma linha que a
outra já tem), elas serializam sem nunca formar ciclo: a segunda fica bloqueada até a primeira
comitar, e só então reconta — já vendo o alvo da primeira como `member`. Mesmo padrão já usado
em `organizations.service.ts` (bootstrap, chave fixa `727001`), aqui com chave por
`organization_id` porque o recurso disputado é por tenant, não global.

Esta decisão **proíbe** voltar a travar só as linhas "remanescentes" (`id != target.id`, a
versão original) ou o agregado inteiro via `for update` multi-linha (a tentativa intermediária,
que reintroduz AB-BA contra o lock que o próprio chamador já tem) — qualquer trava nova em
`assertNotLastOrgAdmin` precisa ser um recurso único por organização, pedido antes de qualquer
outro lock da mesma transação.

Prova: novo teste em `apps/api/test/integration/users-teams.spec.ts` ("duas rebaixas
CONCORRENTES dos dois últimos org_admin não zeram a organização") — duas chamadas reais e
concorrentes de `setUserRole(member)` (duas transações/conexões distintas) contra os dois
últimos `org_admin` de uma organização sintética: exatamente uma é aceita, a outra é recusada
com "administrador ativo", e a organização termina com exatamente 1 `org_admin` ativo (conferido
direto no banco, via `getMigratorDb()`, ignorando RLS de propósito). Medido FALHAR nas duas
versões anteriores (a original, com "ambas passam"/estado zerado; a intermediária, com
`deadlock detected`) antes de fixar na versão final; `tsc --noEmit` de `apps/api` limpo.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMA-18/U-CRMA-20 completada — sessão devolve `capabilities`, e o front passa a desabilitar ação de escrita que o servidor já recusava (CMCRM-018, CMCRM-020)

Achado do QA de ponta a ponta nas demos: as capacidades (`permission_profiles.capabilities`,
migration 0036) já eram impostas de verdade no servidor — `OrgAdminGuard`, `BusinessWriteGuard`,
`ApprovalDeciderGuard` — mas `GET /session` só devolvia `role`, nunca as capacidades do próprio
usuário logado. Sem esse dado, nada no front podia condicionar menu ou botão: um Visualizador
(perfil de sistema com só `reports.view`) via os botões de admin, da fila de aprovações e da
caixa de e-mail compartilhada todos ATIVOS, e só descobria a recusa (403) depois do clique.

**Decisão do dono aplicável, D-VISUALIZADOR (08/11/2026)**: o Visualizador LÊ (fila de
aprovações e caixa de e-mail compartilhada inclusive), sem botão de AÇÃO. Ou seja: esconder o
item de menu/a tela inteira seria ir além do que o dono decidiu — a postura certa é a mesma
tela, com a ação de escrita desabilitada e o motivo visível, nunca escondida sem explicação.

**Conserto, nos dois lados**:
1. `GET /session` (`identity.controller.ts`) passa a devolver `user.capabilities: string[]` —
   `org_admin` recebe o catálogo inteiro (`CAPABILITY_KEYS`, papel estrutural, nunca precisou de
   `permission_profile_id`); qualquer outro usuário recebe as capacidades do próprio perfil
   (`permission_profiles.capabilities`, `[]` sem perfil atribuído).
2. `shell/useSession.ts` ganhou `ShellUser.capabilities` e a função `temCapacidade(user,
   capability)` — único ponto de decisão "este usuário PODE fazer X" no front, espelhando a
   regra do servidor (`org_admin` sempre passa, mesmo sem a chave na lista) para nenhuma tela
   nova esquecer esse caso e reabrir o achado.
3. Quatro ações nomeadas no achado original (CMCRM-018) passam a desabilitar com motivo quando
   quem está logado não é `org_admin` (todas são só-`org_admin` no servidor, não uma
   capacidade): "Convidar usuário" (`InviteUserDialog.tsx`), "Desativar"/"Remover"
   (`UserLifecycleDialogs.tsx`), "Redefinir senha" (idem).
4. CMCRM-020: "Aprovar"/"Rejeitar" na fila de aprovações (`ApprovalsPage.tsx`) passam a exigir
   `approvals.decide` (a mesma capacidade de `ApprovalDeciderGuard`). "Assumir"/"Responder"/
   "Encaminhar"/"Nota interna" na caixa de e-mail compartilhada (`EmailQueueView.tsx`) passam a
   exigir `business.write` (a mesma capacidade de `BusinessWriteGuard` em `PATCH /:id/claim` e
   `POST /:id/messages`) — a leitura da thread/histórico continua sem gate nenhum, conforme
   D-VISUALIZADOR.

**Lacuna explícita, registrada para quem ler depois**: o achado original (CMCRM-018) também
citava "+ Pipeline", "Salvar alçadas", "+ Empresa" e "Importar" como botões que o Visualizador
via ativos. Esta rodada NÃO tocou essas quatro telas (Pipelines, alçadas de aprovação, Empresas/
importação de CSV) — ficaram sem o mesmo gate de `temCapacidade`/`role`. O servidor já recusa
(cada uma tem o guard correspondente), então não há risco de escrita indevida, só a mesma
experiência "botão ativo até o 403" que esta unidade corrigiu nos outros pontos. Repetir o
mesmo padrão (`useShellData()` + `temCapacidade`/`role`, desabilitar com `title`) nessas quatro
telas é trabalho que falta, não uma decisão de deixar assim.

**Lacuna fechada (QA F2, 08/11/2026, mesma rodada U-CRMB-13/U-CRMB-23/U-CRMB-05)**: das
quatro, três são desta trilha (plataforma) e passam a ter o mesmo gate:
- "Salvar alçadas" (`AdminCommercialRulesPage.tsx`): `PATCH /organizations/me/approval-settings`
  é só-`org_admin` (`OrgAdminGuard`) — botão desabilita com `role !== "org_admin"`, mesmo
  padrão de `InviteUserDialog.tsx`.
- "+ Empresa" (`CreateCompanyDialog.tsx`) e "Importar" (`ImportCompaniesDialog.tsx`):
  `POST /companies` e `POST /companies/import` exigem `business.write` (`BusinessWriteGuard`) —
  os dois gatilhos (`<button>`/`ActionButton`) desabilitam com `temCapacidade(user,
  "business.write")`, mesma capacidade e mesma mensagem de título já usada em
  `EmailQueueView.tsx`.
"+ Pipeline" é tela de Oportunidades/Pipeline, fora desta trilha (dona: trilha 2,
vendas/IA) — continua na lacuna, agora citada só por essa tela.

Prova: trecho de cada arquivo alterado + `tsc -b` de `apps/web` limpo (sem teste de componente
novo — mesma observação já registrada acima: a casa não tem suíte de componente para estas
três telas).

Prova: `apps/api/test/integration/identity-session-capabilities.spec.ts` (novo, 4 casos: sessão
de `org_admin` devolve todas as capacidades do catálogo; sessão de Visualizador devolve só
`reports.view`; sessão de membro com perfil de escrita comercial devolve
`business.write`/`reports.view`/`sales_targets.write`; Visualizador tentando `POST
/users/invite` recebe 403 real do `OrgAdminGuard`) — os 4 verdes. Front:
`apps/web/src/pages/communications/EmailQueueView.visualizador.test.tsx` (novo) renderiza a
fila com um usuário `capabilities: []` e confirma que a thread/histórico aparecem normalmente
e que Responder/Encaminhar/Nota interna/Assumir vêm `disabled` com o `title` esperado — verde;
os testes existentes que mockavam `useShellData()` (`EmailQueueView.test.tsx`,
`CommunicationsPage.test.tsx`, `AppBar.test.tsx`, `JobsFooter.test.tsx`) foram ajustados para o
novo campo `capabilities` e continuam verdes (28 testes). `tsc --noEmit`/`tsc -b` de `apps/api`
e `apps/web` limpos.

## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMB-23 completada — editar acesso de usuário e gestão de membros de equipe (CMCRM-043)

Achado do QA de ponta a ponta nas demos: depois do convite não havia como trocar o perfil de
acesso nem a equipe de um usuário, e a edição de equipe não tinha gestão de membros. A causa
real era mais estreita do que parecia: `PATCH /users/:id/assignment`
(`users.controller.ts:76-88`) e o cliente web correspondente (`updateUserAssignment`,
`api/users-teams.ts:83`) já existiam e já funcionavam — faltava só o PONTO DE ENTRADA na UI:
nenhuma ação de linha abria esse caminho, e `EditTeamDialog` não lia `users` por `teamId`.

Corrigido só no frontend (o backend já estava certo):

1. `EditUserAccessDialog.tsx` (novo) — mesmo padrão de `InviteUserDialog.tsx`, mas para editar
   quem já existe: abre com o perfil de acesso e a equipe ATUAIS pré-selecionados, salva
   chamando o mesmo `PATCH /users/:id/assignment`. Ação "Editar acesso" adicionada na linha de
   cada usuário ativo em `AdminUsersPage.tsx`, ao lado de "Redefinir senha"/"Desativar".
2. `TeamDialogs.tsx`: `EditTeamDialog` ganhou abas ("Dados"/"Membros", `Tabs` de `ui.js`) — a
   aba Membros (`TeamMembersPanel`, novo) lista quem tem `user.teamId === team.id` (sem
   endpoint próprio: o recorte já está no `users` que `AdminUsersPage` carregou) e permite
   adicionar/remover membro, chamando o MESMO `updateUserAssignment` só com `teamId` (nunca
   muda o perfil de acesso da pessoa ao mover de equipe).

Fora do escopo desta unidade: "+ Pipeline" (achado original também citava) é tela de
Oportunidades/Pipeline — trilha 2 (vendas/IA), não tocada aqui.

Prova: `apps/web/src/pages/admin/EditUserAccessDialog.test.tsx` (novo) — renderiza o diálogo,
abre pelo botão "Editar acesso", confirma sem tocar nos campos (valores atuais já
pré-selecionados) e verifica que `updateUserAssignment` é chamado com
`(user.id, { permissionProfileId, teamId })` iguais aos da pessoa — prova a causa (o caminho
não existia) e o conserto (agora existe e chama o endpoint real) — verde; `tsc -b` de
`apps/web` limpo.

## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMB-14 completada — segregação de quem decide a própria aprovação de desconto + justificativa obrigatória (CMCRM-033)

Achado do QA de ponta a ponta nas demos, SEGURANÇA: `approvals.requested_by_user_id` é
gravado (`submitProposal`, `approvals.service.ts:276`) e lido (`approvals.service.ts:23-24`),
mas `decideItem`/o `PATCH` do controller (`approvals.controller.ts:57`) nunca comparava quem
DECIDE com quem SOLICITOU — quem pedia a aprovação de desconto podia aprová-la (ou rejeitá-la)
sozinho, sem confirmação nem justificativa.

**Decisão do dono aplicável, D-AUTOAPROVACAO (08/11/2026)**: "PROIBIR o solicitante de decidir
o próprio desconto; exceção CONFIGURÁVEL nas regras comerciais (approval-settings); toda
decisão exige justificativa."

Corrigido nos dois lados:

1. Migration 0096 (`discount_self_decision_and_justification.ts`) — duas colunas, mesmo
   padrão de `discount_escalation_enabled` (migration 0063): `organizations
   .discount_self_decision_allowed` (default `false` — a regra nasce PROIBINDO) e
   `approval_items.decision_justification` (nullable — só item pendente não tem).
2. `ApprovalsService.decideItem` (`approvals.service.ts`) — ANTES de bifurcar por categoria,
   resolve quem está decidindo e compara com `approval.requestedByUserId`; se forem a MESMA
   pessoa e `discount_self_decision_allowed` estiver `false`, recusa com `ConflictException`
   (409), para aprovar OU rejeitar. `org_admin` NÃO é exceção aqui (ao contrário de
   `assertCapability`) — é comparação de identidade, não de capacidade; o achado não poupa o
   Administrador. Aprovações da categoria `ia` nunca caem nesta regra:
   `requested_by_user_id` é sempre `null` para elas (`infra/temporal/src/activities.ts:2290`
   — quem "pede" é o agente, não uma pessoa).
3. `DecideApprovalItemDto.justification` passa a ser OBRIGATÓRIA (`@IsString()
   @MinLength(3)`) para QUALQUER decisão, autoaprovação ou não — grava em
   `approval_items.decision_justification`.
4. `UpdateApprovalSettingsDto.discountSelfDecisionAllowed` (opcional, mesmo padrão de
   `discountEscalationEnabled`) — `OrganizationsService.updateApprovalSettings` persiste e
   devolve o valor atual. `AdminCommercialRulesPage.tsx` ganhou o checkbox "Permitir que quem
   solicitou a aprovação decida a própria" (default desligado), ao lado do interruptor de
   escalonamento já existente.
5. `ApprovalsPage.tsx` — Aprovar/Rejeitar passam a exigir uma justificativa digitada (textarea
   por item, mínimo 3 caracteres) antes de habilitar os botões; `decideApprovalItem` (cliente
   web) ganhou o parâmetro `justification`.

Fora do escopo desta unidade: a confirmação em DUAS ETAPAS (dialog "tem certeza?") para
"Rejeitar aprovação de IA" é da U-CRMB-05 (achado CMCRM-060) — mas como a justificativa
obrigatória desta unidade já se aplica a QUALQUER decisão (inclusive 'ia'), o "campo de
motivo na rejeição" que a U-CRMB-05 pede já está coberto por aqui; a U-CRMB-05 só precisou
cobrir os outros 3 itens (produto/equipe/evento).

Prova: `apps/api/test/integration/approvals.spec.ts`, novo `describe` "U-CRMB-14" (3 casos:
exceção desligada recusa 409 tanto aprovar quanto rejeitar a própria aprovação, sem mudar o
status do item; sem justificativa é 400 mesmo com a exceção ligada; exceção ligada aceita a
decisão própria com justificativa, e `decision_justification` é gravado) — os testes
PRÉ-EXISTENTES do arquivo (que sempre submetem E decidem como a MESMA identidade, `admin`)
precisaram de `justification` no payload e de `discount_self_decision_allowed=true` no
`beforeAll` para continuarem testando o que já testavam (faixas, interruptor de escalonamento),
não a regra nova. **Verificação bloqueada**: o Postgres de teste (`cmcrm-test-postgres`,
porta 5546) é um contêiner ÚNICO compartilhado por nome fixo entre as duas trilhas desta fase
neste mesmo host — a sessão da trilha 2 estava, no momento desta unidade, aplicando migrations
próprias (0103-0105) direto nesse contêiner compartilhado, e toda tentativa de
`pnpm --filter db run test:setup` encontrou "corrupted migrations" por arquivo ausente
localmente. Não recriei nem alterei o contêiner (arriscaria a sessão concorrente da trilha 2);
o código compila limpo (`tsc --noEmit`/`tsc -b`) e o teste está escrito e correto por leitura,
mas não roubei a execução verde. Registrado para o `agent-master`: os dois worktrees desta
fase deveriam ter um `docker-compose.test.yml` com `container_name`/porta própria por
worktree, não um nome fixo compartilhado — é bug de infraestrutura de teste, não desta unidade.

## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMB-05 completada — confirmação antes de remover produto, equipe e evento (CMCRM-060)

Achado do QA de ponta a ponta nas demos: "Remover produto" (mesmo em uso por proposta),
"Remover equipe" e "Remover evento" executavam no 1º clique, sem confirmação. "Rejeitar
aprovação de IA" (quarto item do mesmo achado) já ficou coberto pela U-CRMB-14 (acima): a
justificativa obrigatória por decisão (textarea + botão só habilita com texto) cobre o mesmo
"campo de motivo na rejeição" que este achado pedia, para QUALQUER categoria de aprovação —
esta unidade cobriu só os outros três.

Corrigido, um por um:

1. **Produto** (`EditProductDialog.tsx`) — "Remover" agora abre uma confirmação (troca o
   corpo do dialog) que busca `GET /products/:id/usage` (rota nova,
   `products.controller.ts`/`products.service.ts`: conta `proposal_items` DISTINCT por
   `proposal_id` com aquele `product_id`) e avisa "este produto aparece em N proposta(s) já
   criada(s)… deixam de apontar para este produto" quando `proposalCount > 0` — o "aviso de
   uso" que o achado pedia. `product_id` continua `on delete set null` (migration 0010, decisão
   antiga, fora do escopo mudar): a proposta não quebra, mas o VÍNCULO desaparecia em silêncio
   e agora é avisado antes.
2. **Equipe** (`TeamDialogs.tsx`, `TeamStateActions`) — "Remover" passa a abrir um `Dialog`
   real (Cancelar/Remover), mesmo padrão de `RemoveUserDialog.tsx`. O backend já recusa
   remover equipe com membros ativos (`users-teams.service.ts:1130-1136`) — a confirmação não
   precisou de aviso de uso adicional, o servidor já tinha essa trava.
3. **Evento** (`EventManager.tsx`, usado por `CalendarPage.tsx`) — "Remover" no rodapé do
   dialog de evento passa por um estado `confirmingDelete`: 1º clique troca o rodapé por "Tem
   certeza que quer remover {título}?" com Cancelar/Remover; só o 2º clique chama
   `handleDeleteEvent` de verdade.

Prova: `apps/web/src/pages/products/EditProductDialog.test.tsx` (novo) — abre o dialog, clica
"Remover" (nenhuma chamada real ainda, `deleteProduct` não chamado), confirma que
`getProductUsage` foi chamado e que o aviso "aparece em 2 propostas já criadas" aparece, só
então clica "Remover mesmo assim" e confirma que `deleteProduct` é chamado com o id certo —
verde; `tsc --noEmit`/`tsc -b` de `apps/api`/`apps/web` limpos. Equipe e evento não ganharam
teste de componente próprio nesta rodada (mesmo padrão já registrado nas unidades anteriores:
a casa não tem suíte de componente para estas telas) — a prova ali é a leitura do código (dois
dialogs reais, Cancelar/Remover, nenhuma chamada no primeiro clique) mais o `tsc` limpo.



## QA E2E das demos (08/11/2026) — F2, trilha 1 — lacuna fechada — Postgres de teste por worktree (infraestrutura, sem achado de produto)

A unidade U-CRMB-14 (acima) registrou a pendência: `cmcrm-test-postgres` (porta 5546) era um
contêiner único, nome/porta fixos em `docker-compose.test.yml`, compartilhado por TODAS as
worktrees/trilhas no mesmo host de dev — a trilha 2 aplicando migrations próprias no mesmo
contêiner impedia a trilha 1 de rodar `pnpm --filter db run test:setup` sem risco de corromper
a sessão concorrente.

Corrigido (`chore(qa-f2): Postgres de teste por worktree`, commit `05a0c6c`):
`container_name`, porta e o NOME DO PROJETO Compose (`docker-compose.test.yml`) passam a ler
`CMCRM_TEST_PG_CONTAINER_NAME`/`CMCRM_TEST_PG_PORT`/`CMCRM_TEST_PG_PROJECT`, default igual ao
atual — nada muda para quem não define nada. A guarda que aborta teste fora da porta de teste
(`test/setup.ts` e os specs de `infra/temporal/test/` + `migrations-roundtrip.spec.ts`, 9
ocorrências) passa a ler o mesmo `CMCRM_TEST_PG_PORT` em vez de `5546` fixo.

**Incidente real durante a correção, registrado por transparência**: a primeira tentativa só
trocou `container_name`/porta, deixando o NOME DO PROJETO igual (`cmcrm-test-db`, fixo). O
Compose identifica "o contêiner deste serviço" pelo par (nome do projeto, nome do serviço), não
só por `container_name` — com o projeto igual, `docker compose up` da trilha 1 reconheceu o
contêiner `cmcrm-test-postgres` já no ar (presumivelmente da trilha 2) como "a mesma instância
desatualizada do serviço" e o RECRIOU, destruindo-o (e o `tmpfs`, dado de teste, junto).
Restaurado imediatamente (`docker compose up` default, sem overrides) e corrigido com a
terceira variável (`CMCRM_TEST_PG_PROJECT`). Confirmado depois, com os dois projetos ligados
ao mesmo tempo (`cmcrm-test-db` padrão + `cmcrm-test-db-t1`): nenhum dos dois contêineres é
afetado pelo outro. README (`production/packages/db/README.md`, seção "Banco de teste por
worktree") documenta o roteiro completo e o próprio incidente, para a trilha 2 (ou qualquer
sessão futura) não repetir o mesmo passo em falso.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — ACHADO NOVO sobre a U-CRMB-14 — teste "sem justificativa" falha de verdade, prova nunca tinha sido executada

A U-CRMB-14 (acima, commit `160c8d1`) registrou "o teste está escrito e correto por leitura,
mas não roubei a execução verde" — a verificação ficou bloqueada pelo contêiner de teste
compartilhado (lacuna fechada no item imediatamente acima). Com o Postgres de teste isolado por
worktree, a suíte `approvals.spec.ts` finalmente roda — e o caso "sem justificativa: 400, mesmo
quando a exceção de autoaprovação está ligada" **falha de verdade**: `expected 400 "Bad
Request", got 200 "OK"`. Reproduzido 2x (suíte inteira e sozinho com `-t "U-CRMB-14"`).

Causa (confirmada por leitura, não corrigida aqui — U-CRMB-14 não é unidade deste contrato):
`DecideApprovalItemDto.justification` é validada via `class-validator`
(`@IsString()`/`@MinLength(3)`), mas essa validação só é aplicada se o app tiver
`app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform:
true }))` — o MESMO pipe de `main.ts`. `test/integration/billing.spec.ts` chama esse
`useGlobalPipes` explicitamente no bootstrap do app de teste (com o comentário "sem ele, o app
de teste aceita entrada que o app real recusa"); `test/integration/approvals.spec.ts`
(`beforeAll`, `Test.createTestingModule(...).compile()` → `app.init()`) NUNCA chama
`useGlobalPipes` — então o DTO nunca é validado em teste, e a requisição sem `justification`
chega direta no serviço. Em produção (via `main.ts` real) a validação É aplicada; não há indício
de que o bug exista fora do teste — mas a unidade nunca teve prova verde de que a regra funciona
de ponta a ponta, porque a suíte que deveria provar isso tem essa lacuna.

Recomendação: aplicar o mesmo `app.useGlobalPipes(new ValidationPipe({ whitelist: true,
forbidNonWhitelisted: true, transform: true }))` no `beforeAll` de `approvals.spec.ts` (mesmo
padrão de `billing.spec.ts`) e reexecutar a suíte. Não aplicado aqui por estar fora das unidades
deste contrato (f2-cmcrm1-e: U-CRMB-03/U-CRMA-26/U-CRMA-15) — devolvido ao `agent-master` para
decidir se entra como lacuna fechada da própria U-CRMB-14 ou unidade nova.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMB-03 completada (parcial) — limiar de abreviação de moeda sobe para 10 mil (CMCRM-034)

Achado do QA de ponta a ponta: `formatCurrencyBRL` (`shared/currency.ts`) abreviava a partir de
R$ 1.000 com 0 casa decimal — uma proposta real de R$ 2.400,80 aparecia como "R$ 2mil",
escondendo R$ 400,80 de diferença (um valor redondo e um valor com centavos relevantes ficavam
visualmente idênticos).

Corrigido: limiar sobe para R$ 10.000 (valor abaixo disso continua por extenso, com centavos);
a abreviação "mil" ganha 1 casa decimal e espaço antes do sufixo ("R$ 24,6 mil", em vez de
"R$ 2mil") — quem cruzar o novo limiar não perde granularidade. O limiar/formato de "M" (a
partir de R$ 1.000.000) não mudou — fora do achado.

`AccountIntelligencePanel.tsx` (card "Share of Wallet") tinha seu próprio
`Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 })`
local, truncando centavos e sem abreviar — trocado por `formatCurrencyBRL`, o mesmo formatador
que as outras 9 telas de moeda já usam (mesma unificação da Fase 2 do doc 18).
`pages/pipeline/ui.tsx:larguraDoEixoY` mede o rótulo dinamicamente
(`formatValue(...).length`) a cada render — não precisou de ajuste.

Prova: `shared/currency.test.ts`, 9/9 (`npx vitest run src/shared/currency.test.ts`),
incluindo os 3 casos novos do limiar (R$ 1.000/R$ 2.400,80/R$ 9.999 por extenso; R$ 10.000/R$
250.000/R$ 24.567 abreviados com 1 casa). `pnpm --filter web run typecheck` limpo.

**Achado da mesma unidade NÃO corrigido aqui, divergência de causa (CMCRM-048,
"Situação atual mostra 'BRL 2400.80'")**: a estimativa apontava 3 arquivos de frontend
(`OpportunityDetailPage.tsx:581`, `OpportunityQuickView.tsx:168`, `ProposalsPanel.tsx:385-402`)
como a causa. Lidos: os 3 hoje só exibem `opportunity.latestProposalSummary`, uma string JÁ
PRONTA persistida pelo backend (`OpportunitiesService.update`, nunca escrita direta) — nenhum
deles concatena moeda cru. A concatenação real
(`` `...${currency} ${totalValue.toFixed(2)}` ``, produzindo "BRL 2400.80") está em
`apps/api/src/modules/proposals/proposals.service.ts::buildLatestProposalSummary`, arquivo não
listado na estimativa e fora do módulo desta trilha (Propostas/Oportunidades — este contrato
cobre Admin/Usuários/Auth/Licença/Documentos/Comunicações). Devolvida ao `agent-master` em vez
de editar um arquivo fora do mandato desta trilha: recomendação é a mesma troca já feita aqui
— `buildLatestProposalSummary` passar a formatar `totalValue` com um formatador BRL real
(equivalente de backend ao `formatCurrencyExactBRL` do frontend, inclusive o símbolo "R$" e
separador de milhar) em vez do código ISO + `toFixed(2)` cru.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMA-26 completada (código/teste; envio real BLOQUEADO) — `POST /communications` abre thread nova de e-mail (CMCRM-030)

Achado do QA de ponta a ponta: o botão "+ Novo e-mail" (cabeçalho da Caixa de entrada,
`EmailQueueView.tsx`) ficava desabilitado com o próprio motivo escrito no tooltip —
"endpoint de backend que ainda não existe (`POST /communications`)". Confirmado:
`CommunicationsController` só tinha `PATCH :id`, `PATCH :id/claim` e `POST :id/messages`,
todos exigindo uma comunicação JÁ existente.

**Decisão do dono aplicável, D-EMAIL-TESTE-CMCRM (08/11/2026)**: o endereço autorizado para
provar o envio real é `alvaro.sakae@gmail.com`, uma mensagem por teste, assunto começando com
"QA CMCRM".

Corrigido: `POST /communications` novo (`CreateCommunicationDto`:
`to[]`/`cc[]`/`bcc[]`/`subject`/`body`/`bodyHtml`/`companyId`/`opportunityId`). Mesma regra de
envio real do `POST /communications/:id/messages` já existente — resolve a conexão de e-mail
PESSOAL de quem envia (`CustomEmailIntegrationService.resolveSendableConnection`, com fallback
documentado para a compartilhada da organização), revalida o host por IP a cada chamada (defesa
anti-DNS-rebinding), sanitiza o HTML de saída, e só persiste a comunicação + primeira mensagem
DEPOIS do SMTP confirmar o envio (erro real, nunca sucesso fingido; nenhuma linha fantasma se o
envio falhar). `companyId`/`opportunityId` passam pelo mesmo `assertCompanyRef`/
`assertOpportunityRef` que `CommunicationsService.update` já usa.

Prova (`test/integration/communications-create.spec.ts`, 3/3, Supertest com o
`ValidationPipe` global ligado explicitamente — a mesma lição do achado novo da U-CRMB-14
desta rodada, ver acima): recusa 400 sem conexão de e-mail configurada (nem pessoal nem
compartilhada); recusa 400 com destinatário com formato inválido; recusa 400 sem
`subject`/`body`/`to`. `tsc --noEmit` de `apps/api` limpo.

**Envio REAL BLOQUEADO nesta rodada**: a base de dev (`cmcrm-dedicated-postgres`) tem
**zero** linhas em `integration_custom_email_connections` — não existe NENHUMA conexão SMTP
real configurada neste ambiente (nem pessoal, nem compartilhada da organização). Sem uma
conexão real configurada, não há SMTP de verdade por onde provar o envio ponta a ponta — e
este executor não tem, não deve criar nem deve pedir credencial de e-mail real por conta
própria (conexão de e-mail pessoal é dado do próprio dono/usuário, configurado por ele em
"Minha Conta", nunca por um agente). **Devolvido ao `agent-master`**: para fechar esta prova,
o dono precisa configurar uma conexão de e-mail real (pessoal ou da organização) em algum
usuário da base de dev — depois disso, `POST /communications` com `to: ["alvaro.sakae@gmail.com"]`
e `subject: "QA CMCRM - U-CRMA-26"` fecha a prova, colando o `id` da mensagem devolvida
(`info.messageId` do nodemailer).

Diff completo desta unidade (SEGURANÇA — envio via SMTP a terceiro): `/tmp/f2-cmcrm1-e-U-CRMA-26.diff`.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — U-CRMA-15 completada — imagem remota do corpo de e-mail troca por placeholder local, CSP inalterada (CMCRM-015)

Achado do QA de ponta a ponta: a Caixa de entrada gerava 12 erros de console por thread —
`img-src 'self' data:` (`vite.config.ts:79`) é intencional (nunca deixar o corpo de um e-mail
pedir recurso a terceiro) e já bloqueava o pedido; o ruído vinha de o HTML da thread chegar com
`<img>` remotas intactas (assinatura, possível rastreador de abertura), o navegador tentar cada
uma, a CSP bloquear, e cada tentativa logar um erro — sem nenhum aviso visível na tela.

Corrigido: `blockRemoteEmailImages()` (novo, `communications-shared.tsx`), rodando DEPOIS de
`sanitizeHtml()` e ANTES do `dangerouslySetInnerHTML` em `EmailBodyHtml` (o componente real que
renderiza o HTML de uma thread, usado por `EmailQueueView`). Qualquer `<img src="http(s)://...">`
(ou protocol-relative `//...`) tem o `src` trocado por um placeholder local (`data:` URI, SVG
cinza "Imagem bloqueada") — nenhuma tentativa de rede sai do navegador. `srcset` é removido de
TODA `<img>` pelo mesmo motivo (mesmo vetor de rede do `src`). Quando pelo menos uma imagem é
trocada, aparece o aviso "Imagens bloqueadas por segurança." acima do corpo da mensagem.

**CSP não foi tocada** (`vite.config.ts` sem diff, confirmado) — a correção é só do lado de
renderização, nunca de afrouxar a política.

Escopo deliberadamente restrito a `EmailBodyHtml` (Caixa de entrada/thread), não ao
`sanitizeHtml()` genérico global: esse mesmo helper também é usado por
`AdminOrganizationPage.tsx` (preview do próprio modelo de assinatura da organização — conteúdo
autorado pelo Admin, contexto de confiança diferente de um HTML de thread que pode vir de
QUALQUER remetente externo); mudar o comportamento ali seria fora desta unidade.

Prova (`communications-shared.test.tsx`, 2/2): HTML com `<img src="http://...">` renderiza o
aviso "imagens bloqueadas" e o `<img>` final tem `src` `data:` (nunca `http`); HTML sem imagem
remota não mostra aviso nenhum. `pnpm --filter web run typecheck` limpo.

Diff completo desta unidade (SEGURANÇA — toca a renderização do corpo de e-mail):
`/tmp/f2-cmcrm1-e-U-CRMA-15.diff`.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — lacuna fechada — U-CRMB-14, pipe global ligado em `approvals.spec.ts`

O achado novo registrado acima ("teste 'sem justificativa' falha de verdade") foi devolvido ao
`agent-master` em f2-cmcrm1-e e voltou decidido em f2-cmcrm1-f: aplicar o mesmo
`app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform:
true }))` que `billing.spec.ts` já usa, no `beforeAll` de `approvals.spec.ts`.

Aplicado exatamente isso (import de `ValidationPipe` de `@nestjs/common` + a chamada entre
`createNestApplication` e `app.init()`, mesmo texto do pipe de `main.ts`). Com o pipe ligado, a
suíte inteira de `approvals.spec.ts` roda verde (12/12), incluindo o caso antes falho ("sem
justificativa: 400, mesmo quando a exceção de autoaprovação está ligada" → `expect(...).toBe
(400)`). Não foi preciso tocar o DTO nem o serviço: a causa era só a ausência do pipe no teste,
como já suspeitado — a validação de produção (`main.ts` real) sempre esteve correta.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — CMCRM-048 (resto da U-CRMB-03) — BRL real em `buildLatestProposalSummary`

Devolvido em f2-cmcrm1-e por estar fora do módulo desta trilha (Propostas/Oportunidades é
trilha 2); `agent-master` autorizou em f2-cmcrm1-f editar `proposals.service.ts` SÓ nesta
formatação, sem tocar no resto do resumo.

Consumidores de `latestProposalSummary` conferidos antes de mudar (grep completo, 11
arquivos): `OpportunityDetailPage.tsx:586`, `OpportunityQuickView.tsx:170` e
`ProposalsPanel.tsx` só renderizam a string direto (`<p>{opportunity.latestProposalSummary}</p>`),
nenhum faz parsing; `opportunities.service.ts` só lê/grava a coluna
`opportunities.latest_proposal_summary` como string opaca (`findById`, `update`);
`update-opportunity.dto.ts` só declara o campo como `string` opcional; `opportunity-products.spec.ts`
e `e2e/tests/products-and-proposals.spec.ts` dependem do efeito colateral (o campo É
atualizado), não do formato exato. Nenhum consumidor quebra com a mudança de formatação.

Trocado só `totalValue.toFixed(2)` por `totalValue.toLocaleString("pt-BR", { style: "currency",
currency: "BRL" })` — o mesmo formatador que `formatCurrencyExactBRL` usa no front
(`shared/currency.ts`). "Proposta v3 • Rascunho • BRL 2400.80" vira "Proposta v3 • Rascunho •
BRL R$ 2.400,80" (o código ISO `currency` continua onde estava, por instrução explícita de não
mudar o resto do resumo — ele não é lido por nenhum consumidor além de compor essa string).

Prova: teste unitário novo e puro, sem banco (`buildLatestProposalSummary` é privado e não usa
nenhuma das dependências do construtor, que entram como `null as never`) —
`test/unit/proposal-summary-currency-format.spec.ts`, 3/3
(`npx vitest run test/unit/proposal-summary-currency-format.spec.ts`), incluindo o caso real do
achado (R$ 2.400,80) e separador de milhar (R$ 125.000,00). `npx tsc --noEmit` de `apps/api`
limpo.



## QA E2E das demos (08/11/2026) — F2, trilha 1 — ressalva S1 da revisão de segurança — U-CRMB-23, PATCH /users/:id/assignment contra teamId/permissionProfileId de outra organização (CMCRM-043)

Ressalva da revisão de segurança sobre a unidade já fechada U-CRMB-23: confirmar que
`teamId`/`permissionProfileId` em `PATCH /users/:id/assignment` são validados como da MESMA
organização do ator antes de aceitos.

Conferido antes de mudar código: `updateUserAssignment` (`users-teams.service.ts:480`) já SELECT
`permission_profiles`/`teams` por id dentro de `withTenant()`, e as duas tabelas têm `force row
level security` com policy `organization_id = current_org_id()` (migrations 0003 e 0036 — texto
dessas migrations confirma, não presumido). Um id de outra organização já é invisível para essas
consultas — o `SELECT` não encontra linha, e o service já lança `BadRequestException` ("equipe
inválida"/"perfil de acesso inválido"), nunca grava. Achava-se documentado como achado de
segurança independente da própria Fase 14 (comentário já existente no código). Nenhum
consumidor de `updateUserAssignment` (`apps/web/src/api/users-teams.ts`, tipado como
`Promise<unknown>`) lê o corpo da resposta, então manter o status 400 (em vez do 404/403
sugerido na ressalva) não quebra nada — e é o MESMO status que o método já usa para "id que não
existe", que é indistinguível de "id de outra organização" por desenho (a RLS nunca revela a
diferença entre as duas, de propósito).

**Nenhum código de produção mudou** — a validação já existia, só não tinha prova própria.
Decisão: travar o comportamento existente com teste novo em vez de introduzir um status code
novo e inconsistente com o resto do método.

Prova (`users-teams.spec.ts`, teste novo "U-CRMB-23 (S1)"): cria organização B com equipe e
membro (perfil `executivo-comercial`) sintéticos; org_admin da organização A tenta
`PATCH /users/:id/assignment` com o `teamId` e depois o `permissionProfileId` da organização B
— os dois recusam 400 com a mensagem esperada, e o `team_id`/`permission_profile_id` do membro
da organização A no banco continuam intactos (consulta direta depois da tentativa).
`npx vitest run test/integration/users-teams.spec.ts -t "U-CRMB-23"`: 1/1.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — ressalva S2 da revisão de segurança — U-CRMA-26, limite de envio em communications.service.ts#create (CMCRM-030)

Ressalva da revisão de segurança sobre a unidade já fechada U-CRMA-26: `POST /communications`
dispara SMTP real sem nenhum limite de taxa — diferente dos outros envios (raro/manual), este é
o primeiro ponto de `communications` pensado para abrir thread nova a qualquer momento.

Conferido antes de mudar: não existe `@nestjs/throttler` no repositório, mas existe motor
próprio já consolidado (`RateLimitBucketStore`, `apps/api/src/modules/shared/`), usado por
`CopilotRateLimitGuard`, `SimpleRateLimitGuard` (cnpj-enrichment) e `GlobalRateLimitGuard` —
mesma janela fixa, mesma poda de memória, mesmo formato de erro 429 com `Retry-After`. Reusado
tal qual, sem reimplementar.

Corrigido: `CommunicationsService` ganha `private readonly sendRateLimit = new
RateLimitBucketStore()` e `create()` consome dois baldes ANTES de qualquer trabalho (resolução
de conexão SMTP, envio real): `communications:user:<email>` (30/hora) e
`communications:org:<organizationId>` (200/hora). Erro 429 em pt-BR nos dois casos
("muitos e-mails enviados por este usuário/esta organização em pouco tempo — tente novamente em
Xs"), igual ao padrão dos outros 3 guards.

Prova (`communications-create.spec.ts`, 2 testes novos): (1) 31 chamadas HTTP reais do MESMO
usuário — as 30 primeiras recusam 400 (sem conexão de e-mail configurada, mesma causa já provada
nos testes vizinhos), a 31ª recusa 429 com a mensagem por usuário; (2) 201 chamadas diretas ao
serviço, intercaladas entre 7 usuários da MESMA organização (nenhum usuário sozinho passa de 29,
abaixo do teto individual de 30) — as 200 primeiras recusam 400, a 201ª recusa 429 com a
mensagem por organização, provando que o limite por organização é real e independente do limite
por usuário. `npx vitest run test/integration/communications-create.spec.ts`: 5/5.
`npx tsc --noEmit` de `apps/api` limpo.


## QA E2E das demos (08/11/2026) — F2, trilha 1 — ressalva S3 da revisão de segurança — U-CRMA-15, blockRemoteEmailImages cobre <source srcset> e background-image inline (CMCRM-015)

Ressalva da revisão de segurança sobre a unidade já fechada U-CRMA-15: o aviso "imagens
bloqueadas" só cobria `<img src>` remota (e já removia `<img srcset>` incondicionalmente, achado
já coberto na correção original). Faltava `<picture><source srcset>` e
`style="background-image:url(...)"` inline — os dois sobrevivem a `sanitizeHtml()`
(`DOMPurify.sanitize` com configuração padrão permite `style` e as tags HTML5 `picture`/`source`)
e são o MESMO vetor de rede que `<img src>`: o navegador tenta buscar antes de qualquer CSS/JS
rodar, a CSP (`img-src 'self' data:`) bloqueia, mas sem o aviso visível e com o mesmo ruído de
console que a unidade original já tinha corrigido para `<img>`.

Corrigido em `blockRemoteEmailImages()` (`communications-shared.tsx`): `<source>` (dentro ou
fora de `<picture>`) perde `srcset`/`src` sempre, mesmo tratamento incondicional de `<img
srcset>`. Novo helper `sanitizeInlineBackgroundImage()` troca qualquer `url(...)` remoto dentro
de uma declaração `background`/`background-image` de um atributo `style` pelo MESMO placeholder
local (`data:` SVG), em qualquer elemento com `style`. CSP não foi tocada.

Prova (`communications-shared.test.tsx`, 3 testes novos, um por forma): `<picture><source
srcset="http://...">` perde o `srcset`, com aviso; `<img src="data:..." srcset="http://...">`
perde o `srcset` mesmo com `src` local; `<div style="background-image:url(http://...)">` tem o
`style` trocado (sem `http://`, com `data:image/svg`), com aviso. `npx vitest run
src/pages/communications/communications-shared.test.tsx`: 5/5 (2 testes originais + 3 novos).
`npx tsc --noEmit` de `apps/web` limpo. `npx eslint` limpo (a primeira versão do regex de
`url(...)` disparou `sonarjs/super-linear-regex`; reescrito sem backreference/classe de
caracteres aninhada, mesmo resultado).
## QA E2E das demos (08/11/2026) — F2, trilha 2 — RESTO da U-CRMA-18 — gate de capacidade no botão "+ Pipeline" (sem achado numerado, achado original já fechado pela trilha 1)

A trilha 1 (`qa-f2-cmcrm-t1`, commit `faad496`) já havia exposto `user.capabilities` na sessão
e o helper `temCapacidade()`/`user.role === "org_admin"` em `useSession.ts`, aplicando o padrão
em vários diálogos. `AdminPipelinesPage.tsx` ficou de fora daquela rodada: `POST /pipelines`
já é só-`org_admin` no servidor (`OrgAdminGuard`, `pipelines.controller.ts`), mas o botão
"+ Pipeline" ficava sempre ativo para qualquer um que abrisse a tela (a leitura, `GET
/pipelines`, é só `JwtAuthGuard`) — quem não é Administrador da Organização só descobria a
recusa depois de preencher o diálogo e enviar.

Corrigido com o MESMO padrão já registrado em `AdminCommercialRulesPage.tsx` para rota também
restrita por `OrgAdminGuard` (não por capacidade): `const podeAdministrar = user?.role ===
"org_admin"`, botão com `disabled={busy || !podeAdministrar}` e `title` explicando o motivo
quando desabilitado.

Prova: trecho do diff (`git diff` do arquivo) mais `tsc --noEmit` limpo de `apps/web` — a
tela não tem suíte de componente própria (mesmo padrão já registrado em unidades anteriores
desta fase para páginas de admin sem teste de componente).

## QA E2E das demos (08/11/2026) — F2, trilha 2 — U-CRMB-07 completada — Consumo de IA e Governança de IA deixam de divergir entre si e de si mesmos (CMCRM-036, CMCRM-055, CMCRM-057)

Três achados do QA de ponta a ponta, mesma família: números de consumo de IA que não fecham
entre telas ou entre abas da mesma tela — não por conta errada, por **chave de merge errada**
em três lugares diferentes do mesmo pipeline de dados (`AiUsageService.getUsage`,
`BillingService.getAiGovernanceStatus`).

1. **CMCRM-036** (usuário em 2 linhas) — o CMSaaS identifica quem chamou pelo NOME
   (`actorRef`, D12, 23/08/2026, `gateway.ts`: "o nome vai para `actor_ref`... até 23/08/2026
   o CMSaaS recusava com 400 qualquer valor com espaço"), e o local identifica por id
   (`ai_runs.created_by_user_id`). São strings diferentes para a MESMA pessoa; o merge por
   igualdade crua de `key` (`chaveDoMapa`) nunca as juntava — a mesma pessoa abria uma linha
   com o faturado (chave = nome) e outra com o local (chave = id), as duas com o MESMO rótulo
   exibido (porque `resolverRotulos` já resolvia o id para o nome na hora de rotular), o que
   parecia "usuário duplicado" na tela.

   Corrigido em `ai-usage.service.ts`: `resolverIdsPorNome()` resolve o nome remoto de volta
   para o id local quando bate com EXATAMENTE um usuário desta organização (nome ambíguo ou
   sem usuário correspondente mantém a chave crua — nunca arrisca fundir a chamada de uma
   pessoa na linha de outra); `normalizarLinhaRemota()` aplica essa troca antes da linha
   entrar no acumulador.

2. **CMCRM-057, metade 1** ("Por tarefa" lista agente, execução sempre vazia) — o `task_type`
   que o CMSaaS recebe não é só tarefa de sistema: o roteamento de modelo por agente
   (`callModel`, `agent-runtime.ts`) reusa o próprio `agentKey` como `task_type` (ex.
   "copiloto"), sem o prefixo `sistema:` que as tarefas de sistema de verdade levam
   (`sistema:transcricao-reuniao` etc.) — e sem esse prefixo, nunca existe execução LOCAL
   correspondente (o local só grava `sistema:<tarefa>`), daí a linha de agente com execução
   sempre vazia. `normalizarLinhaRemota()` descarta (retorna `null`) toda linha remota do
   recorte "tarefa" sem o prefixo `sistema:` (é agente fazendo roteamento de modelo, não
   tarefa) e retira o prefixo das que têm, para casar com a mesma convenção que `lerLocais()`
   já aplicava do lado local.

3. **CMCRM-057, metade 2** (cartão "execuções registradas" muda com a aba, 0 em "Por tarefa")
   — os cartões do topo liam `totalLocalRuns` da MESMA consulta filtrada por dimensão
   (`lerLocais()`), que no recorte "tarefa" já vem filtrada só para `sistema:*` — por isso o
   cartão caía para 0 ao trocar de aba, com as mesmas execuções ainda lá, só fora do filtro
   daquele recorte. `contarTotalLocal()` (nova) conta o total do ciclo INDEPENDENTE da aba —
   os cartões do topo respondem "quanto esta instalação rodou no ciclo", não "quanto rodou
   NESTE recorte".

4. **CMCRM-055** (Governança de IA x Consumo de IA, mesmo ciclo, números diferentes minutos
   depois das mesmas execuções) — não era cálculo errado, era frescor: "Consumo de IA"
   (`AiUsageService.getUsage`) já chamava o CMSaaS AO VIVO; "Governança de IA" (Dados e
   branding → `BillingService.getAiGovernanceStatus`) lia só o snapshot do heartbeat
   (`platform_installation_status`, até ~1800s atrasado). `BillingService` ganhou
   `buscarCicloVivo()`: tenta o MESMO agregado vivo (`fetchCmsaasUsageSummary`) que a outra
   tela já usa, e só cai para o heartbeat quando o CMSaaS não responde ou não há chave
   configurada — a mesma prioridade "CMSaaS vivo manda, heartbeat é complemento" que
   `resolverCiclo()` já aplicava em `ai-usage.service.ts`. `billing_due_day` não existe no
   agregado vivo e continua vindo do heartbeat nos dois casos.

Prova: `apps/api/test/unit/ai-usage-normalizar-linha-remota.spec.ts` (novo, 6 testes) exercita
as duas causas de `normalizarLinhaRemota()` isoladas (sem banco nem rede) — confirmado que
falha nos 3 casos relevantes se a função for revertida para `return linha;`.
`apps/api/test/integration/billing.spec.ts`: o teste de "consumo por tarefa" ganhou a
asserção `totalLocalRuns === 2` (contra as 2 execuções do `beforeAll`, 1 de sistema + 1 de
agente — antes da correção dava 1, só a de sistema); teste novo "governança de IA tenta o
agregado vivo e degrada para o heartbeat sem erro" prova que `buscarCicloVivo()` não quebra a
rota quando não há chave do CMSaaS (confirmado: 8/8 testes de integração verdes, incluindo os
6 pré-existentes). `tsc --noEmit` de `apps/api` limpo.

## QA E2E das demos (08/11/2026) — F2, trilha 2 — U-CRMB-25 completada — PreSales não aparece mais "Integrado" numa aba e "Não configurada" em outras (CMCRM-035)

Achado do QA: a mesma integração PreSales parecia dizer coisas diferentes em telas diferentes.
Investigando os TRÊS consumidores apontados no achado, a causa real não era "três fontes
desencontradas de uma verdade só" — eram **duas verdades legítimas e deliberadamente
independentes**, sem rótulo que avisasse qual é qual:

1. **Par TÉCNICO** (`PresalesIntegrationTab.tsx` → `PresalesService.status()` → `lerEstadoDoPar`
   + a conta "integrado"/`motivo`) — o que o CMSaaS declarou: há chave, endereço configurado,
   fila habilitada do lado do PreSales. Ninguém liga isto na tela; é consequência do par.
2. **Interruptor COMERCIAL** (`OtherIntegrationsTab.tsx` → `entry.configured`/`entry.enabled`,
   e `AccountIntelligencePanel.tsx`/`buildWhitespace` → `integration_settings.enabled` direto)
   — o Administrador da Organização liga manualmente para liberar o menu de Propostas
   (`catalog.unlocked.proposals`). `integration-catalog.ts` já documentava isso como decisão
   deliberada ("é gate comercial de interface, não fronteira de dado") — mudar para o par
   técnico decidir o menu quebraria essa decisão. Confirmado: `AccountIntelligencePanel` e
   `OtherIntegrationsTab` já liam a MESMA fonte (o interruptor) — eram consistentes ENTRE SI;
   só o par técnico, numa aba separada, parecia contradizer os dois por nunca aparecer ali.

Por isso a correção não unificou as duas verdades (seria piorar, misturando gate comercial com
status técnico) — fez a mesma CONTA do par técnico ficar visível nos dois lugares que falam
dele, para nunca mais divergir por reimplementação:

- `avaliarEstadoDoPar()` (nova, `packages/db/src/presales-pair.ts`) — extraída de dentro de
  `PresalesService.status()`, que passou a só chamá-la. ÚNICA conta de "integrado"/`motivo`.
- `IntegrationCatalogService.getCatalog()` ganhou o campo `technicalPair` (null para toda
  entrada que não seja `presales`), chamando a MESMA `lerEstadoDoPar()` + `avaliarEstadoDoPar()`
  — nunca uma segunda leitura do par.
- `OtherIntegrationsTab.tsx` mostra agora DOIS selos lado a lado na entrada PreSales: o
  interruptor comercial (já existia) e "Par técnico: integrado/não integrado" (novo) — as duas
  verdades, cada uma com o seu rótulo, na mesma tela que antes só mostrava uma.
- `AccountIntelligencePanel.tsx` (whitespace) não mudou: já lia o interruptor comercial, o
  conceito certo para decidir se o catálogo de produtos aparece (D37: catálogo é do CRM, não
  sincronizado com o PreSales) — confirmado consumidor, sem causa para alterar.

Prova: `apps/api/test/unit/presales-avaliar-estado-do-par.spec.ts` (novo, 7 testes) fixa o
contrato da função isolada (todos os motivos, sem banco nem rede).
`apps/api/test/integration/integration-catalog-technical-pair.spec.ts` (novo, 2 testes) — o
CORPO de `GET /integrations/catalog`: a entrada `presales` carrega `technicalPair` (sem par
declarado nesta org sintética: `integrated: false`, motivo honesto de ausência de chave),
entradas que não são `presales` continuam com `technicalPair: null`; confirmado que falha
(`technicalPair` fica `null` para `presales` também) se a atribuição for revertida.
`apps/api/test/integration/presales-pair.spec.ts` (9 testes pré-existentes) continua verde —
o refactor de `PresalesService.status()` não mudou o contrato. `tsc --noEmit` de `apps/api` e
`apps/web` limpos.

## QA E2E das demos (08/11/2026) — F2, trilha 2 — U-CRMB-15 PARCIAL — "Por que esta pontuação?" avisa que usa IA e para de insistir na mesma visita (CMCRM-037)

Achado do QA: o botão "Por que esta pontuação?" (ficha do Lead) chama IA sem avisar e falha
com 502 "nenhum modelo foi configurado". Confirmado o diagnóstico já mapeado: o 502 é falha
FECHADA deliberada do gateway (`pair_unresolved`) porque a tarefa `sistema:explicacao-
pontuacao-lead` ainda não tem par provider+model curado no CMSaaS — código do CMCRM correto,
defeito de configuração + UX.

**Abordagem pedida**: "expor disponibilidade da tarefa de IA ao front e desabilitar o botão
com motivo". Ao implementar, apareceu uma colisão com uma decisão do dono JÁ CODIFICADA:
`LeadsService.getScoreExplanation()` tem o comentário "Em falha, NENHUMA linha é gravada — o
próximo clique tenta de novo, exatamente a disciplina 'não grava cache de erro' do desenho do
dono" (K-E2, 19/10/2026). Saber de antemão, numa ABERTURA NOVA da ficha, se a tarefa está
disponível exige alguma memória de falha anterior — e é exatamente isso que aquela decisão
proíbe gravar para esta tarefa.

**O que foi corrigido agora (não depende da decisão em conflito):**
1. O botão passou a dizer que usa IA ("Por que esta pontuação? (usa IA)") e ganhou `title`
   explicando o que acontece no clique — a metade "chama IA sem avisar" do achado.
2. Depois de UMA tentativa falhar com 502 nesta mesma visita à ficha, o botão fica desabilitado
   com o motivo real (`scoreExplanationError`) em vez de deixar a pessoa insistir no mesmo
   clique que já disse por que não vai funcionar. Isto é estado de componente React, nunca
   gravado no servidor — a próxima ABERTURA da ficha volta a tentar do zero, preservando ao pé
   da letra a garantia que o dono pediu em K-E2.

**O que ficou de fora, e por quê — devolvido com recomendação:** desabilitar o botão
PROATIVAMENTE, ANTES do primeiro clique, numa visita nova à ficha (o resto do pedido da
abordagem) exigiria o backend lembrar que a última tentativa falhou com `pair_unresolved` —
ou seja, cachear o erro, o que a ordem do dono de 19/10/2026 proíbe explicitamente para esta
tarefa. Não inventei uma excecão a essa regra por conta própria. Recomendação: se o dono quiser
o aviso PROATIVO entre sessões, a forma que não contradiz K-E2 é um sinal SEPARADO do cache de
explicação — por exemplo, uma marca "última tentativa: pair_unresolved, em <quando>" fora de
`ai_runs` (não é a explicação, não é reaproveitada como cache dela), com um TTL curto para
nunca travar o botão para sempre depois que a curadoria do CMSaaS resolver o par. Sem essa
decisão explícita, a disciplina "não grava cache de erro" continua valendo por cima da
abordagem.

Prova: trecho do diff de `LeadDetailPage.tsx` (acima) e `tsc --noEmit` de `apps/web` limpo —
a tela não tem suíte de componente própria (mesmo padrão já registrado nas unidades anteriores
desta fase para páginas sem teste de componente).

## QA E2E das demos (08/11/2026) — F2, trilha 2 — U-CRMB-11 completada — modo "teste real, sem efeito" e seletor de agente/alvo deixam de ser uma armadilha (CMCRM-051, CMCRM-058)

Dois achados da mesma unidade, ambos em `/app/admin/ai/runs` (e no botão "Testar" de
`AdminAiSkillsPage.tsx`, que leva até lá já com `agentKey` na URL).

1. **CMCRM-051** — só existiam dois modos: `dry_run` (nunca chama o provedor — útil para
   inspecionar tools/prompt, inútil para testar o JULGAMENTO do modelo) e `real` (chama de
   verdade e, se o modelo propuser uma ação, enfileira uma aprovação pendente REAL — sem
   intenção, o admin "testando" o agente criava trabalho de verdade para um humano decidir).
   Não havia meio-termo. Terceiro modo, `teste_real` ("Teste real, sem efeito"): chama o
   provedor de verdade (tokens/custo reais, mesmo caminho de `real`), mas o gate de
   `runAiAgentActivity` (`infra/temporal/src/activities.ts`) que hoje só poupava `dry_run` de
   criar aprovação/efeito passa a poupar os dois — `if (outcome.status === "concluido" ||
   input.mode === "dry_run" || input.mode === "teste_real")`. O literal do modo foi somado (não
   substituído) em todo o trajeto duplicado entre os dois processos deployáveis (`apps/api`:
   `RunAgentDto`, `AiAgentsService.run()`, `AiAgentsTemporalClientService`,
   `CreateAiRunInput`; `infra/temporal`: `RunAiAgentActivityInput`, `RunAiAgentInput`,
   `ai-agent-trigger.ts`) — nenhum consumidor existente (copiloto, read.ai, inteligência de
   conta) passa `teste_real`, todos continuam hardcoded em `"real"`.

   O botão "Testar" (`AdminAiSkillsPage.tsx`) sempre chega em `/app/admin/ai/runs` com
   `agentKey` na URL — a página passou a abrir em `teste_real` quando chega assim (e em
   `dry_run` numa visita direta, sem esse parâmetro), em vez de abrir sempre em `dry_run` como
   antes.

   O campo de alvo (lead/oportunidade/empresa), que exigia o admin já ter o UUID de outro
   lugar, virou busca por nome: `TargetSearchField` (novo, local a `AdminAiRunsPage.tsx`)
   reaproveita a MESMA busca global do ⌘K (`GET /search`, `search.ts`), filtrada ao tipo de
   alvo escolhido — mesmo padrão de `CompanySearchField.tsx` (`CreateOpportunityDialog`/
   `ConvertLeadDialog`), não promovido a componente compartilhado pelo mesmo motivo que aquele
   já não é (um único consumidor cada).

2. **CMCRM-058** — o seletor de agente da tela era uma lista estática (`AGENT_OPTIONS`, 7
   itens) paralela ao catálogo real do backend (9 agentes): tinha `atendimento-inicial-
   whatsapp` (nunca existiu em `AGENT_CATALOG`) e faltavam `inteligência de Conta`, `Análise de
   IA` e `Copiloto`. O mesmo descompasso estava no TIPO `AgentKey` de `apps/web/src/api/ai.ts`.
   Corrigido chamando `listAgents()` (já usado por `AdminAiSkillsPage.tsx`/
   `AdminAiAutonomyPage.tsx`, `GET /ai/agents`, o catálogo real) para montar as opções do
   `Select`, e corrigindo a união `AgentKey` para os 9 chaves reais do catálogo.

Prova (um teste de integração novo, contra o Postgres de teste real — `infra/temporal/test/
ai-run-teste-real-mode.spec.ts`): `gestor-comercial` em modo `teste_real` propõe uma ação real
(`propose_suggestion`/`mark_opportunity_at_risk`, via `fetch` stubado) e a execução fecha como
`concluido`, com custo > 0 (prova de que o provedor foi chamado de verdade) e ZERO linhas em
`approvals` para a organização — revertido o gate em `activities.ts` (voltando a checar só
`dry_run`), o mesmo teste falha (`status` vira `'falha'`, não `'concluido'`), confirmando que o
teste prende a regressão. `tsc --noEmit` limpo em `apps/api` e `infra/temporal`; `tsc -b` de
`apps/web` sem erro novo (o único erro do pacote, em `OtherIntegrationsTab.tsx:104`, é
preexistente — não tocado por esta unidade, devolvido como achado novo).

## QA E2E das demos (08/11/2026) — F2, trilha 2 — U-CRMB-12 completada — agente "automatico_informativo" deixa de criar aprovação pendente, e a aprovação de IA passa a dizer o que acontece ao Aprovar (CMCRM-052)

`baselineAutonomy: 'automatico_informativo'` (doc 01 §11.2, `agent-catalog.ts`) diz que o agente
só informa — nunca propõe algo que peça decisão humana. Nada no runtime verificava isso:
`runAiAgentActivity` (`infra/temporal/src/activities.ts`) só poupava `dry_run`/`teste_real` de
criar aprovação real; qualquer execução com `outcome.status === 'proposto'` virava fila
pendente, mesmo vinda de um agente informativo. Na prática só `gestor-comercial` pode cair
nisto: é o único agente com este baseline E `canProposeAction: true` no catálogo runtime
(`infra/temporal/src/ai/agent-catalog.ts`) — os outros quatro informativos
(`assistente-comercial`, `inteligencia-conta`, `analise-ia`, `copiloto`) têm
`canProposeAction: false`, nunca chegam a propor nada.

Corrigido com um novo ramo em `runAiAgentActivity`, logo depois do bloco que já tratava
`dry_run`/`teste_real`/`concluido`: quando `autonomyLevel === 'automatico_informativo'`, a
execução fecha como `'concluido'` (nunca cria `approvals`/`approval_items`) e notifica os
administradores da organização pelo MESMO canal que `'aprovacao_pendente'` já usa
(`notifyOrgAdmins`, tabela `notifications`), com `kind: 'observacao_ia'` — o achado real da IA
não se perde, só deixa de virar um item que pede decisão de alguém.

A segunda metade do achado — "a aprovação da Inteligência de Oportunidade não diz o que será
feito ao Aprovar" — é um gap diferente, na UI: `ApprovalsPage.tsx` já renderizava o conteúdo
real da ação proposta para `create_task`/`draft_communication_reply`/`create_lead` (achados de
revisões de segurança anteriores, Fases 10/13/14), mas nunca para `mark_opportunity_at_risk`
(Inteligência de Oportunidade e o próprio Gestor Comercial, quando a autonomia for promovida
para `pacote_aprovacao` por decisão do dono) nem para `update_lead_field` (Qualidade do CRM) —
o aprovador via só o `label` truncado, sem saber que motivo vai para `opportunities.risks` ou
que campo/valor vai sobrescrever o lead. Dois blocos novos, mesmo padrão dos já existentes;
`AiSuggestionActionArgs` (`apps/web/src/api/approvals.ts`) ganhou os campos `reason`/
`opportunityId`/`field`/`value` que faltavam no tipo.

Prova (dois testes de integração novos, contra o Postgres de teste real, mesmo padrão de
`ai-run-teste-real-mode.spec.ts` da U-CRMB-11):
`infra/temporal/test/ai-run-automatico-informativo.spec.ts` — `gestor-comercial` em modo
`real` propõe `mark_opportunity_at_risk` (via `fetch` stubado) e a execução fecha `concluido`,
ZERO linhas em `approvals`, e UMA notificação `kind: 'observacao_ia'` para o admin da
organização; revertido o gate (`if (autonomyLevel === 'automatico_informativo')` → `if
(false)`), o mesmo teste falha (`status` vira `'falha'`), confirmando que o teste prende a
regressão. `tsc --noEmit` limpo em `infra/temporal`; `eslint`+`tsc -b` de `apps/web` sem erro
novo (mesmo erro preexistente de `OtherIntegrationsTab.tsx:104` já registrado na U-CRMB-11, não
tocado por esta unidade).

## QA E2E das demos (08/11/2026) — F2, trilha 2 — U-CRMB-08 completada — Base de conhecimento deixa de prometer grounding que não existe, e o botão de teste de IA governada explica o próprio motivo (CMCRM-053, CMCRM-056)

Dois achados da mesma unidade — a promessa que a tela faz não bate com o que o produto prova
hoje.

1. **CMCRM-053** — `/app/admin/ai/knowledge` dizia na descrição "usada como grounding real
   pelos agentes de IA" e marcava toda entrada ativa como "Ativa". Nenhuma das duas é
   verdade: `ai-knowledge.service.ts` confirma no próprio comentário que a busca vetorial real
   (embeddings, pgvector já disponível) "fica para trabalho futuro" — o `findRelevant()` que
   existe é ILIKE textual simples —, e medido agora: `findRelevant()` não tem NENHUM chamador
   em todo `apps/api/src` (grep limpo). Nenhum agente do catálogo (`agent-catalog.ts`, os dois
   lados, `apps/api` e `infra/temporal`) lista uma tool de conhecimento. A entrada é gravada e
   fica exatamente como digitada, sem efeito sobre nenhuma resposta de agente.

   Corrigido só na tela (nenhuma capacidade nova foi criada, porque nenhuma é usada):
   descrição honesta ("fica pronta para grounding; hoje nenhum agente consulta este
   conteúdo"), um aviso visível (não um banner de erro — `InlineError` é vermelho/`role=alert`,
   errado para um estado que não é falha) explicando as duas lacunas reais (sem busca vetorial
   ainda; sem nenhum agente com a ferramenta), e citando que o grounding real, quando as duas
   existirem, também vai depender do add-on `ia_kb` — que a tela agora lê de verdade
   (`getAiGovernanceStatus()`, já usado em `AdminOrganizationPage.tsx`) em vez de supor. O
   badge de cada entrada deixou de dizer "Ativa" (falso: nada a ativou) e passou a dizer
   "Pendente de indexação" (`variant="warning"`).

2. **CMCRM-056** — o botão "Testar chamada de IA governada" (achado pelo QA em
   `AdminSystemHealthPage.tsx`/`AdminSubscriptionPage.tsx`, mas o controle real mora em
   `AdminOrganizationPage.tsx` — "Dados e branding"/"Governança de IA (CMSaaS)", arquivo
   divergente do trecho, causa confirmada igual) fica `disabled` sem `title` quando o add-on
   `ia_kb` não está habilitado — o único jeito de saber o motivo era notar o badge "Add-on
   ia_kb não habilitado" em outro canto da tela, sem ligação visual com o botão.

   Corrigido com o mesmo padrão já usado nesta casa para controle desabilitado por motivo que
   não é óbvio (`title` explicando) — e, como `title` só aparece ao passar o mouse, um texto
   VISÍVEL junto ao controle, com um link real para "Administração → Subscrição" (reaproveita
   `navigate`, já importado e já usado no mesmo componente para o mesmo destino).

Prova: trecho do diff das duas telas (`AdminAiKnowledgePage.tsx`, `AdminOrganizationPage.tsx`)
mais `eslint`+`tsc -b` de `apps/web` limpos (único erro do pacote, preexistente em
`OtherIntegrationsTab.tsx:104`, já registrado nas unidades anteriores desta trilha, não tocado
aqui) — mesmo padrão já aceito nesta fase para tela de administração sem suíte de componente
própria (U-CRMB-07, U-CRMB-11, U-CRMB-15).

## QA E2E das demos (08/11/2026) — F3, trilha 1b — U-CRMB-04 — D-ARQUIVAR: arquivamento lógico nos 9 cadastros raiz (CMCRM-059)

**D-ARQUIVAR (decisão do dono, 09/11/2026).** Nenhum dos 9 controllers de cadastro raiz
(companies, people, leads, tasks, meetings, economic-groups, documents, proposals,
activities) tinha `@Delete(":id")` — causa real do CMCRM-059: a ausência é do backend (nunca
existiu coluna de arquivamento), não da UI. A decisão do dono: arquivamento é sempre LÓGICO
(`archived_at timestamptz`, nulo é o estado normal, nunca `DELETE` físico), quem pode EDITAR o
cadastro pode arquivar (mesmo guard de escrita, `BusinessWriteGuard`), com confirmação e
auditoria; arquivar empresa/pessoa com oportunidade ABERTA é RECUSADO (409 com a lista dos
vínculos abertos — para as outras 7 entidades não há essa regra, arquivar é incondicional);
arquivado some de listagens/relatórios/KPIs/agentes de IA mas continua no histórico, na
auditoria e na exportação LGPD (`findById` nunca filtra arquivado, mesmo padrão já usado por
`ai_knowledge_entries.archived_at`); DESARQUIVAR é restrito ao Administrador da Organização;
NUNCA cascata entre as 9 tabelas. CRIAR um registro novo apontando para um cadastro já
arquivado é recusado na validação (400 em pt-BR, `assertNotArchived`,
`apps/api/src/modules/permissions/archive.ts`); um vínculo ANTIGO que já apontava para o
registro não é reescrito.

Implementação (onda 1, migrations 0115-0116 em `packages/db/migrations/`): `archived_at` nas
9 tabelas (0115); índice parcial `WHERE archived_at IS NULL` nas 4 de maior volume —
companies/people/leads/tasks (0116). **Divergência encontrada contra a causa mapeada**: o
mapa funcional desta sessão (`/tmp/f3-cmcrm1b-a.txt`, item 3) tinha medido `economic_groups`
como a única das 9 FORA de `GENERIC_AUDIT_TABLES` (migration 0013) e por isso sem auditoria —
só que a migration 0016 (`economic-groups`, linhas 13-14 e 118), que roda DEPOIS da 0013, já
cria `create trigger audit_economic_groups ... execute function audit_log_capture()` na
própria criação da tabela (comentário original da 0016 já diz isso: "Reaproveita
`audit_log_capture()` — nenhuma função nova criada"). A causa mapeada estava desatualizada —
confirmado ao aplicar a migration nova (0117, removida desta entrega) contra o Postgres de
teste: `trigger "audit_economic_groups" for relation "economic_groups" already exists`. Das
9 tabelas, as 9 já tinham auditoria automática antes desta sessão — nenhuma migration de
trigger foi necessária. Cada serviço dono ganhou
`includeArchived` (default `false`) em `list()`/equivalente, e o campo `archived?: boolean` no
DTO de atualização (sem rota `DELETE` nova) — `meetings`/`documents` não tinham NENHUM `PATCH`
até aqui (só `POST`/`GET`); os dois ganharam um `PATCH :id` mínimo só para este campo.
Consumidores ajustados: `dedup.service.ts` já incluía arquivado na checagem de duplicidade (a
consulta nunca filtrava nada — confirmado, não alterado); `enrichment.service.ts` para de
reenriquecer automaticamente empresa arquivada (`listCompaniesDueForRefresh`);
`search.service.ts`, `account-facts.service.ts`, `today-overview.service.ts` (via
`tasks.listMyDay`/`meetings.listToday`) e os dois arquivos de IA do Temporal
(`agent-runtime.ts`, `copilot-scoped-tools.ts`) passam a excluir arquivado das leituras que
alimentam busca global, Conta 360, Meu Dia e as tools do agente/copiloto.

Lacuna registrada (não implementada nesta onda, fora do mandato desta sessão): a UI
("Arquivar"/"Desarquivar" com confirmação, filtro "Mostrar arquivados") fica para a próxima
onda — esta trilha é só API e banco. Lacuna técnica conhecida: quando um PATCH reenvia o MESMO
valor de FK que uma empresa/grupo/pessoa já tinha antes (ex.: resubmissão de formulário sem
mudar `economicGroupId`), e esse alvo foi arquivado nesse intervalo, `assertNotArchived`
recusa com 400 mesmo sem o vínculo ser novo — a regra do dono fala de vínculo NOVO; o caso de
reenvio do mesmo valor não foi diferenciado nesta onda.

Prova: testes de integração contra o Postgres de teste desta worktree (ver `docs/07-PROVA.md`).

## QA E2E das demos (08/11/2026) — F3, trilha 1b — U-CRMB-04-RESSALVAS — ressalvas da revisão de segurança independente sobre 324b9377

Cinco ressalvas da revisão de segurança independente sobre o commit `324b9377` (onda de API do
D-ARQUIVAR acima), cada uma corrigida ou confirmada já correta:

1. **`existing.archivedAt` do `update()` pode vir `undefined`?** Não — `LIST_COLUMNS` (usado por
   `selectListBuilder`/`findById` de `ProposalsService`) já selecionava `proposals.archived_at as
   archivedAt` antes desta sessão, e o mesmo vale nas outras 8 tabelas: todas selecionam
   `archived_at as archivedAt` no `existing` do `update()` antes de `assertOrgAdminForUnarchive`.
   Nenhuma mudança de `select`; só prova nova (ver `docs/07-PROVA.md`).
2. **`BusinessWriteGuard` nos `PATCH :id` de companies/people/economic_groups/leads/tasks/
   activities?** Sim, nos 6 controllers, sem mudança — arquivo:linha em `docs/07-PROVA.md`.
3. **Listagem do agente/copiloto de IA sem filtro de arquivado?** Nenhuma encontrada — toda
   listagem em `agent-runtime.ts`/`copilot-scoped-tools.ts` já filtra `archived_at is null`
   (fixado em ondas anteriores desta unidade); todo `selectFrom` sem filtro é lookup intencional
   por `targetId`/FK, nunca listagem.
4. **Corrida entre arquivar empresa/pessoa e criar oportunidade/stakeholder concorrente.** Sem
   trava, as duas transações liam "nenhum impedimento" uma da outra antes do commit (MVCC) e as
   duas confirmavam — empresa arquivada com oportunidade aberta de novo. Conserto:
   `CompaniesService.update`/`PeopleService.update` passam a travar a linha (`.forUpdate()`) só
   quando `dto.archived !== undefined` (edição comum não paga o lock), e
   `OpportunitiesService.assertCompanyInOrg`/`StakeholdersService.confirm` travam a MESMA linha
   (empresa/pessoa) sempre, por serem os pontos reais de referência nova — as duas transações
   passam a serializar em vez de correr em paralelo. Provado com teste de corrida real
   (`Promise.allSettled`, 5 execuções seguidas, 5/5 verde), não só por leitura de código.
5. **400 em pt-BR ao criar referência nova a arquivado.** Faltava em 4 pontos:
   `OpportunitiesService.assertCompanyInOrg` (cobre `create()`, `update()` com `companyId` novo,
   e `LeadsService.convert()`, que delega em `create()` — nenhuma lógica duplicada),
   `PeopleService.linkCompany()` (recusa empresa OU pessoa arquivada) e
   `StakeholdersService.confirm()` (recusa pessoa arquivada). Os 4 agora recusam com
   `BadRequestException` em pt-BR, mesmo padrão de `assertNotArchived`
   (`permissions/archive.ts`).

Prova: `docs/07-PROVA.md`, testes de integração contra o Postgres de teste desta worktree.

### U-CRMB-04-RESSALVA-UPDATE (ressalva MÉDIA da re-revisão de segurança sobre `0e4491dd`, F3 sessão final, dono 09/11/2026)

Achado sobre o item 4 acima (corrida arquivar/criar-vincular): `OpportunitiesService.update()`
chamava `assertCompanyInOrg` sempre que `dto.companyId !== undefined`, mesmo quando o valor
era IGUAL ao `company_id` já gravado — editar QUALQUER campo (nome, próxima ação, valor) de
uma oportunidade cuja empresa foi arquivada DEPOIS da oportunidade existir dava 400, contra a
regra de D-ARQUIVAR ("registro antigo que já aponta não é reescrito/recusado por
arquivamento posterior, só referência NOVA a arquivado é"). Corrigido: só valida quando
`dto.companyId !== existing.companyId` (comparação contra o valor atual, lido junto com o
`existing` que o filtro de escopo já buscava — sem query extra). Teste: editar o nome de uma
oportunidade cuja empresa foi arquivada DEPOIS → 200; trocar para OUTRA empresa arquivada →
400 (ambos em `archive-d-arquivar-ressalvas.spec.ts`, suíte estendida, 7/7).

Corrigido também um comentário impreciso em `PeopleService.update()` que afirmava que o
mesmo `.forUpdate()` fechava a corrida com `PeopleService.linkCompany()` — falso:
`linkCompany()` valida via `assertNotArchived()`, um `SELECT` comum sem `FOR UPDATE`, e um
`SELECT` comum nunca espera o lock de outra transação (lê o último snapshot committed e
segue). O lock desta função só fecha a corrida com quem também trava a mesma linha antes de
escrever — hoje só `StakeholdersService.confirm()`. Com `linkCompany()` a corrida permanece
aberta; o comentário foi reescrito para descrever isso, não para fechar a corrida de verdade
(fora do escopo desta ressalva, que pediu só o comentário certo).

## QA E2E das demos (08/11/2026) — F3, trilha 2 — U-CRMB-16 completada — renderizador markdown restrito para resposta de IA + instrução de linguagem de usuário no prompt (CMCRM-038)

A resposta do modelo (briefing do Meu Dia, Análise de IA) chegava em markdown e saía como
texto puro — asteriscos de `**negrito**` visíveis na tela — e os prompts do catálogo não
proibiam o modelo de citar nome de ferramenta/campo interno (`get_lead`, `contactName`,
`daysSinceCreated`) no texto que o usuário final lê.

Dois consertos, cada um resolvendo a metade que o outro não cobre:

1. **`RestrictedMarkdown`** (novo, `apps/web/src/shared/RestrictedMarkdown.tsx`) — negrito,
   itálico, lista, parágrafo e quebra de linha, e nada além disso. Nunca passa por
   `dangerouslySetInnerHTML`: percorre o texto e monta `<strong>`/`<em>`/`<ul>`/`<li>`/`<p>`
   direto como elementos React, então HTML cru (`<script>`, `<img>`) e sintaxe de
   link/imagem do markdown não têm caminho de execução aqui — saem como texto literal, igual
   a qualquer outro caractere. Dois pontos de entrada: `RestrictedMarkdown` (bloco, usado em
   `ResultView` de `AiAnalysisPage.tsx`) e `RestrictedMarkdownInline` (sem parágrafo próprio,
   para encaixar dentro do `<li>` que `TodayPage.tsx` já desenha por linha de briefing).

2. **`USER_LANGUAGE_INSTRUCTION`** (novo, `infra/temporal/src/ai/agent-runtime.ts`) —
   concatenada do mesmo jeito que o `PROMPT_INJECTION_GUARDRAIL` existente, nos dois pontos
   reais de montagem do system prompt (`runAgentDryRun` e `runAgentToolLoop`): instrui os 9
   agentes do catálogo a nunca citar nome de ferramenta/coluna/campo interno no texto livre
   de resposta, sem tocar no formato de tool-call/`no_action`/terminal estruturado que o loop
   espera (decisão do agent-master para esta unidade: mudar o formato de saída quebraria o
   parser de todas as análises).

Prova: `RestrictedMarkdown.test.tsx` (6 testes — negrito/itálico, lista em `<li>`, parágrafos
separados por linha em branco, `<script>`/`<img>` saindo como texto literal, link/imagem em
sintaxe markdown sem virar `<a>`/`<img>`, e a variante inline sem criar bloco próprio) +
`tsc -b`/`tsc --noEmit` limpos em `apps/web` e `infra/temporal`.
## QA E2E das demos (08/11/2026) — F3, trilha 1a — U-CRMB-22 onda 1 — Campo personalizado por entidade: fundação de dados (CMCRM-050)

**D-CAMPOS-CRM, decisão do dono, 09/11/2026**: campo personalizado inclui importação CSV,
exportação e coluna em relatório — não ficam fora da v1, ao contrário do que o desenho desta
unidade (`/tmp/f3-cmcrm1a-a.txt`) havia recomendado deixar em aberto. Resolvido junto, pelo
dono/agent-master: lista de opções é seleção ÚNICA; campo personalizado NÃO vai para os
agentes de IA na v1; webhook de automação (onda 3) terá limite por organização. O
U-CRMB-22 inteiro (CMCRM-050) é entregue em 3 ondas + telas — esta é a onda 1.

Causa original (CMCRM-050): não existia modelo de campo personalizado nem motor de
automação configurável pelo cliente — só alçada de desconto e autonomia de IA eram
configuráveis em `AdminCommercialRulesPage.tsx`/`organizations.controller.ts`.

Modelo de dados escolhido: EAV tipado (`custom_field_definitions`/`custom_field_options`/
`custom_field_values`, migrations 0110-0112), não JSONB solto nem `ALTER TABLE` dinâmico —
RLS por `organization_id` precisa ser testável com `current_org_id()` igual ao resto do
produto (mesmo padrão de `0004_companies_people.ts:107-118`), e filtro/coluna de lista por
campo pede tipagem. `key` é o identificador estável (import/API), nunca o `label`. Soft
delete em definição e em opção — nunca `DELETE` físico — preserva o valor histórico já
gravado em `custom_field_values` (mesmo racional de `0105_opportunity_logical_delete.ts`).
Sem FK condicional de `entity_id` para `companies`/`people`/`leads`/`opportunities` (Postgres
não modela FK por `entity_type`) — a checagem de organização E de existência do registro
fica em `CustomFieldValuesService.assertEntityExists`, rodando DENTRO de `withTenant`/`trx`
(a própria RLS já escopa o `SELECT` por tenant, sem precisar de checagem de app separada —
diferente do caso de `companies.economic_group_id`, que bypassa RLS por ser checagem de FK
do dono da tabela).

Escopo desta onda (migrations 0110-0112, módulo `apps/api/src/modules/custom-fields/`):
`CustomFieldDefinitionsService`/`CustomFieldValuesService` (CRUD de definição com
`OrgAdminGuard`; valor por registro com `BusinessWriteGuard`, mesmo guard de escrita de
empresa/pessoa/lead/oportunidade); validação por `field_type` (`text`/`number`/`date`/
`boolean`/`select`), campo obrigatório, soft delete preservando valor; import CSV de
Empresas (`CompaniesService.importCsv`) passa a aceitar coluna `custom:<key>` no cabeçalho —
erro de tipo numa célula NUNCA descarta a empresa (vira `customFieldWarnings`, metadado
opcional), diferente de CNPJ inválido/duplicado (chave de negócio, continua descartando a
linha); `custom_field_definitions`/`custom_field_options`/`custom_field_values` entraram em
`EXPORTED_TABLES` (`tenant-export.ts`) e em `TABLE_ORDER` (`import-tenant-export.ts`), na
posição final, em sincronia.

Ficou fora desta onda, por decisão explícita do agent-master (09/11/2026): filtro de lista
por campo personalizado na API das 4 entidades — exigiria editar
`companies/people/leads/opportunities.service.ts` (um escritor por arquivo nesta fase
pertence a outra sessão/onda); campo personalizado como coluna/dimensão de relatório
(`report-metrics.ts`); exposição para agente de IA; motor de automação (onda 2); telas
(depois do merge desta onda). Ver `08-PENDENCIAS.md`.

Prova: `apps/api/test/integration/custom-fields.spec.ts` (RLS cross-tenant em definição e
valor, tipo errado rejeitado com 400, obrigatório ausente rejeitado com 400, soft delete de
opção e de definição preservando valor histórico, import CSV gravando valor no mesmo `trx`
do insert) — 6/6, contra Postgres de teste real (`cmcrm-test-postgres-t1a`, porta 5549, RLS
forçada, role `cmcrm_app`, nunca `cmcrm_migrator`). `apps/api/test/integration/
tenant-export-completeness.spec.ts` (guarda de sincronia `EXPORTED_TABLES`) — 3/3.
`tsc --noEmit` de `packages/db` e de `apps/api` limpos. Migration aplicada e revertível no
Postgres de teste desta worktree; NÃO aplicada no Postgres de dev (fora do mandato desta
unidade).

## QA E2E das demos (08/11/2026) — F3, trilha 1a — U-CRMB-22 onda 2 — Motor de automação: condição, enfileirar, sweep, ações internas (CMCRM-050)

**D-AUTOMACOES, decisão do dono, 09/11/2026**: gatilhos registro criado / mudança de etapa /
mudança de campo; condição sobre campo nativo ou `custom:<field_definition_id>`; ações criar
tarefa, notificar, preencher campo, enviar e-mail e chamar webhook — as duas últimas são a
onda 3, não implementadas aqui. Onda 2 de 3 do U-CRMB-22 (ver onda 1 acima).

Modelo escolhido: outbox clássico (`automation_rules` dono da configuração, `automation_runs`
dono da execução, migrations 0113-0114) — o gancho de disparo (onda 3, nas 4 entidades) só
grava um run 'pendente' NA MESMA transação do evento que o causou (`enqueueAutomationRuns`,
`automation-enqueue.ts`, exportado como função solta, testada isolada); quem de fato EXECUTA
a ação é um sweep do Temporal (`infra/temporal/src/automations/sweep.ts`,
`runAutomationSweepActivity`, alvo de `automationSweepWorkflow` com Schedule próprio,
`ensure-automation-sweep-schedule.ts`, mesmo desenho de `slaSweepWorkflow`). Dois processos
separados (`apps/api` com NestJS DI, `infra/temporal` sem DI) nunca compartilham lógica de
escrita — `infra/temporal/src/automations/actions.ts` grava `tasks`/`notifications`/
`custom_field_values` direto via Kysely, mesmo padrão já estabelecido por `notifyUser`/
`runSlaSweep` (`activities.ts`), nunca chamando `TasksService`/`NotificationsService`/
`CustomFieldValuesService`.

Idempotência tem DOIS mecanismos, para dois problemas diferentes: (1) `enqueueAutomationRuns`
chamado 2x para o MESMO disparo — `automation_runs.idempotency_key` é UNIQUE
(`${ruleId}:${entityType}:${entityId}:${triggerType}:${triggerField}:${dedupeToken}`,
`dedupeToken` é responsabilidade de quem chama), `INSERT ... ON CONFLICT DO NOTHING` torna a
segunda chamada um no-op; (2) a ACTIVITY inteira reexecutada (ex. retry do worker do Temporal)
sobre um run que JÁ foi concluído — aqui não é idempotência por chave, é atomicidade de
transação: `sweep.ts` trava o run com `SELECT ... FOR UPDATE` e reconfere `status = 'pendente'`
DENTRO da trx; ação (`dispatchAction`) e `status = 'concluido'` commitam JUNTOS, então uma
falha no meio desfaz a ação também (nunca fica pela metade) e um run já 'concluido' nunca
volta a ser selecionado pela query de pendentes — é essa atomicidade, não um guard extra, que
garante "criar tarefa cria UMA tarefa mesmo reexecutada".

Validação nunca confia no texto que o admin digitou: `AutomationRulesService` (CRUD só
`OrgAdminGuard`) resolve `custom:<id>` da condição e `fieldDefinitionId` da ação
`preencher_campo` contra `custom_field_definitions` REAIS da organização/entidade antes de
salvar a regra — o `actionPayload` gravado já sai coagido pelo `field_type` real (mesma
disciplina de `CustomFieldValuesService.coerceValue`, onda 1, duplicada de propósito porque o
executor do Temporal não tem DI para reabrir essa decisão). `trigger_type = 'mudanca_etapa'`
só é aceito para `entity_type = 'opportunity'` (única das 4 entidades com `stage_id`/pipeline,
migration 0005) — checado em código, não em `CHECK` de banco (cruzaria duas colunas de lista
fechada cada).

`action_type` no banco (migration 0113) só aceita os 3 valores desta onda
(`criar_tarefa`/`notificar`/`preencher_campo`) — `CHECK` fechado de propósito, mesmo padrão
incremental de `0103_opportunity_origin_closed_list.ts`: a onda 3 abre a lista numa migration
própria, nunca a aplicação confiando sozinha num valor que o banco ainda rejeitaria. `origin:
'automacao'` é um novo valor de `TASK_ORIGINS` (`create-task.dto.ts`), mesmo padrão de
`'sistema'` para `runSlaSweep`.

**D-CAMPOS-CRM** (coluna/dimensão de relatório, mesma decisão do dono referenciada na onda 1):
`report-metrics.ts` ganhou SÓ o tipo/validador de `custom:<field_definition_id>`
(`isValidCustomFieldDimensionId`, `parseCustomFieldReportDimensionId`) — aditivo, sem tocar
`ReportDimension`/`METRIC_COMPAT` existentes. Quem de fato AGRUPA por dimensão
(`AnalyticsService`/`report-definitions.service.ts`) tem outro dono e não foi tocado por este
contrato (o "um escritor por arquivo" desta fase restringe esta sessão a `report-metrics.ts`);
fica como groundwork para a sessão que vier a ligar a agregação, não uma lacuna desta unidade.

Achado novo, resolvido nesta unidade por decisão do agent-master (09/11/2026): `EXPECTED_
MIGRATIONS = 99` em `migrate-lifecycle.spec.ts` (registrado como pendência na onda 1, ver
`08-PENDENCIAS.md`) virou contagem DINÂMICA dos arquivos de `packages/db/migrations/`, mesma
lógica de `tenant-export-completeness.spec.ts` (consulta o estado real em vez de uma segunda
lista à mão) — as 3 sessões da F3 podem acrescentar migration sem quebrar este teste.

Achado novo, investigado e NÃO reproduzido: a onda 1 suspeitou que `organizations-
bootstrap.spec.ts` ("no result") e o loop de `down()` de `migrate-lifecycle.spec.ts` tinham a
mesma causa (o `EXPECTED_MIGRATIONS` desatualizado). Medido contra o master `7509ee1` limpo
(`pnpm exec vitest run` só destes 2 arquivos, depois junto com todo `test/integration/`):
`organizations-bootstrap.spec.ts` passa 4/4 nos dois casos — não reproduziu. Hipótese mais
provável agora: o "no result" só aparece ao rodar a suíte `apps/api` COMPLETA (`test/
migrations/` + `test/integration/` juntos, proibido nesta unidade pela regra "teste só o que
corrigiu") — se o loop de `down()` de `migrate-lifecycle.spec.ts` se comportava mal pelo
`EXPECTED_MIGRATIONS` cravado, pode ter deixado `cmcrm_test` ou variável de ambiente
compartilhada (`APP_DATABASE_URL`/`BOOTSTRAP_DATABASE_URL`, que `organizations-bootstrap.spec.
ts` muta em `process.env` durante o próprio `beforeAll`/`afterAll`) num estado que só se
manifesta quando os dois arquivos rodam no mesmo processo. A contagem dinâmica desta unidade
deve resolver isso como efeito colateral — fica para a F4 (que roda a suíte completa)
confirmar; não reexecutei a suíte completa para não violar a regra do contrato.

`health-readiness.spec.ts` (200 esperado, 503 recebido) REPRODUZIU no master `7509ee1` limpo —
não é regressão de nenhuma fase anterior, é ambiente: `HealthReadinessService` lê
`TEMPORAL_ADDRESS` (default `127.0.0.1:7233`), o `.env.test` não define a chave, e o Temporal
real deste host de dev escuta em `127.0.0.1:7333` (`apps/api/.env`, fora do carregamento de
teste). Corrigido o TESTE (não o produto, conforme a instrução do agent-master): sonda o
mesmo endereço configurado antes de declarar o teste e usa `it.skipIf` com motivo escrito —
hardcodar a porta de dev no `.env.test` só moveria a falha para o CI (que não tem Temporal
algum), mentindo "ambiente" em vez do motivo real.

Prova: `apps/api/test/integration/automations.spec.ts` (RLS cross-tenant de regra, condição
falsa não enfileira run da própria regra, mesmo disparo 2x enfileira só 1 run) — 3/3.
`infra/temporal/test/automation-sweep.spec.ts` (sweep processa run pendente e cria a tarefa;
reexecutar o sweep sobre o mesmo run já 'concluido' NÃO duplica a tarefa) — 2/2, contra
Postgres de teste real desta worktree (porta 5549), role `cmcrm_app` para o sweep e para
`AutomationRulesService`, `cmcrm_migrator` só para fixture/asserção (RLS forçada não dá
permissão de `INSERT` em `organizations` para `cmcrm_app`). `apps/api/test/integration/
report-metrics-custom-dimension.spec.ts` (aceita id da própria organização, recusa id de
outra) — 3/3. `apps/api/test/migrations/migrate-lifecycle.spec.ts` (`up()`/`down()` reais das
105 migrations, incluindo 0113/0114) — 2/2. `tsc --noEmit` de `packages/db`, `apps/api` e
`infra/temporal` limpos. Migrations 0113/0114 aplicadas e revertíveis no Postgres de teste
desta worktree; NÃO aplicadas no Postgres de dev (fora do mandato desta unidade).


## QA E2E das demos (08/11/2026) — F3, trilha 1a — U-CRMB-22 onda 3 — Ações externas (e-mail/webhook) e telas de admin (CMCRM-050)

**D-AUTOMACOES, decisão do dono, 09/11/2026**: onda 3 de 3 do U-CRMB-22. (1) ação
`enviar_email` — "reusando `CommunicationsService.sendMessage` (já respeita o host-guard da
caixa configurada)"; (2) ação `chamar_webhook` — cliente novo, `resolvePublicHost` e conexão
no IP resolvido, redirect manual, timeout/tentativas limitadas, corpo assinado HMAC-SHA256 com
segredo cifrado (`encryptSecret`/`decryptSecret`, nunca devolvido pela API), limite de
execuções por organização por minuto; (3) telas de admin de campo personalizado e de regra de
automação, com histórico de execução/erro, mesmas guardas de `org_admin` da API.

**"Reusando `CommunicationsService.sendMessage`" não significa chamar essa classe NestJS de
dentro do Temporal** — o executor do Temporal (`infra/temporal`) é processo separado sem DI,
mesma restrição arquitetural já fechada nas ondas 1/2 para `TasksService`/
`NotificationsService`/`CustomFieldValuesService`. A leitura correta, confirmada pelo
precedente já existente no próprio código (`infra/temporal/src/integrations/digest-email.ts`,
`sendDigestEmail`, cuja docstring diz literalmente "Duplicado deliberadamente do ramo de envio
SMTP de `communications.service.ts#sendMessage`... dois processos independentemente
deployáveis, sem pacote de workspace compartilhado para lógica de negócio"): `executeEnviarEmail`
(`infra/temporal/src/automations/actions.ts`) duplica O MESMO ramo de envio (resolve o host
com `resolvePublicHost`, decifra a senha com `decryptSecret`, `nodemailer.createTransport`) —
é "reuso do desenho que já respeita o host-guard", não reuso de código em processo. Usa a
conexão SMTP COMPARTILHADA da organização (`integration_custom_email_connections`, `user_id is
null`) — a automação não age em nome de um usuário específico, não existe "conexão pessoal"
possível para ela. É notificação de sistema, não uma resposta dentro de uma thread de
`communications` — nunca grava `communication_messages`, mesmo raciocínio do digest.

`chamar_webhook` (`infra/temporal/src/automations/webhook-client.ts`, novo): `sendWebhook` é o
único caminho exposto à produção — resolve o host (`resolvePublicHost`, bloqueia loopback/
RFC1918/CGNAT/link-local, inclusive o endereço de metadata de nuvem 169.254.169.254) e só
então conecta NO IP JÁ RESOLVIDO (nunca no hostname de novo — a mesma janela de DNS rebinding
que o host-guard existe para evitar). Usa `http.request`/`https.request` direto (nunca
`fetch`): por padrão eles NÃO seguem redirect, então um `3xx` vindo do destino é devolvido como
resposta FINAL, nunca uma segunda requisição contra `Location` — é essa ausência de código de
redirect, não um guard extra, que garante "redirect nunca seguido". Corpo assinado HMAC-SHA256
(header `X-Cmcrm-Signature: sha256=<hex>`, convenção própria — sem especificação de terceiro a
seguir, mesma nota já registrada para `verify-readai-signature.ts`). Timeout de 5s e até 3
tentativas, mas SÓ em falha de rede/timeout — uma resposta HTTP (mesmo 4xx/5xx) nunca é
retentada, é reportada como falha do destino. `sendToResolvedIp` (mecânica de conexão/
assinatura, sem `resolvePublicHost`) é exportado separado de `sendWebhook` só para
`webhook-client.spec.ts` poder provar "redirect nunca seguido"/"assinatura confere" contra um
servidor de teste real em loopback, sem precisar reabrir o host-guard — produção nunca chama
`sendToResolvedIp` sem passar primeiro por `sendWebhook`/`resolvePublicHost`.

Segredo do webhook: `AutomationRulesService.validateAndNormalizeActionPayload` (apps/api, tem
DI) cifra `actionPayload.secret` com `encryptSecret` ao criar/editar a regra — grava só
`secretEncrypted`, nunca o texto claro. `toDto` (list/findById/update) SEMPRE remove
`secretEncrypted` do retorno e substitui por `secretConfigured: boolean` — "a tela mostra
'definido'" (D-AUTOMACOES). Update que não manda `secret` mantém o `secretEncrypted` já
gravado (merge com o payload atual, passado como `existingActionPayload`) — sem isso, editar
só a URL apagaria a assinatura configurada. Criar uma regra `chamar_webhook` sem secret nenhum
(nem no payload, nem já gravado) é 400 — o segredo é OBRIGATÓRIO, a decisão do dono não previu
webhook sem assinatura.

Limite de `chamar_webhook` por organização por minuto (decisão do agent-master pela
recomendação deste desenho): **30/minuto**, contado contra o ledger real
(`automation_runs` join `automation_rules` por `action_type = 'chamar_webhook'`,
`created_at` nos últimos 60s) dentro da MESMA trx tenant-scoped do sweep — nunca em memória
(`RateLimitBucketStore`, usado em outros guards da API, é por processo; o sweep do Temporal
pode rodar em mais de uma réplica, e um contador em memória dividiria o teto silenciosamente
entre elas, mesma ressalva já documentada naquele arquivo). Estourar o teto lança DENTRO do
`dispatchAction` do sweep, ANTES de qualquer chamada de rede — cai no mesmo caminho 'falhou'
que qualquer outra falha de ação, sem precisar de um terceiro status novo.

`action_type` no banco (migration 0113, onda 2) só aceitava os 3 valores internos — migration
nova (0115) ALTERA o `check` para incluir `enviar_email`/`chamar_webhook`, exatamente como a
migration 0113 já previa ("entram por outra migration que ALTERA este check").

**Telas de admin** (`apps/web`): `AdminCustomFieldsPage` (`/app/admin/custom-fields`) —
cadastro de campo personalizado (entidade, chave, tipo, obrigatório, opções para `select`,
onde aparece: formulário/detalhe/lista/filtro); `AdminAutomationsPage`
(`/app/admin/automations`) — cadastro de regra (entidade, gatilho, condição como JSON livre,
ação com formulário próprio por `actionType`, inclusive segredo do webhook nunca pré-
preenchido) e diálogo de histórico de execução/erro por regra
(`GET /automation-rules/:id/runs`, endpoint novo desta onda). Ambas entram no grupo "Comercial
e Cadastros" do menu lateral (`AdminLayout.tsx`, mais 2 `AdminSection`/`AdminGroupPage`), e 2
rotas novas em `routes/app/admin/index.tsx`/`router.ts`. Guarda de UI é só cosmética
(`disabled`/`title` quando `user.role !== "org_admin"`) — a guarda real é `OrgAdminGuard` no
backend, que já existia. Lista/formulário usam `useAsyncData` (hook já existente da casa, doc
18 §2 item 3) para o reset de `loading` ao trocar o filtro de entidade acontecer DURANTE o
render, nunca síncrono dentro de um efeito (`react-hooks/set-state-in-effect`).

### U-CRMB-22-VISIBILIDADE (achado da revisão de segurança sobre `ebb86fa1`, onda 1)

Medição pedida: empresa/pessoa têm recorte de visibilidade por dono/equipe? **Não** —
`CompaniesService.findById`/`PeopleService.findById` não recebem `viewerEmail`, RLS de tenant
é o único filtro (`apps/api/src/modules/companies/companies.service.ts:481`,
`apps/api/src/modules/people/people.service.ts:268`). Lead/oportunidade **têm** — perfil
`gestor-comercial` só vê a equipe que gerencia (`teams.manager_user_id`), perfil `pre-vendas`
só o que é seu (dono ou pré-vendas atribuído na oportunidade) —
`OpportunitiesService.resolveScopeCondition`/`LeadsService.resolveScopeCondition`, mesmo
padrão já medido para a busca global em `search-scope.spec.ts` (doc 14 Fase 7).

`CustomFieldValuesService.listForEntity`/`setValue` (onda 1) só confirmavam "o registro existe
NESTA organização" (`assertEntityExists`, RLS) — para `opportunity`/`lead`, isso deixava um
`pre-vendas` ler/gravar o campo personalizado de um registro de OUTRO dono, mesmo a
oportunidade/lead em si já sendo invisível (404 por escopo) em `GET /opportunities/:id`/
`GET /leads/:id`. Corrigido por REUSO, não duplicação: `CustomFieldValuesService` passou a
receber `OpportunitiesService`/`LeadsService` via DI (`custom-fields.module.ts` importa
`OpportunitiesModule`/`LeadsModule` — sem ciclo: nenhum dos dois, nem via `PresalesModule`/
`ValueTrailModule`, importa `CustomFieldsModule`/`CompaniesModule`/`AutomationsModule`, os 2
únicos importadores hoje) e chama `findById` de cada um ANTES de ler/gravar o valor — o mesmo
404 por escopo que `GET /opportunities/:id` já devolvia agora cobre também
`GET /custom-field-values/opportunity/:id` e o `PUT` do valor. `company`/`person` continuam
sem recorte (nada a reusar — não é lacuna desta correção, é o estado real medido). Controller
ganhou `@ViewerEmail()` nos dois métodos para o serviço saber QUEM está perguntando.

Prova: `custom-field-values-visibility.spec.ts` (novo) — `pre-vendas` recebe `NotFoundException`
ao listar/gravar campo personalizado de oportunidade de OUTRO dono, lê/grava a PRÓPRIA sem
problema, `org_admin` vê as duas. `custom-fields.spec.ts` (onda 1, ajustado para a nova
assinatura com `viewerEmail`) continua 6/6 — a visibilidade não quebrou o caminho de `company`.

Prova (onda 3): `automations.spec.ts` (9/9, inclui as 6 novas: segredo nunca em `create`/
`findById`/`list`, secret ausente é 400, url sem http/https é 400, update sem `secret` mantém
`secretConfigured`, criar sem secret nenhum é 400, `enviar_email` payload incompleto é 400).
`webhook-client.spec.ts` (novo, 3/3): host interno/localhost/metadata recusado antes de
qualquer conexão; redirect 3xx devolvido como resposta final, servidor de teste recebe
EXATAMENTE 1 requisição; corpo chega assinado HMAC-SHA256 e o servidor confere (e a assinatura
com segredo errado não bate). `automation-sweep.spec.ts` (5/5, 3 novas): teto de 30
chamadas/minuto estourado → run `falhou` com erro contendo "limite", SEM chegar a chamar rede;
`enviar_email` sem conexão configurada → `falhou` com motivo claro; `enviar_email` com
`smtp_host` interno/loopback → `falhou` pelo host-guard. `migrate-lifecycle.spec.ts` (`up()`/
`down()` reais das 106 migrations, incluindo 0115) — 2/2. `tsc --noEmit` de `packages/db`,
`apps/api`, `infra/temporal` e `apps/web` limpos; `eslint` das telas/API client novas sem erro
(2 avisos `sonarjs/no-nested-conditional` tolerados, mesmo padrão já presente em
`AdminLayout.tsx`). Migration 0115 aplicada e revertível no Postgres de TESTE desta worktree;
NÃO aplicada no Postgres de dev (fora do mandato desta sessão).

### U-CRMB-22-RESSALVAS-MOTOR (ressalvas da revisão de segurança sobre `96739238`, onda 2, dono 09/11/2026)

Três ressalvas, nenhuma delas correção de defeito ativo em produção — a onda 2 ainda não tem
gancho real nas 4 entidades (ver `08-PENDENCIAS.md`), então o risco era de o conserto FICAR
para quando o gancho entrar, não um bug já explorável.

**(a) Bloqueio de laço.** `enqueueAutomationRuns` (`automation-enqueue.ts`) ganhou o parâmetro
`origin?: 'usuario' | 'automacao'` — quando `triggerType = 'mudanca_campo'` e
`origin = 'automacao'`, a função devolve `{ evaluated: 0, enqueued: 0 }` sem nem consultar
`automation_rules`. Decisão de desenho: bloqueio por ORIGEM do disparo (não contador de
profundidade) — mais simples, determinístico, e mata a cadeia automação → automação no
primeiro salto. Quando o gancho real entrar (onda seguinte), ele precisa passar
`origin: 'automacao'` sempre que o disparo nascer de `executePreencherCampo`; nenhuma outra
mudança é necessária nesta função. Prova: novo teste em `automations.spec.ts` ("bloqueio de
laco") — regra `mudanca_campo`/`trigger_field: 'sector'`, 1º `enqueue` (origin omitido) cria
1 run, 2º `enqueue` (mesmo campo, `origin: 'automacao'`, `dedupeToken` DIFERENTE do 1º para
isolar o bloqueio da idempotência) mantém em 1 run.

**(b) Dimensão `custom:<id>` em relatório.** Medido, não corrigido: `isValidCustomFieldDimensionId`
(`report-metrics.ts`) nunca foi importado por `report-definitions.service.ts` nem por
`CreateReportDefinitionDto` (único DTO do módulo — `create`/`preview`, sem endpoint de
update). O `dimension` do DTO usa `@IsIn(DIMENSIONS)`, a lista fechada de dimensões nativas;
qualquer `custom:<uuid>` (de qualquer organização) é rejeitado na borda HTTP antes de chegar
ao serviço, então não há interpolação em SQL possível por este caminho hoje. Decisão: deixar
o caminho FECHADO como está (segunda alternativa da ressalva) — ligar
`isValidCustomFieldDimensionId` ao `AnalyticsService` é trabalho de agregação real (outro
dono, fora deste contrato), não um conserto de segurança pontual. Prova:
`report-definition-dimension.spec.ts` (novo) — `dimension: 'custom:<uuid>'` sempre reprovado
pelo DTO, dimensões nativas aceitas.

**(c) `TASK_ORIGINS` por HTTP.** `CreateTaskDto.origin` usava `@IsIn(TASK_ORIGINS)` — a lista
INTEIRA, incluindo `'automacao'` (só `executeCriarTarefa`, `infra/temporal/src/automations/
actions.ts`, deveria gravar) e `'sistema'` (só `runSlaSweep` deveria gravar). Qualquer usuário
autenticado conseguia criar uma tarefa com `origin: 'automacao'` por HTTP e forjar a origem de
auditoria. Corrigido: `HTTP_TASK_ORIGINS` (subconjunto de `TASK_ORIGINS` sem `'automacao'`) é
o que o DTO usa agora; `TASK_ORIGINS` continua a lista completa para quem grava direto no
banco. `'sistema'` continua aceito pelo DTO — mesmo buraco, mas NÃO estava no pedido desta
ressalva; registrado como ACHADO NOVO em `08-PENDENCIAS.md`, não corrigido aqui. Prova:
`tasks-origin.spec.ts` (novo) — `origin: 'automacao'` reprovado, `'manual'/'ia'/'reuniao'/
'sistema'` aceitos, omitido continua opcional.

Prova de typecheck: `tsc --noEmit` de `apps/api` limpo após as 3 correções.

### U-CRMB-22-RESSALVAS-WEBHOOK (ressalvas da revisão de segurança sobre `be353a9f`, onda 3, dono 09/11/2026)

Quatro ressalvas sobre o teto de execução das 2 ações EXTERNAS (`chamar_webhook`/
`enviar_email`) e sobre o host-guard de SSRF já existente.

**(a) Contagem por execução efetiva.** `countRecentWebhookRuns` (renomeada
`countRecentExecutedActionRuns`, `sweep.ts`) contava por `ar.created_at` — o instante do
ENFILEIRAMENTO, não de quando o run de fato tentou se comunicar com o destino. Uma condição
que bate toda hora podia enfileirar 40 runs no mesmo segundo sem nenhum deles ter tentado a
rede ainda, e o teto disparava sobre enfileiramento. Corrigido: conta por `ar.started_at`
dentro da janela de 60s — `started_at` só é gravado quando o sweep de fato tira o run de
'pendente' para processar, então é o proxy real de tráfego de saída.

**(b) Adiado, não falho.** Antes, `chamar_webhook` acima do teto lançava DENTRO da trx do
sweep e caía no mesmo `catch` de qualquer erro real — `status = 'falhou'`, `attempts + 1`,
nunca mais reprocessado (sem retry automático de `'falhou'`). Corrigido: a checagem de teto
agora roda ANTES de marcar `status = 'executando'`/gravar `started_at` — se estourado, o run
PERMANECE `'pendente'` (nunca sai de lá), só ganha a nova coluna `defer_reason` (migration
0116, arquivo novo, testada e revertível só no Postgres de TESTE desta worktree — NÃO
aplicada no dev) com o motivo, e é reconsiderado automaticamente no PRÓXIMO ciclo do sweep
(mesma consulta `where status = 'pendente'`). `AutomationSweepResult` ganhou o contador
`deferred`, separado de `failed`.

**(c) Mesmo teto para `enviar_email`.** O teto (renomeado `ACTION_RUNS_PER_ORG_PER_MINUTE`,
mesmo valor 30) agora cobre `enviar_email` igual a `chamar_webhook` — contado SEPARADAMENTE
por `action_type` (uma regra de e-mail mal configurada não rouba cota de uma regra de webhook
da mesma organização). `automations.constants.ts` (apps/api, cópia de documentação não
importada por código — `WEBHOOK_RUNS_PER_ORG_PER_MINUTE`) atualizada para o mesmo nome e
raciocínio, por consistência.

**(d) Casos IPv6/`0.0.0.0`/metadata do host-guard.** Medido, não corrigido — já estava
correto: `host-guard.spec.ts` (`packages/integrations-security`) já tinha os 4 casos da
ressalva (`::ffff:127.0.0.1`, `fd00::1` para `fc00::/7`, `fe80::1` para `fe80::/10`,
`0.0.0.0`, `169.254.169.254`), todos rejeitando com `UnsafeHostError`. 17/17 testes passando,
nenhum caso passou indevidamente — nenhum caso novo precisou ser acrescentado.

Prova: `automation-sweep.spec.ts` (6/6, 2 reescritas) — teto de `chamar_webhook` estourado:
run fica `'pendente'`, `started_at` nulo, `error` nulo, `defer_reason` com "limite",
`result.failed === 0`; MESMO teste para `enviar_email` isoladamente (teto por `action_type`
separado); os 2 testes de `enviar_email` já existentes (sem conexão / host interno) continuam
`'falhou'` (erro real, não tráfego). `host-guard.spec.ts` (17/17, sem alteração). `tsc
--noEmit` de `packages/db`, `infra/temporal` e `apps/api` limpos (precisou `pnpm run build`
de `packages/db` para `infra/temporal`/`apps/api` verem a coluna nova via `dist/`, mesmo
padrão de processo separado já documentado).

## QA E2E das demos (08/11/2026) — F3, trilha 1a (sessão final) — U-CRMB-22 onda 4 — Ganchos reais, filtro de lista e telas de criar/detalhe nas 4 entidades (CMCRM-050)

**Contexto**: ondas 1-3 (acima) entregaram a fundação de dados, o motor de automação
isolado e as telas de administração — faltava, por decisão explícita do agent-master
(09/11/2026, "um escritor por arquivo", ver a pendência registrada em `08-PENDENCIAS.md`),
religar isso nas 4 entidades (`companies`/`people`/`leads`/`opportunities`) depois do merge
das 3 trilhas da F3 na branch de integração `qa-f3-cmcrm-final`. Esta é essa onda.

**(1) GANCHOS reais.** `create()` das 4 entidades grava os valores de campo personalizado
(`setManyCustomFieldsOnCreate`, novo) e dispara `registro_criado` — AMBOS dentro da MESMA
transação do insert, nunca depois. `update()` das 4 entidades compara campos nativos antes/
depois (`diffNativeFields`) e dispara `mudanca_campo` só para o que de fato mudou (nunca por
campo só reenviado com o mesmo valor). `OpportunitiesService.moveStage()` dispara
`mudanca_etapa` (único trigger exclusivo de `opportunity`, `isStageTriggerAllowed`).
`CustomFieldValuesService.setValue()` (o único ponto de escrita de `custom_field_values` —
disciplina já valia desde a onda 1) dispara `mudanca_campo` com `triggerField =
'custom:<id>'`, tanto ao gravar quanto ao LIMPAR (`value: null`) um campo.

**Decisão de arquitetura — por que `setManyCustomFieldsOnCreate` é FUNÇÃO solta, não método
de `CustomFieldValuesService`**: `CustomFieldValuesService` já depende de
`OpportunitiesService`/`LeadsService` desde a onda 1 (`assertVisibleToViewer`, reusa o
`findById` escopado delas). Se o gancho de `OpportunitiesService.create()`/
`LeadsService.create()` chamasse de volta `CustomFieldValuesService` (para validar campo
obrigatório), seria dependência circular de verdade — não só de arquivo, de CLASSE (NestJS
DI não resolve, e os testes que instanciam direto com `new` quebrariam de um jeito difícil de
diagnosticar). A lógica de validar/coagir/gravar por `fieldDefinitionId` foi extraída para
`apps/api/src/modules/custom-fields/custom-field-write.ts` — módulo SEM import de nenhuma das
4 entidades, só de `custom-fields.constants.ts`. `CompaniesService`/`PeopleService` (sem o
problema de ciclo) e `LeadsService`/`OpportunitiesService` (com o problema) importam a MESMA
função direto, sem diferença de comportamento entre as 4. `CustomFieldValuesService.setValue`
continua com as próprias `coerceValue`/`upsertValue`/`loadDefinitions` privadas (agora THIN
WRAPPERS delegando para as mesmas funções de `custom-field-write.ts`, para não duplicar a
lógica de coerção em dois lugares) — só `setManyOnCreate` (método que esta onda tinha
começado a escrever na classe) foi removido de lá, por nascer redundante com a função solta.

**"Registro arquivado não dispara regra" (D-AUTOMACOES)**: `isEntityArchivedForAutomation`
(`automation-snapshot.ts`, novo) — `company`/`person`/`lead` têm `archived_at` (migration
0115, onda 3); `opportunity` NÃO está em `ArchivableTable` (`permissions/archive.ts`) porque
o lifecycle dela é outro (`status`/`deleted_at`, migration 0105) — "arquivada" para ela, no
sentido que importa para automação (registro morto, não dispara mais nada), é `deleted_at IS
NOT NULL`. Checado DEPOIS da escrita (dentro da mesma trx), nunca antes — o próprio `update()`
pode ser quem arquiva na mesma chamada, e nesse caso os outros campos editados junto também
não disparam.

**Convenção de `snapshot`** (`buildAutomationSnapshot`, novo): campos nativos usam a chave
IGUAL ao nome da coluna (`sector`, não `sector` camelCase diferente — convenção herdada dos
testes isolados da onda 2, `automations.spec.ts`), campos personalizados ativos entram sob
`custom:<field_definition_id>` (mesma convenção de `automation-condition.ts`/
`report-metrics.ts`). Valor de `select` no snapshot é o ID da opção, nunca o label — a
condição da regra guarda IDs validados contra a organização ao salvar
(`collectCustomFieldConditionIds`), nunca compara contra texto livre.

**`dedupeToken`**: para `registro_criado`, o próprio id da entidade (um `create()` só
acontece uma vez por linha — suficiente). Para `mudanca_campo`/`mudanca_etapa`, `<id>:<campo>:
<timestamp ISO>` — único por disparo, não pensado para sobreviver a RETRY da mesma chamada
HTTP (fora do escopo testado desta onda, que cobre só o `registro_criado`, replicando a prova
de idempotência já existente em `automations.spec.ts`).

**(2) FILTRO DE LISTA por campo personalizado**, parametrizado, nas 4 entidades
(`?customFieldId=&customFieldValue=`, os dois sempre juntos — um sem o outro é 400 em
pt-BR). `resolveCustomFieldListFilterIds` (`custom-field-filter.ts`, novo) valida o
`customFieldId` contra `custom_field_definitions` desta organização E desta `entityType`
(RLS de `trx` já restringe por tenant; o filtro extra de `entityType` recusa um id válido na
organização mas de OUTRA entidade) — 400, nunca lista vazia silenciosa, para um id de outra
organização (RLS já impede o SELECT de achar a linha) ou de outra entidade. Devolve os
`entity_id` que casam; o `list()` de cada entidade aplica `.where(coluna_id, "in", ids)` ou
`.where(sql\`false\`)` quando a lista vem vazia — nunca `IN ()`, sintaxe inválida no Postgres.

**(3) TELAS — criar/detalhe nas 4 entidades.** `CustomFieldsSection.tsx` (novo,
`apps/web/src/shared/`) — mesmo raciocínio de `shared/CnpjEnrichmentField.tsx`: lógica própria
não trivial (buscar definição, renderizar por `fieldType`, validar obrigatório) nasce
COMPARTILHADA entre as 4 entidades, nunca duplicada 4 vezes como os `Field`/`Input`
puramente visuais de cada dialog (esses continuam locais a cada arquivo, convenção já
documentada no próprio código de `CreateCompanyDialog.tsx`). `CustomFieldsCreateFields`
(controlado — o dialog é quem monta `dto.customFields`, o backend valida obrigatório
ATOMICAMENTE na mesma transação do insert) entrou nos 4 `Create*Dialog.tsx`.
`CustomFieldsDetailSection` (auto-contido — busca os valores, grava campo a campo via `PUT
/custom-field-values/:entityType/:entityId/:fieldDefinitionId` ao mudar, sem botão "Salvar"
próprio) entrou nas 4 páginas de detalhe. Cliente HTTP novo:
`apps/web/src/api/custom-field-values.ts` (as duas rotas da onda 1 não tinham cliente ainda).

**Pendente, explicitamente NÃO fechado nesta onda** (ver `08-PENDENCIAS.md`, entrada
atualizada): coluna/filtro de campo personalizado nas TABELAS de lista (`show_in_list`/
`show_in_filter` — hoje só controlam o que a tela de admin GRAVA na definição; a UI de lista
em si, "coluna na tabela" + "controle de filtro visível", não foi construída; o FILTRO NA API
que a sustentaria já existe e está testado) e a agregação real da dimensão `custom:<field_id>`
em relatório (`AnalyticsService`/`report-definitions.service.ts`, outro dono, mesma pendência
já registrada nas ondas anteriores).

**Prova**: `apps/api/test/integration/custom-fields-automations-hooks.spec.ts` (novo, 5/5) —
criar empresa com regra `registro_criado → criar_tarefa` enfileira exatamente 1
`automation_runs` (reenfileirar o mesmo `dedupeToken` não duplica, `ON CONFLICT DO NOTHING`);
mover etapa dispara `mudanca_etapa`; campo obrigatório ausente no create é 400 em pt-BR
(caminho feliz testado também); filtro de lista devolve só o registro certo e recusa
definição de outra organização; registro arquivado não dispara `mudanca_campo`. Regressão:
196 testes pré-existentes de `companies`/`people`/`leads`/`opportunities`/`custom-fields`/
`automations` (unit + integration) continuam verdes depois dos ganchos. `tsc --noEmit` de
`apps/api` e `tsc -b` de `apps/web` limpos. Execução REAL da ação (linha em `tasks`) não é
testada aqui de propósito — é responsabilidade de `infra-temporal` (processo
independentemente deployável, sem pacote de workspace compartilhado, mesmo raciocínio já
documentado para `enviar_email`/`chamar_webhook` na onda 3), já testada isoladamente lá; "gera
uma tarefa" nesta onda se prova pelo `automation_runs` pendente da regra certa.

## QA E2E das demos (08/11/2026) — F3, trilha 1a (sessão final) — U-CRMB-22 FECHO — Agregação de relatório por campo personalizado; coluna/filtro de lista BLOQUEADA (CMCRM-050)

**Contexto**: o `agent-master` fechou o U-CRMB-22 nesta sessão pedindo as duas sobras
registradas pela onda 4 (acima) em `08-PENDENCIAS.md`: (1) coluna/filtro de campo
personalizado nas TABELAS de lista das 4 entidades; (2) agregação real da dimensão
`custom:<field_id>` em relatório. Só (2) foi possível nesta sessão — (1) ficou PARADA, ver
abaixo.

**(1) Coluna/filtro na TABELA de lista — PAROU, não é lacuna de decisão do dono.** O próprio
contrato que pede este fechamento também impõe "um escritor por arquivo" (decisão do
agent-master, 09/11/2026) e PROÍBE esta sessão de editar "services/controllers/telas de
companies, people, leads, opportunities" (`qa-f3-cmcrm-t1b` está dentro delas agora) — e as 4
telas de lista (`CompaniesPage.tsx`/`PeoplePage.tsx`/`LeadsPage.tsx`/`OpportunitiesPage.tsx`)
são exatamente essas telas. Contradição interna do contrato (pede editar o que o mesmo
contrato proíbe editar), não uma regra de negócio em aberto — devolvida como está, sem
tentar variação (ex. um componente solto em `shared/` sem ligar na tela, que ficaria morto).
Nenhum arquivo das 4 telas foi tocado. Ver `08-PENDENCIAS.md` para a recomendação de
encaminhamento.

**(2) Agregação por `custom:<field_id>` em relatório — RESOLVIDA.** Dimensão ligada ao
caminho real, escopada só à métrica `pipeline_value` (decisão de escopo: as demais métricas
de `report-metrics.ts` agregam por contagem/taxa de fechamento, não por soma de valor aberto
— não têm o mesmo encaixe de "distribuição de valor por bucket" que as 4 dimensões nativas já
usam).

- `CreateReportDefinitionDto.dimension` trocou `@IsIn(DIMENSIONS)` (lista fechada) por
  `@IsReportDimension()` (novo decorator, `dto/is-report-dimension.decorator.ts`) — aceita a
  lista nativa OU o formato `custom:<uuid>`. Só valida a FORMA (não tem `trx`/tenant); a
  existência real é checagem de banco, feita depois.
- `ReportDefinitionsService.validate()` recusa `custom:<id>` para qualquer métrica que não
  seja `pipeline_value` (400 em pt-BR). `execute()` roteia `pipeline_value` + dimensão
  `custom:<id>` para `AnalyticsService.distributionByCustomField()` (novo método), ANTES de
  cair no `distributionByDimension` nativo — caminho totalmente separado, nunca mistura os
  dois.
- `AnalyticsService.distributionByCustomField()` reaproveita `OpportunitiesService.list()`
  (já escopado por `viewerEmail`, mesmo padrão de `pipelineOverview()`) e o MESMO
  `groupOpenValueBy` privado das 4 distribuições nativas — nenhuma duplicação de lógica de
  agregação. Ganhou `CustomFieldValuesService` como nova dependência injetada (12ª,
  acrescentada ao FINAL do construtor para não reordenar nenhuma injeção existente);
  `AnalyticsModule` passou a importar `CustomFieldsModule` — sem ciclo (`CustomFieldsModule`
  só importa `OpportunitiesModule`/`LeadsModule`/`IdentityModule`/`PermissionsModule`, nunca
  `AnalyticsModule`/`CompaniesModule` de volta). Confirmado com o boot real do `AppModule`
  completo (`security-headers.spec.ts`, 3/3) — o grafo de DI resolve.
- `CustomFieldValuesService.loadActiveValueLabelsForEntities()` (novo) é o ÚNICO lugar que
  valida `fieldDefinitionId` para esta dimensão: pertence a esta organização (RLS), é do
  `entityType` 'opportunity' e está ATIVO (`deleted_at is null`) — recusa com
  `BadRequestException` (400) em vez de devolver mapa vazio quando o id não bate, mesma
  disciplina de `resolveCustomFieldListFilterIds` (onda 4). Achado corrigido ao escrever o
  teste: a validação PRECISA rodar ANTES do `return` de atalho para `entityIds` vazio (uma
  organização sem oportunidade aberta nenhuma) — a primeira versão devolvia mapa vazio sem
  checar o campo quando não havia `entityIds`, abrindo a MESMA classe de furo que a ressalva
  já tinha fechado em `resolveCustomFieldListFilterIds` (lista vazia em vez de 400 para id
  inválido). `fieldDefinitionId` nunca é interpolado em SQL — só `.where(coluna, "=", valor)`
  do Kysely (parametrizado).

**Prova**: `apps/api/test/integration/report-custom-field-dimension.spec.ts` (novo, 2/2) —
organização própria com 4 oportunidades abertas (`value` fixo "10000" cada, fixture padrão),
3 com campo personalizado `select` gravado (2× "Enterprise", 1× "SMB") e 1 sem valor: a
distribuição devolve `Enterprise: 20000`, `SMB: 10000`, `Sem valor: 10000` (bucket de
fallback, nunca descartado em silêncio); `custom:<id>` de OUTRA organização é recusado com
`BadRequestException`, inclusive quando a organização que pergunta não tem nenhuma
oportunidade aberta (caso que expôs o achado acima). `apps/api/test/unit/
report-definition-dimension.spec.ts` (10/10, premissa invertida da onda 2 — antes provava que
`custom:<uuid>` NUNCA passava no DTO, agora prova que passa na FORMA, mas `custom:nao-e-um-
uuid` continua recusado). `tsc --noEmit` de `apps/api` limpo.


## QA E2E das demos (08/11/2026) — F3, sessão final — U-CRMB-22-LISTA: coluna/filtro de campo personalizado na TABELA de lista (CMCRM-050)

**Contexto**: o FECHO (`ff0b04ae`) parou esta mesma unidade por engano — acreditava que
`CompaniesPage.tsx`/`PeoplePage.tsx`/`LeadsPage.tsx`/`OpportunitiesPage.tsx` eram de outra
sessão ("1b está nelas agora"). O agent-master corrigiu o mandato desta sessão: dona de
`custom-fields/*`, `automations/*` e das 4 telas de LISTA — não havia contradição real, só
uma proibição herdada por engano de uma onda anterior.

**COLUNA.** `loadCustomFieldListColumns` (nova, função PURA em `custom-field-write.ts` — não
método de `CustomFieldValuesService`, mesmo motivo de `setManyCustomFieldsOnCreate`: os 4
`list()` já abrem a própria `trx`, e `LeadsService`/`OpportunitiesService` não podem injetar
`CustomFieldValuesService` de volta sem fechar um ciclo real) roda NA MESMA `trx` que cada
`list()` já tem aberta: uma consulta das definições `show_in_list` ATIVAS da entidade, uma
consulta dos valores para TODO o lote de `entityIds` da página (até 500 linhas, doc 21 Fase
2) — nunca N consultas por linha. Formatação idêntica a
`CustomFieldValuesService.loadActiveValueLabelsForEntities` (FECHO): texto cru, número via
`String(Number(...))`, data em `YYYY-MM-DD`, booleano em "Sim"/"Não", opção pelo `label` —
duplicada (não reaproveitada direto) porque aquele método valida UM id vindo de fora (API de
relatório), este varre TODAS as definições `show_in_list` de uma vez, sem id de entrada.
Resultado embutido em cada item de `list()` como `customFields: Record<fieldDefinitionId,
string>` — só os campos com valor gravado entram no record (ausência = "sem valor", nunca
chave com `null`).

**FILTRO.** O `?customFieldId=&customFieldValue=` da onda 4 (`resolveCustomFieldListFilterIds`)
já existia pronto nos 4 `list()` — faltava só o cliente/tela chamarem. Os 4 clients
(`api/companies.ts`/`people.ts`/`leads.ts`/`opportunities.ts`) ganharam os dois parâmetros
(posicionais, mesma convenção dos demais filtros de cada um); as 4 páginas ganharam um
seletor da definição (`showInFilter`) e, quando uma é escolhida, o widget de valor por tipo.

**Widget de valor do filtro — `CustomFieldFilterValueInput` (novo, `CustomFieldsSection.tsx`,
compartilhado)**: reusa `CustomFieldInput` (agora exportado — mesmo widget por `fieldType`
que o formulário de criar/editar já usa), só muda a FRONTEIRA: aqui dentro e fora são sempre
`string` (o que a querystring aceita e `coerceCustomFieldValue` decodifica no backend), nunca
o valor nativo tipado que o formulário usa. `required` sempre forçado a `false` — filtro de
lista nunca é obrigatório.

**UI por página**: `CompaniesPage.tsx` já tinha um `Select` local (`radix-ui`) — reusado para
o seletor de campo. `PeoplePage.tsx`/`LeadsPage.tsx`/`OpportunitiesPage.tsx` não tinham
nenhum `Select` próprio (filtro mais simples até aqui) — ganharam um `<select>` nativo, mesma
altura/estilo dos demais controles da própria tela, em vez de importar o wrapper Radix de
`CompaniesPage.tsx` (duplicação deliberada entre páginas já é a convenção desta casa para
UI local, ver `function Select` repetida em cada `*Page.tsx`).

**Prova**: `apps/api/test/integration/custom-field-list-columns.spec.ts` (novo, 2/2) —
3 empresas, 1 definição `showInList=true` (texto) + 1 `showInList=true` (booleano) + 1
`showInList=false`; devolve valor só das duas marcadas, formatado por tipo, por `entityId`;
a oculta nunca aparece mesmo com valor gravado para a MESMA empresa; `entityIds` vazio
devolve mapa vazio sem tocar o banco de valores. `tsc --noEmit` de `apps/api`/`apps/web`
limpos (prova visual nas 4 telas é do agent-master).

## QA E2E das demos (08/11/2026) — F3, sessão final — U-CRMB-22-RESSALVAS-GANCHOS: revisão de segurança sobre `469ba74d` (CMCRM-050)

**(1) LAÇO.** A revisão não encontrou, no diff dos ganchos (`469ba74d`), nenhuma chamada
passando `origin: 'automacao'` ao bloqueio preparado em `88f83b54`
(`enqueueAutomationRuns`/`enqueueFieldChangeRuns`) — correto: não existe, porque não PODE
existir. `executePreencherCampo` (`infra/temporal/src/automations/actions.ts`, único
executor da ação `preencher_campo`) grava `custom_field_values` direto via Kysely, num
processo SEM dependência de `apps/api` (`infra/temporal/package.json`: só `db`/`ai-gateway`/
`integrations-security`) — ele NUNCA chama `enqueueFieldChangeRuns`/`enqueueAutomationRuns`,
então nunca reentra na avaliação de regras. Essa AUSÊNCIA é, ela mesma, a alternativa que a
própria revisão aceitou ("escrita feita pelo executor da automação não enfileira regra", em
vez de um limite de profundidade): uma regra "campo X muda → preencher X" nunca gera um
segundo run (o próprio salto que fecharia o laço não enfileira nada), e uma cadeia A→B→A
morre no primeiro salto pelo mesmo motivo. Documentado explicitamente nos dois arquivos
(`actions.ts`, docstring de `executePreencherCampo`; `automation-enqueue.ts`, docstring de
`AutomationEnqueueOrigin`) para a ausência parar de ser implícita/acidental e passar a ser um
contrato lido e testado. Medição extra: `preencher_campo` só grava campo PERSONALIZADO
(`fieldDefinitionId`) — não existe, nesta v1, caminho de `action_type = 'preencher_campo'`
escrevendo campo NATIVO via `update()` de entidade (`AutomationRulesService.
validateActionPayload`, caso `'preencher_campo'`, só aceita `fieldDefinitionId`); a parte da
ressalva que cobria esse caso cobria um caminho que não existe, não um gancho que faltava
ligar.

**(2) `customFieldId` malformado no filtro de lista.** `resolveCustomFieldListFilterIds`
(`custom-field-filter.ts`) batia `customFieldId` direto em `.where("id", "=", ...)` sem
validar o FORMATO antes — um valor que não é UUID fazia o Postgres recusar o CAST da coluna
(erro de DRIVER, nunca `HttpException`), e `AllExceptionsFilter` despachava isso como 500
("Erro interno do servidor"), não os 400 em pt-BR que o resto do módulo garante para id
inválido. Corrigido com um `UUID_PATTERN.test()` explícito ANTES de qualquer consulta —
único ponto de correção para os 4 `list()` que chamam esta função (companies/people/leads/
opportunities), sem duplicar a checagem em cada controller.

**(3) `customFields` no create: objeto/array em campo de texto.** `coerceCustomFieldValue`
(`custom-field-write.ts`), caso `fieldType = "text"`, fazia só `String(rawValue)` — a ÚNICA
ramificação do switch sem nenhuma validação de formato (número/data/booleano/opção já
recusam objeto/array por construção, via `Number`/`ISO_DATE_PATTERN`/enum/lookup de opção).
Um `customFields: { "<id>": { foo: "bar" } }` ou `{ "<id>": [1, 2] }` — o DTO de cada entidade
só confere `@IsObject()` no RECORD externo, nunca em cada valor — gravava `"[object
Object]"`/`"1,2"` como se fosse texto real digitado por alguém. Corrigido com
`typeof rawValue === "object"` explícito no início do caso `"text"`, recusando com 400 antes
de qualquer `String()`. Mesma função é compartilhada por `setValue` (edição) e
`setManyCustomFieldsOnCreate` (as 4 entidades no create) — um ponto de correção, 5 chamadores
protegidos.

**Prova**: `apps/api/test/integration/custom-fields.spec.ts` (8/8, 2 novas) — valor
objeto/array em campo de texto rejeitado com `BadRequestException`, nunca grava `"[object
Object]"`; `customFieldId` não-UUID em `resolveCustomFieldListFilterIds` rejeitado com
`BadRequestException`, nunca erro de driver.
`infra/temporal/test/automation-sweep.spec.ts` (8/8, 2 novas) — sweep real (nunca
`enqueueAutomationRuns` chamado direto): regra "campo X muda → preencher X" processa o run
original e grava o valor, mas o total de runs da regra permanece 1 (nenhum segundo run);
regra A (X→Y) com run pendente processa e grava Y, e a regra B (Y→X) nunca ganha run nenhum
(cadeia não se propaga). `tsc --noEmit` de `apps/api`/`infra/temporal` limpos.


## Rótulo de status de proposta mora em `proposals/format.ts` (f4-cmcrm-r5d, 11/11/2026)

O mapa `PROPOSAL_STATUS_LABEL` fica em `apps/web/src/pages/proposals/format.ts`, não no componente
`ProposalsPanel.tsx` (mesmo padrão de `tasks/format.ts` e `meetings/format.ts`). `ProposalsPanel.tsx` e
`AdminAuditTrailPage.tsx` importam de lá. Motivo: importar um export do componente na trilha de
auditoria quebrou `OpportunityDetailPage.test.tsx`, que mocka `ProposalsPanel.js`; o módulo de formatação
não é mockado e não arrasta o componente.

**Prova**: vitest de `src/pages/admin`, `opportunities` e `proposals` — 16 arquivos, 108 testes verdes;
`pnpm run typecheck` do monorepo limpo.


## Card de consumo de IA: execução via proxy é custo faturado, não "chave própria" (f4-cmcrm-r6a, 11/11/2026)

`ai_runs.pricing_source = proxy` é a execução que passou pelo `ai-proxy` do CMSaaS; o `cost_usd` dela
é o `billed_cost_usd` que a plataforma bilhetou e a mesma chamada já está em `platformBilled`. O card
(`ai-billing-card.service.ts`) somava as duas (INT-008/B-F4-001: US$ 0,5695 + 0,941141 = 1,5106).
Agora `consolidarCustos` separa por origem: `ownKeyEstimated` só tem `catalog`/`fallback`/`null`;
`viaPlatformProxy` (novo, só contagem) tem as de proxy; `totalCostUsd` = faturado + chave própria; o
orçamento (`budget.currentMonthUsageUsd`/`usedPercent`) é medido sobre esse total. A variação contra o
mês anterior continua sobre toda `ai_runs` (mesma base nos dois meses). Nota do consumo por recorte
(`ai-usage.service.ts`) deixou de dizer que o CMCRM não roteia pelo CMSaaS.
Fora do escopo: o acumulador `organizations.ai_current_month_usage_usd`, que o worker usa para BLOQUEAR
execução, segue somando `ai_runs` (inclui proxy) e pode divergir do percentual mostrado.

**Prova**: `apps/api/test/unit/ai-billing-card-consolidar.spec.ts` (3 testes, duas origens);
`pnpm run typecheck` do monorepo limpo.


## Orçamento de IA pelo CICLO de cobrança do CMSaaS (f4-cmcrm-r6f, 11/11/2026)

Decisão do dono: custo de IA passa pelo CMSaaS, então o período do orçamento é o do CMSaaS (ciclo
10→10), não o mês civil. A diferença 0,941 × 0,5695 do r6a2 era de JANELA: o acumulador que bloqueia
(`organizations.ai_current_month_usage_usd`) somava o mês civil UTC; o cartão e o faturado, o ciclo.
- **Período** (`packages/db/src/ai-budget.ts`, `resolveBudgetPeriod`): `cycle_start` do último heartbeat
  (`platform_installation_status.ia_kb_billing`); passado o `next_due_date`, a virada é projetada mês a mês
  sem esperar o heartbeat (~30 min). **Sem ciclo conhecido: mês civil UTC (fallback declarado**, nota no
  cartão). Sem migration: `ai_current_month_key` passa a guardar a chave do período (`AAAA-MM-DD` do
  início do ciclo, ou `AAAA-MM`).
- **Virada**: chave do acumulador ≠ vigente → o acumulador é refeito do ledger (`ai_runs.cost_usd` com
  `started_at >= início do período`): execuções do ciclo anterior não contam e a virada zera; na migração
  mês civil→ciclo recupera o que o ciclo já gastou. A primeira chamada do período já está no ledger e não
  é somada de novo.
- **Incremento** continua em tempo real por `billed_cost_usd`. **Heartbeat** (`cycle_billed_cost_usd`)
  corrige o acumulador: PARA CIMA sempre; PARA BAIXO só se nenhuma execução do período terminou depois do
  instante em que o heartbeat foi ENVIADO nem está `em_execucao` (não perder chamada ainda não refletida).
  Só aplica com exatamente uma organização (o faturado é da instalação) e só quando o `cycle_start` do
  heartbeat é o do período vigente.
- **`sistema:*` pelo proxy** (ficha do Presales, explicação de pontuação do lead) passam a gravar
  `cost_usd` = `billed_cost_usd`, `pricing_source = 'proxy'` e somar no acumulador.
- Consumidores: bloqueio (`runAiAgentActivity`, `assertAiAllowance`, varredura de agendamentos de análise),
  tela de configuração de IA (`getOrgSettings`, leitura sem escrita), cartão (`ai-billing-card.service.ts`,
  recorte e "período anterior" por ciclo) e janela do consumo sem ciclo (`ai-usage.service.ts`, mês civil).

**Prova**: `packages/db/test/ai-budget-period.spec.ts` (9) e `apps/api/test/integration/ai-budget-cycle.spec.ts`
(5: ciclo anterior não conta, virada zera, `sistema:*` soma, heartbeat para cima/baixo, fallback);
`billing.spec.ts` e testes de runtime do temporal verdes; `pnpm run typecheck` do monorepo limpo.


## Atividades de sistema do worker gravam `pricing_source=proxy` (f4-cmcrm-r6i, 11/11/2026)

Embeddings, enriquecimento de edital, transcrição, briefing e OCR de CNPJ gravavam `ai_runs` com
`pricing_source=catalog` embora o `cost_usd` fosse o `custoCobradoUsd` (= `billed_cost_usd` do proxy):
o card somava a chamada em `ownKeyEstimated` E em `platformBilled` (a contagem dupla do INT-008).
Todas saem por `opcoesDoGateway()`, que lança sem a chave da instalação — não há caminho com credencial
própria do cliente, então não sobra caso `catalog`. `recordSystemAiRun` (linha montada em
`infra/temporal/src/ai/system-ai-run.ts`) e `finishCnpjOcrRunActivity` passam a gravar `proxy`.
Registros antigos: `apps/api/scripts/corrigir-origem-de-custo-de-ia-de-sistema.ts` (ensaio por padrão,
`--apply`, idempotente) troca `catalog`→`proxy` em `agent_key like sistema:%` criadas desde 24/08/2026
(cdc14-fase4, quando o proxy virou o único caminho); antes disso a chamada era direta e `catalog` é
verdade. Só `pricing_source` muda; `cost_usd` já era o faturado.

**Prova**: `infra/temporal/test/system-ai-run-pricing-source.spec.ts` (6); `pnpm run typecheck` do monorepo limpo.

## Heartbeat manda o intervalo também no topo; resumo de proposta antigo refeito por script (f4-cmcrm-r6e, 11/11/2026)

**B-F4-004** — o CMSaaS lê `heartbeat_interval_s` no TOPO do corpo do heartbeat (inteiro em segundos,
60–86400, opcional; fora da faixa é descartado sem erro), como o PreSales manda. O CMCRM mandava só
`system_info.heartbeat_interval_s`. Agora `montarPayloadDoHeartbeat` manda os dois, com o mesmo valor, da
mesma função (`intervaloRealDoHeartbeatSegundos()`, padrão 1800); o aninhado fica por compatibilidade.
Nada mais do payload mudou. Teste: `infra/temporal/test/heartbeat-interval-topo.spec.ts`.

**Resumo "BRL R$ 2.400,80"** — `opportunities.latest_proposal_summary` é texto GRAVADO por
`ProposalsService` (criar, enviar, mudar status), não recalculado na leitura; o conserto da F4-006 só vale
para a próxima escrita. A função virou `proposals/proposal-summary.ts` (o serviço delega a ela) e
`apps/api/scripts/refazer-resumo-de-proposta.ts` refaz, pela MESMA função, só os registros que casam
com `PADRAO_RESUMO_MOEDA_DUPLICADA`, relendo a proposta da versão citada no texto. Dry-run por padrão,
`--apply` grava, idempotente (o texto novo não casa o padrão). Roda com `APP_DATABASE_URL` (role da
aplicação, RLS por tenant; `withScheduler` só para listar `organizations.id`). Sem migration.
Efeito colateral deliberado: o resumo refeito reflete a proposta HOJE (status e total atuais).

**Resumo da proposta do Pre-Sales (F4-006b, 11/11/2026)** — a integração
(`presales-inbound.service.ts`, as duas escritas de `latest_proposal_summary`) gravava o formato cru
"Proposta v1 • Enviada • BRL 2400.80 • Pre-Sales". Agora usa `buildPresalesProposalSummary`
(`proposals/proposal-summary.ts`), que chama o formatador do `ProposalsService` e acrescenta
" • Pre-Sales" como origem. O mapa de rótulos duplicado (`ROTULO_DO_STATUS_NO_CRM`) saiu de
`inbound-contract.ts`. O script de refazer resumo reconhece também o cru (`PADRAO_RESUMO_CRU_DO_PRESALES`)
e regrava com a variante Pre-Sales.

## Suspensão de licença no front: estado central em `shared/licenca.ts` (f4-cmcrm-r6b, 11/11/2026)

QA F4 B-F4-002/003/005. O front conhece o `block_mode` e o trata em UM lugar, não tela a tela:

- `apps/web/src/shared/licenca.ts` guarda o modo (`read_only`/`full_lockout`/`null`). Duas fontes o
  alimentam: `ShellNotices` (lê `GET /platform-operations/status` ao montar a casca) e
  `api/client.ts` (todo 403 com `code` `LICENSE_READ_ONLY`/`LICENSE_FULL_LOCKOUT` do
  `LicenseEnforcementGuard`).
- **Somente Leitura**: `useEscritaBloqueada()` desabilita os gatilhos principais de criação
  (+ Tarefa, Empresa, Pessoa, Lead, Oportunidade, Reunião, Proposta, Produto) com a dica
  "Instalação em somente leitura". `mensagemDeAcao` troca "Você não tem permissão" por texto de
  licença quando o 403 é de licença. Botões de editar/ações dentro de detalhes NÃO foram
  cobertos nesta entrega: o 403 deles segue pela mensagem central.
- **Bloqueio Total**: `AppShellLayout` troca o `<Outlet/>` por `AcessoSuspenso` ("Acesso suspenso
  pelo administrador da plataforma" + o motivo da faixa), exceto na Subscrição. `mensagemDeCarregamento`
  deixa de dizer "Você não tem acesso" nesse 403.
- **Rótulo**: `suspended` → "Suspensa" em `AdminSubscriptionPage` (junto de Ativa/Vencida/Não verificada).

**Prova**: vitest `shared/licenca.test.ts`, `shell/bloqueio-licenca.test.ts` + tarefas/empresas/
oportunidades/mensagens/AppBar — 15 arquivos, 90 testes verdes; `pnpm run typecheck` limpo.

## 12/11/2026 — Idempotency-Key em toda chamada de IA (fase 1 da obra "Cobrança de IA à prova de reenvio")
Decisão do dono (roadmap CMSaaS road_76f15c6d3b34be55): o CMCRM manda `Idempotency-Key` ao proxy de IA, uma chave por chamada lógica, a mesma em todo retry, e trata 409 como definitivo. Chave gerada no workflow (`uuid4`) e levada no input da Activity — não derivada de `activityId` — para ser visível e testável; passos múltiplos derivam por `chaveDoPasso`. Ver `04-INTEGRACOES.md` (CMSaaS).

**Ajuste, mesmo dia — "chave nova por tentativa"**: a chave efetiva dentro da Activity é `<chave do input>:<Context.info.attempt>` (`production/infra/temporal/src/ai/chave-da-tentativa.ts`). Igual no retry interno (`callWithRetry`), nova quando o Temporal refaz a Activity: na fase 2 o proxy responde 409 a chave concluída e não guarda a resposta, então chave fixa entre tentativas faria uma etapa que perdeu a resposta falhar para sempre. 409 segue definitivo dentro da tentativa. Prova: `test/chave-por-tentativa.spec.ts`.

## 12/11/2026 — Login padronizado entre os 4 produtos (base: PreSales)
Decisão do dono (21/09/2026: "tela de login e sistema de login deve ser padrão entre os sistemas"; 12/11/2026: o padrão é o PreSales, o login SEGUE O TEMA, nenhum produto tem subtítulo nem título "Entrar" no cartão). Só apresentação: vídeo, autenticação, troca de senha obrigatória, rate-limit e rotas não mudaram. O CMCRM não tem MFA próprio no login (a troca de senha é a única etapa extra).
- **Onde**: `TelaDeEntrada.tsx` (véu, cartão 380px p-8 gap-5 `rounded-lg shadow-lg`, logo `h-12`, rodapé Licensed to/Powered by) exporta as peças do formulário — `RotuloDeEntrada`, `CampoDeEntrada` (ícone lucide Mail/Lock), `BotaoDeEntrada` ("Autenticando..." + ArrowRight), `AvisoDeErroDeEntrada` (CircleAlert), `AuxiliarDeEntrada`. `LoginPage.tsx` e `TrocaDeSenhaPage.tsx` (mesmo cartão, mesmo estilo) só as compõem. O "Esqueceu a senha?…" fica como texto auxiliar.
- **Tema**: pelo mecanismo do próprio CMCRM (`data-theme` no `<html>`, `shell/theme.ts`). Como estas telas ficam fora da casca, `TelaDeEntrada` chama `initTheme()` antes da pintura. As cores da spec são literais (slate/red), então `styles.css` declara a variante `dark:` como `:root[data-theme="dark"]` — o mesmo atributo, não a estratégia por media query.
- **Logo**: `assets/logo-lockup-dark.png` refeito — o "CM" era cinza-azulado e sumia sobre o slate-900; agora é `#f1f5f9`, com o ícone e o "CRM" intactos.
- **Rodapé**: rótulos 9px mono `tracking-[0.12em]` (white/60 e white/80 conforme a spec), nome 11px white/90, divisória white/10 — ajustes finos; o resto já estava no padrão.
- **Prova**: `LoginPage.test.tsx` (rótulos/placeholders sem título, "Autenticando...", aviso de erro); a prova visual nos 2 temas é do agent-master.

## 12/11/2026 — Vídeo de fundo do login trocado (fase "login padronizado")
Decisão do dono (12/11/2026: "o video de background do CMCRM deve ser alterado"). O fundo passa a ser o `login-Video.mp4` (reunião e assinatura de contrato), preparado pelo agent-master.
- **Arquivos**: `apps/web/public/login-bg.mp4` (H.264 1920x1080, 11,3 s, sem trilha de áudio, faststart, 2,4 MB) e `login-bg-poster.webp` (primeiro quadro). `TelaDeEntrada.tsx` aponta para eles no `src`, no `poster` e no `backgroundImage` do contentor; `muted`/`playsInline`/`loop`, o `src` direto e o `prefers-reduced-motion` global ficam como estavam.
- **Quem usava os antigos**: só `TelaDeEntrada` (usada por `LoginPage` e `TrocaDeSenhaPage`, as duas telas de entrada). Nenhuma outra tela, nenhum teste, nenhum documento — `hero-loop.mp4` e `hero-poster.webp` foram removidos. O tema do Keycloak tem o próprio fundo (`cloudmountain-fundo.js`) e não foi tocado.

## 16/11/2026 — Dono da conta: backend (obra "Dono e pipeline", frente B2; D-DONO-CONTA)
Decisão do dono (16/11/2026, caminho (a) do `PLANO-ES1`): duas permissões na matriz de perfis que já existe, sem tela nova. B1 criou as chaves e a migration `0120`; B2 aplica as regras no serviço de contas.
- **Regra**: trocar ou limpar (`ownerUserId: null`) o responsável de conta que JÁ tem responsável exige `companies.owner.reassign` (`org_admin` sempre passa); atribuir conta sem responsável basta `business.write`; mandar o mesmo dono ou omitir o campo não checa nada (editar outro campo de conta com dono inativo continua 200). A fila de contas sem responsável exige `companies.owner.queue`.
- **Validação única** `assertOwnerAssignable` (`companies.service.ts`): usuário `ativo` e do mesmo tenant, lido na sessão com RLS (a FK ignora RLS e aceitava UUID de outro tenant). 422 com texto claro em `create`, `update` e no card. `convite-pendente` fica fora (coerente com `listUsers()`).
- **Sem corrida**: o `update` lê o dono atual com `FOR UPDATE` quando o dono está em jogo; `hasCapability` roda ANTES da transação (ele abre `withTenant` próprio).
- **Card**: `PATCH /companies/sem-dono/:id/dono` (declarada antes de `:id`) → `assignUnowned` → o MESMO `update()` com `onlyIfUnowned` (`UPDATE ... WHERE owner_user_id IS NULL`; zero linhas ou dono já existente → 409; arquivada → 409). Por passar pelo `update`, a automação "campo alterado" e `audit_companies` disparam como na edição.
- **Lista**: `GET /companies?semDono=true` = `owner_user_id is null and archived_at is null` (índice `companies_sem_dono_idx`); `includeArchived` não reabre a fila. Dono inativo NÃO conta como "sem dono" (D3).
- **Quem chama `CompaniesService.create`/`update`**: `POST/PATCH /companies` (controller) e `EconomicGroupsService` (`createCompanyWithHoldingGroup` = 2 `create`; `linkCompany`/`unlinkCompany` = `update` sem `ownerUserId`, sem `viewerEmail`). Fora do serviço, por SQL direto e sem tocar a regra: espelho do PreSales (`presales-inbound`, insere com dono nulo de propósito → entra na fila), `importCsv` (dono nulo), `UsersTeamsService.reassignPortfolio` (transferência em massa ao desligar usuário, só admin) e enriquecimento (não toca o dono). A conversão de lead NÃO cria empresa: o dono vai para a oportunidade.
- **Prova**: `apps/api/test/integration/companies-owner-b2.spec.ts` (22 testes, HTTP real com guards reais).

## 16/11/2026 — Dono da conta: telas (obra "Dono e pipeline", frentes F1, F3, F4; D-DONO-CONTA)
Mesma decisão do dono (caminho (a), duas permissões na matriz existente), agora na interface.
- **F1 — formulário, detalhe e lista**: `OwnerSelect` compartilhado (responsável com "Sem responsável"; dono atual inativo aparece desabilitado como "Fulano (inativo)"; bloqueado, com o motivo, sem `companies.owner.reassign` quando a conta já tem dono). Criar/editar empresa só envia `ownerUserId` se o dono mudou. Detalhe ganhou a linha Responsável. Lista: filtro "Sem responsável" (vai ao backend como `semDono=true`) e atribuição em massa com `allSettled` ("N atribuídas, M recusadas", a seleção se mantém).
- **F3 — Meu Dia**: 8º contador "Contas sem dono" na Central de pendências e painel com as 5 mais recentes (OwnerSelect + Atribuir + Ver todas); bloco `contas_sem_dono` ocultável em Personalizar, a caixa só aparece para quem atende a fila. Quem não tem `companies.owner.queue` vê 7 contadores e o backend nem consulta.
- **F4 — matriz de perfis**: capacidades agrupadas por categoria (as duas novas ficam em "Empresas, pessoas e oportunidades", 3 no grupo) e aviso ao criar/editar/ler perfil: as permissões novas NÃO foram ligadas a perfis personalizados, o administrador liga se quiser. Cada caixa passou a ter rótulo acessível (o Checkbox do design system não traz label).

## 17/11/2026 — Dono da conta: fechamento das pendências da B2 (integração I1; D-DONO-CONTA)
Decisão do dono: zero pendência; dono = usuário ATIVO do mesmo tenant; trocar dono existente exige `companies.owner.reassign`. A B2 listara quatro caminhos que mexiam em dono fora de `assertOwnerAssignable`; lidos inteiros na I1:
- **`importCsv`**: NÃO grava `owner_user_id` (nenhuma coluna de dono no CSV, o `insert` não a menciona). Nada a validar; ficou travado por teste (contas importadas nascem sem dono; coluna `dono` no cabeçalho é ignorada).
- **Enriquecimento por CNPJ**: NÃO grava `owner_user_id`; `create` sem `ownerUserId` nasce sem dono mesmo com a fonte respondendo (teste).
- **`UsersTeamsService.reassignPortfolio`**: GRAVA (as 7 colunas de responsabilidade: `owner_user_id` de companies, people, opportunities e leads; `presales_user_id`; `assignee_user_id` de tasks e communications; `manager_user_id` de teams). Estava frouxo em dois pontos e foi corrigido: (1) aceitava destino `convite-pendente` — agora só `ativo`; (2) não exigia `companies.owner.reassign` — agora `deactivateUser`/`removeUser` recebem o `viewerEmail` e chamam `hasCapability` ANTES da transação e antes de revogar sessão, fail-closed sem e-mail. Hoje só o `OrgAdminGuard` chega ali e `org_admin` passa sempre, então a checagem não muda quem consegue; ela impede que a regra dependa de qual guard está na frente. A capacidade vale para a carteira inteira movida nesse gesto (não é por tabela): é uma transferência de responsável, o mesmo ato que ela protege em `companies`.
- **Espelho do PreSales**: cria conta SEM dono de propósito (a conta entra na fila). NÃO mudar.
- **"Ver todas" do card não filtrava** (achado da F3): `/app/companies` não lia `?semDono`. A `CompaniesPage` agora lê e escreve `?semDono=true` (`history.replaceState`, o mesmo idioma de `?q=` em `OpportunitiesPage`) e a rota declara `validateSearch`.
- **Não coberto, por decisão**: `PeopleService.create`/`update` gravam `people.owner_user_id` sem `assertOwnerAssignable` (UUID de outro tenant ou usuário inativo entra pela FK). É outra entidade, fora da obra 1; foi registrado em `08-PENDENCIAS.md` e **fechado na I2C (17/11/2026, D7)** — ver a entrada seguinte.

## 17/11/2026 — Pipeline PreSales→CMCRM: requisitos reabertos, sino e dono de pessoa (integração I2C; D7, D8, D9)
Decisões do dono de 17/11/2026, aplicadas na integração da obra 2:
- **D8 — requisitos revisados e editados depois**: o PreSales volta o status a `pending` e emite `requirements_review_reopened` (29º nome do catálogo; atividade, `nunca` no sino). O funil do CMCRM ganha o passo opcional "Requisitos revisados" e, quando o reopened é o mais recente, o passo âmbar "Editados após revisão: revisão pendente" — o pendente é um passo a mais no pipeline, e não um estado escondido. Desmarcar a revisão pelo botão não emite o evento.
- **A8 — sino "com os eventos de hoje"**: a 1A tinha tornado `proposal_sent` e `proposal_rejected` `nunca` absoluto, o que silenciava quem já avisava com `is_milestone: true`. Voltaram a `se_marco`. `nunca` absoluto fica só para nome novo. **S-INT-05 (07/12/2026):** `se_marco` pressupunha que o remetente declara o marco, e o CMPCP não declara nesses dois eventos (`crmEventosDaProposta.ts`); o sino nunca acendia. Passaram a `sempre`, a origem escrita (o dono quer o sino neles) fica igual.
- **D7 — dono de pessoa**: `PeopleService.create`/`update` validam `people.owner_user_id` com a MESMA função das contas (`assertOwnerAssignable`, extraída de `CompaniesService` para `companies/owner-assignable.ts`): usuário ativo do mesmo tenant, 422 caso contrário. No `update` só valida quando o responsável MUDA (reenviar o mesmo dono, mesmo inativo, não trava a edição de outro campo). Limpar (`null`) segue permitido. Não se acrescentou capacidade de reatribuir para pessoas: a decisão pediu só a validade do usuário. Caminhos que tocam o campo, um a um: `reassignPortfolio` GRAVA (já só destino ativo do tenant, I1) e ganhou teste para pessoas; contato aprovado/IA (`applyApprovedContactField`, `create` do executor de ações) NÃO grava dono; fusão de pessoas (`DedupService.merge`) não mexe no dono do vencedor; anonimização não toca o campo; importação de tenant (`import-tenant-export.ts`) restaura a linha como foi exportada, de propósito fora da regra.
- **D9 — folha de preços finalizada**: apagar a folha também é bloqueado (409 `PRICING_SHEET_FINALIZED`) até reabrir; regra do PreSales, sem evento novo.

## 17/11/2026 — `reassigned` durante a análise deixa de ser descartado (obra 2, R1C)

**Decisão (dono, 16/11: "o máximo de granularidade"; regra mínima do relatório M110).** O CMCRM supunha que o repasse só ocorre antes de a análise começar e respondia 409 `event_out_of_order` a `reassigned` em `in_analysis`. O PreSales (`reatribuirDemanda`) aceita o repasse em `assigned` e `in_analysis`, não muda o status e recusa os estados terminais. Agora `avaliarOrdem("in_analysis", "reassigned")` é `aplicar`; terminal continua 409.

**Por quê só `remote_assigned_to`.** Aplicar `TRANSICAO.reassigned = "assigned"` regrediria `in_analysis` para `assigned`; mexer em `remote_assigned_at` deformaria o "tempo até assumir". O repasse em `assigned` mantém o comportamento anterior. A resposta 202 devolve o `remote_status` corrente, não `assigned`.

**Efeitos aceitos.** Timeline mostra os repasses; funil ×N sobe 1 por repasse; sino avisa 1 por repasse (`se_marco`); o campo "responsável" passa a mostrar a pessoa atual. SLA, médias de resposta e etapa da oportunidade não mudam. Arquivos: `inbound-contract.ts`, `presales-inbound.service.ts`; testes em `presales-inbound-contract.spec.ts` e `presales-inbound-catalogo-eventos.spec.ts`.

## 18/11/2026 — Desligar com repasse: destino validado antes de revogar sessão (CMIAM F1-CRM-C)
**Defeito.** `deactivateUser`/`removeUser` revogavam as sessões antes da transação; se o destino era recusado (inexistente/outro tenant, não ativo, igual à origem), a pessoa continuava `ativo` e ficava deslogada.
**Decisão (master, 18/11/2026).** A regra do destino saiu de `reassignPortfolio` para `assertReassignDestination` (mesmas mensagens) e roda duas vezes: leitura prévia em `withTenant` antes de `revogarSessoesDoUsuario`, e dentro da transação, que continua decidindo. A revogação CONTINUA antes da transação (não foi movida para depois do commit; sem `FOR UPDATE`; resposta e caminho sem destino inalterados). Resíduo aceito: último admin pela corrida e falha de banco depois da revogação ainda deixam a pessoa ativa e deslogada. Testes em `companies-owner-i1.spec.ts` (3 recusas sem revogação, 2 controles).

## 18/11/2026 — perfil novo e usuário sem perfil deixam de ver a organização inteira (CMIaM F1, F1-CRM-A)

**Decisão (dono, 18/11/2026).** O CMIaM passará a criar perfis em CMCRM e CMPCP; perfil de slug desconhecido e usuário sem perfil caíam no ramo final do recorte e viam tudo. (1) Marcador: coluna `permission_profiles.data_scope`, valores `legacy` e `own` (nem `legacy_org_wide`, nem capacidade). (2) Tudo o que já existe fica `legacy` e mantém o que vê, inclusive personalizados e `diretor-comercial`; os 5 perfis de sistema são sempre `legacy`, também em organização nova. (3) Perfil novo, por qualquer caminho, nasce `own` e vê só os próprios registros, sem equipe e sem `presales_user_id`. (4) Usuário sem perfil é tratado como `own`; `org_admin` vê tudo. Sem campo novo em API ou tela.

**Por quê coluna e não data de corte ou capacidade.** Explícito, auditável, sobrevive a restore/export e não amplia o catálogo de capacidades nem a tela. **Efeito aceito:** `own` vira "restrito" (`viewerHasScopeRestriction`): série de saúde e agente de números consolidados ficam indisponíveis para ele, como já ocorre com `pre-vendas`. Migration `0122`, ver `02-DOMINIO.md` §5-B; ela precede o código no deploy.

## 19/11/2026 — Base de integração com o CMIaM, com o interruptor em `local` (CMIaM F3, frente B, onda 1)

**Decisão (master, 19/11/2026; contrato F3).** O CMCRM ganha a base para aceitar login e gestão de usuários pelo CMIaM, com `integration_mode='local'` por padrão: depois da migration `0123` nada muda até o comando local `cmiam-integration` ser rodado. O produto continua emitindo a própria sessão.

- **Interruptor só local e por organização.** Vive em `iam_integration` (ausência de linha = `local`); só a role `cmcrm_iam_admin` escreve nele e em `iam_machine_key`. Razão: se a API pudesse mudar o modo ou cadastrar chave, uma chave de máquina vazada abriria a própria porta.
- **Chave de máquina única no banco, mesmo revogada.** É o que faz "voltar a `preparing` exige chaves novas" valer sem depender de código, e prende a chave a um escopo.
- **Auditoria sem dado pessoal quando o ator é o CMIaM.** `audit_log` é imutável e sai no export; por isso o gatilho de `users` omite nome, e-mail, telefone e cargo se `actor_service='cmiam'`, em vez de redigir depois. Só `actor_machine`, `actor_human` e `os_operator` entram em `changes` pela GUC de contexto; o resto do JSON é descartado.
- **409 e não 403 no bloqueio em `managed`** (`MANAGED_BY_CMIAM`): o front trata 403 com código de senha como "troque a senha", e a recusa não é de permissão.
- **`trustProxy` só por lista fechada** (`TRUSTED_PROXIES`); `true`, `*`, saltos e `/0` derrubam a subida. **Medido:** listar a sub-rede do compose deixa um cliente DENTRO da sub-rede forjar `X-Forwarded-For`; listar só o IP do nginx fecha isso, mas o IP muda quando o contêiner é recriado.
- **Porta de máquina responde 404 até haver verificador**, igual com e sem token, em qualquer modo.
- **Rotas bloqueadas: 12, não 13.** A análise de 18/11 e o contrato citam 13; as rotas nomeadas no doc 03 §4 (5 de `users`, 4 de `teams`, 3 de `permission-profiles`) somam 12, e foram essas as bloqueadas. Se existir uma 13ª, está fora da lista do doc.
- **Fora desta onda:** verificador de JWS de máquina, R01/R08 e R02–R19, login único, contingência, botões do front (F5), LDAP/MFA (F6/F7), repasse (F4).

## 19/11/2026 — Núcleo de sessão do login central (CMIaM F3, M2-1)

**Decisão (master, 19/11/2026; contrato M2-1).** O produto ganha a sessão que o login único vai usar, ainda sem rota: migration `0124` (`user_sessions.cmiam_sid`), `abrirSessaoCmiam`, `revogarPorCmiamSid`, e o fechamento dos caminhos de senha para conta gerida.

- **`sid` do JWT é o id da linha local, nunca o central.** `sessaoRevogada` trata `sid` ausente de `user_sessions` como revogado; o `sid` central só vive na coluna.
- **Conta gerida é comparada contra `null`, não recusada antes.** Mesmo corpo, mesmo status e mesmo scrypt de uma senha errada; recusar antes abriria um oráculo de tempo e de corpo para "esta conta é gerida".
- **Gerida = `managed` + vínculo `active`.** Em `preparing`/`frozen`, ou com vínculo `frozen`, a conta segue local (as telas locais voltam em `frozen`).
- **Mestre: a janela libera só o LOGIN.** Trocar senha continua 409: a conta segue gerida, e trocar a senha local de quem o CMIaM administra criaria uma credencial que ele não conhece.
- **`precisaTrocarSenha` só consulta o vínculo quando a resposta seria `true`**, para não pôr uma consulta a mais em toda requisição autenticada.
- **Estado ilegível = falha fechada** (500 no login), nunca senha local aceita para conta que pode ser gerida.
- **Fora:** rotas `/auth/cmiam/*`, verificação do `id_token` e do `logout_token` (SDK), tabelas `iam_login_tx`/`iam_ended_sid`/`iam_logout_outbox`.

## 19/11/2026 — Porta de máquina do CMIaM: SDK vendorizado e rotas R01/R08/R14/R15/R16/R18 na F3 (M2-2); hoje R01–R20

**Decisão (master, 19/11/2026; contrato M2-2).** O verificador do JWS de máquina NÃO é escrito no produto: usa-se o `@cmiam/product-sdk` (0.1.0 na F3, 0.2.0 desde F4-C4), vendorizado como tarball assinado em `production/vendor/cmiam/` e conferido por `verify-release.mjs` antes de todo install do CI. Corte F3/F4: as rotas de máquina da F3 são R01, R08, R14, R15, R16, R17 e R18; **R17 não é desta onda** (ficava `ROUTE_NOT_AVAILABLE`). **Estado atual (11/12/2026):** as 20 rotas, R01 a R20, estão em `IMPLEMENTED_ROUTES` (`cmiam-machine-routes.service.ts`); R11 só aceita `permission_profile` e `team`, porque o `role` é do CMPCP.

- **O `organization_id` do payload só escolhe onde procurar o `kid`.** `iam_machine_key` tem RLS por tenant e o tenant ainda não é conhecido no passo 2; o claim é lido SEM confiar e nada depende dele: a chave achada naquela organização precisa fechar a assinatura e ter o mesmo `tenantId`. **Resolvido no M2-4:** quando a chave não existe na organização afirmada, a função `cmiam_machine_key_owner(kid)` (migration `0127`, `SECURITY DEFINER`) diz a organização dona e a chave é lida por ela; o SDK confere a assinatura e só então compara tenant com tenant, devolvendo `TENANT_MISMATCH` (403). Ver a seção de 19/11/2026 (M2-4) abaixo.
- **Fencing dentro da transação do negócio.** `complete` só grava se o `fencing_token` for o vigente, mas isso não impede a execução antiga de ESCREVER o vínculo antes disso; por isso R15/R16 travam e reconferem a linha de `iam_applied_operation` (`FOR UPDATE`, mesmo token, `in_progress`) na primeira instrução da transação.
- **R16 chama `revogarSessoesDoUsuario` ANTES de apagar o vínculo**, dentro da transação travada: falha na revogação deixa o vínculo no lugar e a repetição (nova lease) conclui; o contrário deixaria sessões vivas sem vínculo para reencontrar. Motivo gravado em `user_sessions.revoked_reason`: `vinculo-revogado`.
- **`LAST_ADMIN_PROTECTED` em R16**: só barra quando o alvo é `org_admin` ativo SEM senha local (perde a única entrada) e não há OUTRO `org_admin` ativo com vínculo ativo ou senha local. "Consegue entrar" (doc 03 §6) foi lido como "vínculo ativo ou `password_hash` presente".
- **R18 não leva a chave `jwks-changed:<fingerprint>:cmcrm`**: ela é da fila do CMIaM e, pelo contrato do SDK, não viaja no pedido. A repetição do mesmo aviso é absorvida pela janela de 10 s do `NoticeHandler` (uma por organização, em memória do processo) e responde o mesmo `{outcome:"accepted"}`.
- **R15 repetido com o mesmo trio sob OUTRA chave** devolve `outcome:"unchanged"` com os dados existentes, em vez de `ACCOUNT_LINK_CONFLICT`: o conflito é de id que colide com OUTRO registro (doc 03 §8). O tipo do cliente do CMIaM declara só `created`, mas o cliente confere apenas as chaves do resultado.
- **Erros de estado não prendem a chave**: todos os erros de negócio de R15/R16 são `storable=false`; só pedido inválido (esquema) fica preso à chave, como no doc 03 §5.

## 19/11/2026 — Porta de máquina do CMIaM: lacunas do M2-2 fechadas (CMIaM F3, M2-4)

**Decisões do master (19/11/2026, contrato M2-4).**

- **`TENANT_MISMATCH` (403), migration `0127`.** `cmiam_machine_key_owner(kid)` é `SECURITY DEFINER` estreita: recebe o `kid` e devolve até duas linhas `(organization_id, key_class)` de chaves não revogadas; dono com `BYPASSRLS` (a migration falha se não for), `search_path = pg_catalog, pg_temp`, `EXECUTE` revogado de `PUBLIC` e concedido só a `cmcrm_app`. A API usa o resultado só para abrir `withTenant` na organização indicada e ler a chave pela RLS de sempre; o 403 só sai depois de a assinatura fechar (quem não prova a chave continua em 401). `kid` repetido entre organizações (a PK é `(organization_id, kid)`) é ambíguo e dá 401: a API não escolhe dono ao acaso.
- **Limites (doc 03 §3).** `CmiamMachineLimits` liga `limitByIp` (passo 1), `limitByKid` (passo 9) e `maxBodyBytes` (passo 1) do SDK. IP: `CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE` (300); `kid`: `CMIAM_MACHINE_KID_RATE_LIMIT_PER_MINUTE` (300, balde por `kid` e rota, então cada rota tem teto próprio); corpo: `CMIAM_MACHINE_MAX_BODY_BYTES` (1 MiB). Janela fixa de 60 s, em memória, por processo. O `GlobalRateLimitGuard` segue limitando o IP da rota com o mesmo teto (não foi tocado); o 429 dele já sai no envelope do contrato.
- **Alerta de R15 e R16.** O CMCRM já tem o sino (`notifications`, `NotificationsService.createForOrgAdmins`). R15 que vincula conta ADMINISTRADORA (doc 03 §6: só admin) e todo R16 inserem uma `notifications` (`kind = cmiam_acesso_administrativo`, `route = /admin/users`, `source_table = iam_account_link`, `source_id` = vínculo) para cada `org_admin` ativo, DENTRO da transação do negócio, sem nome nem e-mail. Replay idempotente não repete. Não há coluna de severidade em `notifications`; a trilha com ator continua em `audit_log`.
- **R18 sem `idempotency_key`** está certo (doc 03 linha 266 isenta R14 e R18). **Trava do último administrador** (vínculo ativo ou senha local) fica como estava.

## 19/11/2026 — Saída global do login único (CMIaM F3, M3-2)

**Decisão (master, 19/11/2026; contrato M3-2).** Migration `0126` (`iam_ended_sid`, `iam_logout_outbox`) e as rotas `logout` e `backchannel-logout`, sem verificador próprio: `BackchannelLogoutHandler`, `validateLogoutToken`, `OidcClient.endSession` e `pinnedFetch` do `@cmiam/product-sdk`.

- **Sessão local primeiro, rede depois.** A fila é gravada DEPOIS da revogação local; a resposta não espera o CMIaM. Provado com o CMIaM parado (204 imediato, reenvio quando volta) e com o CMIaM de teste conferindo, ao receber, que a sessão já estava revogada.
- **Uma linha por `sid` central** (`unique (organization_id, cmiam_sid)`), não por sessão local: duas abas do mesmo login não mandam dois avisos. O `logout` também derruba as outras sessões locais do mesmo `sid` (D-3).
- **Drenador no próprio processo, não no Temporal**: `setInterval` de 30 s com reserva por `for update skip locked`; funciona com mais de uma réplica. Custo: uma policy `select` de scheduler e uma entrada na allowlist do `withScheduler` (só `organization_id`).
- **JSON no `backchannel-logout` é 415**, não os 400 do SDK/OIDC BCL §2.8 (contrato do master); o SDK devolve `unsupported_media_type` com 400 e o produto o mapeia. Recusa na borda (hook `onRequest`), antes de qualquer parse.
- **Repetição do mesmo token** é recusada como `invalid_logout_token` (a regra do `jti` do SDK, em memória do processo), não `logout_replayed`; como `onLogout` é idempotente, um token NOVO para o mesmo `sid` devolve 200 sem duplicar.
- **Organização do `iam_ended_sid`** = `CMIAM_BOUND_ORG`: o token de saída não traz organização.
- **Fora:** `iam_jwks_cache` e o `callback` (M3-1), a conferência de `iam_ended_sid` no `callback`, a retenção do `jti` em banco.


## 19/11/2026 — Login único: `start` e `callback` (CMIaM F3, M3-1)

**Decisão (master, contrato M3-1).** O CMCRM passa a aceitar a prova de identidade do CMIaM em `GET /auth/cmiam/start` e `POST /auth/cmiam/callback`, sem verificador próprio: tudo que é V1–V19, JWKS, asserção `private_key_jwt` e canal fixado vem do `@cmiam/product-sdk`.

- **`start` é GET** (o contrato do front, M2-3, e não o POST do doc 01 §3.2) e responde `{mode, url}`. Sem `return_to` do front; se vier, só como caminho relativo.
- **Cookie `__Host-cmiam_tx` à mão**, sem dependência nova (análise B item 8). Strict, porque a ida e a volta do callback são do mesmo site.
- **Consumo da transação sem queimar a do dono.** `delete ... returning` só com o cookie certo; quando não acha, uma leitura separada escolhe `browser_mismatch` ou `invalid_state`. Quem viu o `state` sem ter o cookie não derruba o login de outra pessoa.
- **Pino SPKI em base64 padrão é convertido.** A borda de dev e o `openssl` imprimem com `=`; o SDK só aceita base64url sem preenchimento. A conversão mora na leitura da configuração, para o operador copiar o valor como está.
- **Estado da ligação por provider.** `iam_link_state` e a máquina de estados são da contingência (bloco C, fora do corte). O `start` já devolve `contingency` e `unavailable` quando o provider disser; o padrão é "sempre disponível".
- **V18 neutra.** Sem MFA local, o SDK não recebe `localMfaActive`. Se o CMCRM ganhar MFA, basta passar o gancho.
- **`iam_ended_sid` tolerante.** A tabela é da M3-2 (`0126`); a consulta do callback trata `undefined_table` como "nenhum sid encerrado" e qualquer outro erro sobe (falha fechada).
- **Mestre pela janela de emergência.** A sessão local aberta com a senha dentro da janela expira no fim dela; a renovação de sessão local de mestre gerido só vale com a janela aberta e nunca passa do fim dela. Efeito colateral aceito: sessão local ANTIGA de mestre que depois vira gerido cai na próxima renovação. O access token (5–60 min, padrão 15) emitido antes do fim da janela ainda vale até vencer.
- **`lerEstadoDeContaGerida`** ganhou `janelaAte` e `mestre` (só campos novos; os dois chamadores antigos não mudam).

## 19/11/2026 — Verificador de contingência: R17 e login pelo formulário local (CMIaM F3, C-2a)

**Decisão (master, 19/11/2026; contrato C-2a).** O login de contingência usa o FORMULÁRIO LOCAL que já existe; nenhuma tela nova. Com o vínculo em estado que permite o verificador (doc 02 §3.3), o servidor confere o verificador R17 da conta gerida em vez de recusar. Migration `0129`.

- **O estado entra por uma interface injetável (`CMIAM_CONTINGENCY_GATE`).** A máquina de estados, a sonda e o livro de recusas são da C-1; o verificador só pergunta `verifierOpen`, `refusalActive` e `registerLogin`. O padrão (`ContingenciaFechada`) NUNCA abre e trata toda conta como recusada: sem a C-1 ligada o login se comporta exatamente como antes (provado: conta gerida recusada com o corpo de uma senha errada). A C-1 só troca o provider.
- **Uma frase só.** Toda falha (senha errada, conta inativa, recusada, material ausente/vencido/epoch velho, MFA exigida, pepper desconhecido, e-mail inexistente com o verificador aberto) devolve o 401 "e-mail ou senha inválidos" do login local, não a frase do doc 02 §4 ("Não foi possível entrar..."): uma frase diferente apenas para contas geridas em contingência enumeraria quais e-mails são geridos. Se o dono quiser a frase do documento, é trocar o texto do login inteiro.
- **Fila cheia é 429 e não conta como falha** da pessoa (não alimenta o atraso nem o alerta global).
- **`mfa_required` recusa** enquanto os códigos de contingência (F4) não existirem: abrir sem o segundo fator seria pior que recusar.
- **Limites no Postgres, em tabela sem RLS** (`iam_contingency_limit`): o identificador é resolvido antes da organização; a chave é HMAC do e-mail (nunca o e-mail). O e-mail inexistente só é contado quando `CMIAM_BOUND_ORG` liga a instalação a uma organização com o verificador aberto.
- **`refresh()`**: sessão de contingência não alonga e só renova com o verificador aberto (`RECOVERING` em diante exige login normal, doc 02 §11).

## 19/11/2026 — Contingência, parte 1: sonda, estado e feed dentro da API (CMIaM F3, C-1)

**Decisão (master, 19/11/2026; contrato C-1).** O CMCRM mantém o estado da ligação com o CMIaM (`iam_link_state`, `iam_availability_evidence`, `iam_refusal_ledger`, migration `0128`), o `start` passa a ler o estado real e o gate do verificador da C-2a (`CMIAM_CONTINGENCY_GATE`) passa a ser o `ContingenciaPelaLigacao`, que lê `iam_link_state` e `iam_refusal_ledger`. O formulário local continua sendo o único formulário.

- **Dentro da API, com trava de sessão no Postgres.** O doc 02 §3.3 manda o laço no processo da API (o CMCRM não tem agendador na API e a contingência não pode depender do Temporal). `pg_try_advisory_lock` numa conexão dedicada garante um único executor entre réplicas; quem perde a trava pula a volta. `sondar()` e `drenar()` são públicos e recebem o relógio, para o teste dirigir "12 falhas e 120 s" sem esperar.
- **A máquina de estados é a do SDK.** `reduce`/`applyLinkEvent`/`runReconciliation` do `@cmiam/product-sdk`; o produto só grava (`PgLinkStateStore`) e executa os efeitos. `reconcile([])` é obrigatório do produto: o sondador sempre roda `runReconciliation` em `RECOVERING`, e a fonte de itens é um provider (`CMIAM_RECONCILIATION_SOURCE`, vazio até C-2/F4).
- **Evidência só na mudança de estado.** A sonda a cada 10 s que não muda o estado atualiza `last_probe_*` e nada mais; senão seriam 8.640 linhas por dia.
- **Falha fechada no feed.** Página que não aplica não avança o cursor; evento de revogação nunca é pulado. Evento de outro produto, de conta sem vínculo ou de tipo desconhecido é ignorado e o cursor anda.
- **`cmcrm_iam_admin` ganha `insert` em `notifications`** (e só isso fora das três tabelas novas) para o alerta crítico da declaração manual; o comando não lê nem apaga o livro de recusas além de `select`.
- **Auditoria `auth.cmiam.*` em `audit_log`** com limite de 30 linhas por minuto nos eventos que um desconhecido provoca; auditar nunca muda o desfecho (falha vai ao log com o nome do erro).
- **O gate real mora no módulo da C-2a e o sondador num módulo à parte (`CmiamLinkModule`).** O `AuthModule` importa o `CmiamContingencyModule`; o sondador precisa do `AuthModule`; juntar os dois seria um ciclo. A recusa durável vigente é a linha do livro sem `cleared_at` cuja `identity_epoch` ainda não foi superada por `last_known_epoch` (prova válida posterior, doc 02 §5). `registerLogin` grava a evidência (`iam_availability_evidence`, `reason='contingency_login'`); o `iam_contingency_event` é da F4.
- **Fora:** códigos `CRM-`, liberação temporária, sessão limitada, itens de reconciliação (F4), webhook `CMIAM_ALERT_WEBHOOK_URL`.

## 19/11/2026 — Reconciliação P06 e `iam_contingency_event` (CMIaM F3, C-3)

**Decisão (master, 19/11/2026; contrato C-3).** Um `iam_contingency_event` por login pelo verificador, gravado na transação da evidência; a fonte de P06 troca o provider vazio de C-1 (`CMIAM_RECONCILIATION_SOURCE`) por `CmiamReconciliationService`.

- **Chave de idempotência determinística, com `retry_count`.** O CMIaM guarda a resposta por chave (`runIdempotent`): chave aleatória por tentativa duplicaria o envio depois de uma queda; chave fixa devolveria `retry` para sempre. Hash do conjunto + `retry_count` resolve os dois.
- **`revoke_session` age por `contingency_event_id`**, não por pessoa: só a sessão limitada daquele login (e as renovadas) cai; a recusa da pessoa tem o seu caminho (feed P05). Revoga ANTES de marcar: se cair no meio, o reenvio repete a mesma resposta e revoga de novo (idempotente).
- **`rejected` conta como confirmado** (como no SDK) para o estado não ficar preso; o registro local fica e o sino alerta.
- **`SERVICE_REFUSED` também reconcilia** (doc 02 §12: P06 permitida com a licença suspensa); o estado não muda por isso.
- **Alerta de 24 h roda a cada volta da sonda, em qualquer estado**, porque a contingência pode passar de um dia antes de existir `RECOVERING`. Um alerta por evento (`alerted_at`).

## 19/11/2026 — Correções da revisão de segurança do login e da contingência (CMIaM F3, migration 0131)

**Decisão (master, 19/11/2026; revisão sobre `401e7ce8`, nenhum crítico ou alto).** Cinco médios e quatro baixos corrigidos, cada um com teste que falha no código anterior.
- **Refresh x back-channel.** O `refresh` roda inteiro numa transação com o tenant: o `update ... where revoked_at is null` agora confere `returning` (zero linhas = 401, sem sessão nova) e consulta `iam_ended_sid` pelo `cmiam_sid` antes de inserir (encerrado = 401, a transação não grava). `revogarPorCmiamSid(organizationId, sid)` ganhou o filtro de organização e repete a passada até vir vazia (no máximo 3): um refresh em curso trava a linha antiga e insere a nova depois do snapshot da consulta; sem a segunda passada a sessão nova escapava.
- **Sessões anteriores ao modo gerido.** `set-mode managed` e R15 revogam as sessões locais (sem `cmiam_sid`, sem `auth_method`) das contas com vínculo ativo, motivo `anterior-ao-modo-gerido`; o mestre fica só com a janela de emergência aberta. `bootstrap-link` NÃO revoga: só roda em `preparing`, onde a conta ainda é local; ela cai no `set-mode managed`. Para o comando (papel `cmcrm_iam_admin`) fazer isso, a 0131 concede SÓ `select` em cinco colunas e `update (revoked_at, revoked_reason)` de `user_sessions`, nunca `refresh_token_hash`.
- **Oráculo de tempo e de 429.** Com o verificador aberto, e-mail inexistente, conta local e conta gerida sem material fazem a MESMA coisa: uma contagem de IP, a mesma espera por par e o mesmo custo (um scrypt falso de `comparePasswords(senha, null)`; o `sleep` de 300 ms e `CMIAM_CONTINGENCY_NEGATIVE_DELAY_MS` saíram). `AuthService.login` abre UMA tentativa por requisição (`CmiamContingencyService.abrir`), sempre incluindo a organização ligada.
- **Espera por identificador.** O contador por identificador puro deixava qualquer IP atrasar o login de outra pessoa e rebaixar o limiar da organização. Agora a falha conta pelo PAR (identificador, IP) (`identifier_ip`); a partir do limiar o par fica em espera de 1 s a 30 s (`blocked_until`) e a tentativa que chega antes recebe 429 na hora com `Retry-After`, sem `sleep` e sem scrypt. O teto global do doc 02 §6 segue (acima de 100 falhas: alerta e limiar 3). O filtro global de exceções passa a emitir `Retry-After` quando o 429 traz `retryAfterSeconds`.
- **`GET /auth/cmiam/start`.** Já tinha o limite por IP do `GlobalRateLimitGuard`, mas por processo e sem auditoria; ganha limite no Postgres (`start_ip`, `CMIAM_START_IP_MAX` por minuto, 60) com 429 + `Retry-After` e auditoria `auth.cmiam.start_rate_limited` amostrada (1ª recusa do IP na janela e cada múltiplo do teto, com `requests_in_window`), ação própria fora do teto de 30/min dos outros eventos sem autenticação.
- **Baixos.** `sidEncerrado` perdeu o fallback `42P01` (falha fechada). O HMAC dos limites usa chave própria, `CMIAM_CONTINGENCY_LIMIT_KEY_FILE` (arquivo 600, 32 bytes), sem fallback para `AUTH_JWT_SECRET` nem string vazia; com `CMIAM_BOUND_ORG` definido a API não sobe sem ela. `revogarPorCmiamSid` filtra por organização. O teste "declara a partir de ANOMALY" passou a ordenar `audit_log` por `created_at desc`.

## 19/11/2026 — Rotas de máquina R07, R02 e R03 (CMIaM F4, C1)

**Decisão (master, 19/11/2026; plano F4, regras 3, 4 e 6).** O lado receptor das três rotas entra em `cmiam-machine-routes.service.ts`, no padrão de R15/R16 (idempotência, fencing na transação, auditoria `actor_service='cmiam'`). `users-teams.service.ts` não foi tocado: o caminho local de convite fica igual.
- **R07 reusa `revogarSessoesDoUsuario`**, dentro da transação do negócio e antes da auditoria (como R16). Janela ≤ 5 s com vários processos é a já declarada no doc 03.
- **R02 é método novo, não `inviteUser`**: `ativo`, `member`, sem senha, `must_change_password=false`. O e-mail passa a ser guardado em minúsculas porque o login procura por `lower(email)` exato; o conflito é por `lower(email)` em todos os tenants e em `platform_operators`, via `AuthService.emailEmUsoNaInstalacao` (só booleano; arquivo já na allowlist de `withAuth`).
- **R03 revoga as sessões DENTRO da transação, por último**: se algo antes falhar nada foi revogado e a repetição refaz tudo; se revogasse depois do commit, uma queda no meio deixaria o e-mail novo gravado e a repetição responderia `unchanged` sem revogar.
- **Reativação**: o filtro de `REACTIVATION_NOT_ALLOWED` roda depois de `USER_TERMINAL` e vale para qualquer pedido com `status`, mesmo se a conta já estiver ativa (conservador). A origem do desligamento local é `deactivated_by_user_id` (o `iam_event_outbox` `local_deactivation` do doc 03 é do P07, ainda não existe).
- **Limites**: sem trava de último administrador (onda 2) e sem limite próprio para R06/R07/R09 (fica nos tetos de 300/min por IP e por `kid`).

## 19/11/2026 — R06 (desligamento com repasse) e R09 (CMIaM F4, C2)

**Decisão (master, 19/11/2026; plano F4, regras 3, 4, 6, 7 e 8; decisões do dono de 19/11).**
- **Commit antes de revogar.** R06 trava, valida, grava `inativo` e só depois do COMMIT revoga as sessões; uma recusa (`LAST_ADMIN_PROTECTED`, autoação) não muda nada, nem as sessões. O mesmo vale para o desligamento local (`deactivateUser`), que antes revogava ANTES da transação e deslogava quem continuava ativo quando a trava recusava. É seguro porque o guard e o `refresh()` recusam conta inativa.
- **Uma só regra de administrador.** `users-teams/last-admin.ts` (trava `hashtext(organization_id)` + contagem de `org_admin` `ativo`) serve ao desligamento local, à troca de papel, à remoção e a R06. `convite-pendente` deixa de contar (também no local), e só o administrador ATIVO sai da contagem. R06 exige ainda que o outro administrador consiga entrar (senha ou vínculo ativo, como R16); no local não, porque quem pede é um administrador logado e diferente do alvo.
- **Repasse ampliado e por tipo**, em `handover-items.ts`, com savepoint por tipo (o repasse local continua tudo ou nada e com as oito colunas de sempre). `crm_owner` e `ai_schedule_owner` entram por decisão do dono (19/11); os agendamentos de IA continuam rodando em nome do desligado até o repasse.
- **Motivo do item parado em tabela própria** (`iam_handover_parked`, migration 0132, só ids e códigos), e os itens lidos AO VIVO das colunas: nada é copiado, então R09 não pode divergir do dado real. A tabela fica fora da exportação de tenant (motivo registrado em `tenant-export.ts`).
- **Conta mestre** também no desligamento local (doc 03: "segue a mesma regra"): é a única mudança de comportamento do local além da contagem de administrador e da ordem commit-revoga.
- **Teto de 30/h contado pela auditoria**, na transação sob a trava, e não por contador em memória: exato com mais de um processo.
- **Fora de R06 por contrato**: `ACTOR_NOT_PRODUCT_ADMIN`; o contrato não o lista para R06 e a barreira real é a proteção do último administrador.

**F4-C2 (R06, R09)**: `test/integration/cmiam-machine-offboard.spec.ts` (12 testes: LAST_ADMIN_PROTECTED mantém as sessões, convite-pendente não conta e a mesma chave passa depois; dois R06 simultâneos sobre os dois últimos administradores deixam um ativo; destino válido move os treze tipos e audita sem dado pessoal; destino inválido → `parked`/`target_invalid` e a repetição move tudo, inclusive `crm_owner` e `ai_schedule_owner`; sem destino e destino sem `business.write`; `transfer_error` pelo savepoint; conta mestre até a troca do titular; recusas na ordem; R09 com cursor; teto com `Retry-After`; desligamento local com o núcleo compartilhado). `cmiam-machine-routes.spec.ts` ajustado (R06 e R09 deixam de ser "rota indisponível"; o teste de `ROUTE_NOT_AVAILABLE` passa a usar R04).

## 19/11/2026 — R04 e R05, ordem única de trava, mestre sem convite pendente (CMIaM F4, C3)
- **`entry_version` mora num módulo só** (`cmiam-integration/cmiam-catalog-entry.ts`): R04/R05 conferem com ele e R10 (C4) emite com ele. R10 ainda não existe, então a forma da entrada (perfil e equipe) ficou definida aqui, a partir do exemplo do doc 03; contagens fora do hash.
- **R04 com equipe**: o doc só exige versão para o perfil. Sem perfil e com equipe, `expected_entry_version` é opcional e vale para a equipe (inclui o gestor). Equipe inativa é recusada só quando a conta passa a ela: reenviar a equipe atual não é atribuir.
- **`ADMIN_SCOPE_REQUIRED` também na retirada**: tirar de uma conta o perfil administrativo por R04 é recusado, não só concedê-lo (doc 03 R04: "concede ou retira").
- **R05 e a trava**: `SELF_ACTION_FORBIDDEN` compara com o `external_id` do vínculo do alvo. Como o autor tem de ser OUTRO administrador ativo com vínculo, `LAST_ADMIN_PROTECTED` não dispara por esse caminho; foi mantido (mesma contagem de R06, com `mustBeAbleToLogIn`) como defesa em profundidade, porque `actor_human` é declarado pelo CMIaM.
- **Deadlock resolvido**: `setUserRole` agora toma a trava do tenant ANTES do `for update` da linha, igual a R06, R16 e ao desligamento. `setMasterEmail` também. Teste: 12 rodadas simultâneas `setUserRole` × R06 sobre o mesmo administrador, sem `40P01`.
- **`POST /users/:id/master` recusa `convite-pendente`** (antes aceitava): quem nunca entrou não conta como administrador.
- **R03/REACTIVATION_NOT_ALLOWED confirmado**: reativação sem `admin_action` + `actor_human` administrador responde `REACTIVATION_NOT_ALLOWED` (403), coberto em `cmiam-machine-users.spec.ts`.

### F4 do CMIaM, C-SEC1 (19/11/2026) — correções da revisão de segurança do C1+C2
- **Achado 1**: R02/R03 conferem o e-mail NA transação (`AuthService.emailEmUsoNaInstalacao(trx, ...)`, GUC `app.is_authenticating` ligada só em volta da consulta) e R07/R03 revogam sessões DEPOIS do commit; antes cada pedido pedia 2ª conexão com a 1ª presa e 10 pedidos simultâneos (pool = 10) travavam a API.
- **Achado 2/4**: R03 (troca de e-mail) e R06 gravam o `replay` (resultado) na auditoria; se a revogação pós-commit falhar, a repetição com a mesma chave devolve o resultado original, refaz só a revogação e não grava 2ª auditoria. O teto de R06 (30/h) conta só desligamentos que mudaram a conta para `inativo` (`account_status = 'inactive'`).
- **Achado 3**: R06 lê o alvo com `FOR UPDATE` (após a trava do tenant). **Achado 5**: a reativação por R03 só alerta "desligada localmente" quando `deactivation_reason` não é um motivo de R06. **Achado 7**: R08 conta `parked_item_count` de conta `inativo` E `removido`, como R09.
- **Achado 6**: migration 0133 cria `users_email_lower_key` (único em `lower(email)`, toda a instalação); `inviteUser` toma a mesma trava `cmiam-email:` (`email-lock.ts`) e consulta na mesma transação do INSERT. Antes: 0 duplicatas no banco de teste e no dev (contagem feita); a migration para com a contagem se houver.
- **Verificação A**: nenhum fluxo grava senha em conta de R02 — não existe "esqueci a senha" nem reenvio de convite; `definirSenha` (caminho único) agora recusa 409 `MANAGED_BY_CMIAM` conta sem hash com vínculo ativo em `preparing`/`managed`. **B**: `business.write` é a capacidade do agendamento de IA (`ai-analysis.controller.ts` POST schedules + `BusinessWriteGuard`; espelhada em `handover-items.ts` `destinationCanCreate`). **C**: token com organização trocada = 403 `TENANT_MISMATCH` em R03, R06, R09, sem efeito no tenant alvo.

## 19/11/2026 — R10 a R13: catálogo de perfis e equipes, SDK 0.2.0 (CMIaM F4, C4)

**Decisão (agent-cmcrm, dentro do contrato do master F4).** (1) `@cmiam/product-sdk` 0.2.0 substitui a 0.1.0 (assinatura Ed25519 e `integrity` conferidos antes do install; o 0.2.0 traz `computeEntryVersion` e os vetores de `entry_version`). A função própria do CMCRM saiu: `cmiam-catalog-entry.ts` só monta a entrada e entrega ao SDK, então R04, R05, R10, R12 e R13 usam exatamente a mesma. (2) `deleteTeam` e R13 **recusam** a exclusão de equipe com `sales_targets` em vez de preservar as metas. Por quê: `sales_targets.team_id` é `ON DELETE CASCADE` (a exclusão apagaria o histórico de metas) e preservar anulando `team_id` não existe: o CHECK `sales_targets_target_ck` exige `user_id` XOR `team_id` e uma meta sem os dois seria lida como meta da organização, isto é, o histórico da equipe viraria meta da empresa inteira. O caminho para "tirar a equipe de uso" é desativá-la. Não houve migration (trocar a FK para `RESTRICT` pode quebrar a exclusão em cascata da organização; a trava `for update` na linha da equipe cobre a meta criada em paralelo). (3) R12 de perfil de sistema é a concessão do D-13: só administrador do CMCRM, auditada, sem mudar `slug` nem `data_scope`. (4) R12 nunca dispara a trava de último administrador no CMCRM (regra 3): administrador é `users.role`, e editar perfil não muda papel. (5) Perfil criado por R11 nasce `own` e o `data_scope` é gravado explicitamente em todo caminho que insere perfil personalizado.

## 19/11/2026 — R19, P07 e exportação do tenant (CMIaM F4, C5)

**Decisão (agent-cmcrm, dentro do contrato do master F4; D-15 e regras 2, 3 e 4).** (1) **Um só núcleo de eliminação**: `eraseUserAccount` (`users-teams/erase-user.ts`) serve a `removeUser` e a R19; apaga o `iam_*` da conta (`iam_account_link`, `iam_contingency_credential`) na mesma transação porque o `ON DELETE CASCADE` não dispara. (2) **Conta mestre recusada** (`MASTER_EMAIL_PROTECTED`) e último administrador (trava do tenant antes da contagem, só `ativo` conta, e na porta de máquina precisa conseguir entrar). (3) **Sessões só depois do commit** também em `removeUser`: era o último caminho que as revogava antes da transação. (4) **Trilha de `users` por titular**: `UserAuditPurger` (`USER_AUDIT_PURGER`) chama o `purgeSubjectAudit` do worker com `entity_id = local_user_id`; roda depois do commit porque as linhas de `audit_log` só existem então, e falhar não desfaz a eliminação (repetir refaz só ela). A fila de privacidade (`PrivacyService`) continua só com `pessoa` e `lead`: `users` não passa por `data_subject_requests`, entra pelo próprio R19 e pela eliminação local. (5) **P07 por outbox transacional** (migration 0134, `iam_event_outbox`): `local_deactivation` e `local_erasure` na mesma transação do efeito (teste de rollback com gatilho que falha no INSERT do evento: o efeito inteiro desfaz). Eliminação local NÃO elimina no outro produto, só avisa (D-15). (6) **A origem do desligamento local sai de `users` e vai para o outbox** (`cleared_at`), porque `reactivateUser` apaga as colunas; o alerta de reativação do R03 (C1) passou a usar esse registro, e a heurística por motivo de R06 deixou de ser usada. (7) **Bloco E**: nenhuma `iam_*` viaja; a nova também fica de fora com motivo; sem `organization_id` nenhuma `iam_*` existe hoje.

**Alternativas recusadas.** Guardar a origem em `users` (coluna nova): mexe numa tabela de ~20 FKs para um dado que só a integração lê. Mandar P07 direto do commit, sem fila: perde o evento com o CMIaM fora do ar. Exportar `iam_account_link`/`iam_refusal_ledger`: um restore ligaria contas a um CMIaM possivelmente diferente.

## 19/11/2026 — Códigos CRM-, liberação temporária e retenção do evento (CMIaM F4, C6)

**Decisão (agent-cmcrm, dentro do contrato do master F4; regras 1, 2 e 9 do architect).** (1) **SDK 0.3.0** vendorizado (assinatura e fingerprint conferidos com o `verify-release.mjs` entregue; o 0.2.0 saiu do `vendor/`); `normalizeContingencyCode`, `codeH`, `isContingencyCodeId` e `constantTimeEqual` vêm dele. (2) **Sem tela e sem rota nova de login**: o segundo fator e o `grant_code` entram por dois campos opcionais do `POST /auth/login` (`codigoContingencia`, `codigoLiberacao`), coerente com a F3 (formulário local). (3) **O `h` de um código depende do `code_id`**, que quem digita não conhece: o produto calcula o MAC de cada código livre da conta (no máximo 20) e compara em tempo constante; o consumo é o `UPDATE ... WHERE code_mac AND used_at IS NULL RETURNING code_id` e o evento nasce na mesma transação. (4) **A liberação é do produto**: `iam_temporary_access` com `code_mac` nulo até a aprovação (CHECK de banco), `grant_code` como HMAC com o mesmo pepper do verificador, validade de 15 min (`CMIAM_CONTINGENCY_GRANT_MINUTES`) que vale também para a pendência; sessão `cmiam_grant` de 1 h SEM renovação. (5) **`no_credential` para `org_admin` é proibido**: quem libera é sempre `org_admin` (o topo), então o alvo administrador tem permissão igual e só recebe `mfa_waiver`. (6) **Retenção**: `reconciled_at` é o `confirmed_at` do plano (já nasce junto com `reconcile_outcome` e nunca com `retry`); apaga 90 dias depois, idade fixa no código, lote de 500, role `cmcrm_retention` com select/delete e política por organização; pendente nunca apaga por idade. (7) **Invalidação num só lugar** (`invalidarAcessoDeContingencia`): R06 revoga liberações e apaga códigos; R19 e `eraseUserAccount` apagam ambos (o `reason` é texto livre e pode citar a pessoa); o retorno ao normal expira liberações e derruba as sessões `cmiam_grant` por `ReconciliationSource.encerrarLiberacoes`.

**Alternativas recusadas.** Rota nova `/auth/cmiam/contingency/mfa` com desafio: a F3 decidiu pelo formulário local e o plano proíbe tela. Guardar o código para comparar: o produto só pode ter o HMAC. Apagar o evento pendente por idade: o evento é a única prova do login até o CMIaM confirmar.

## 20/11/2026 — SEC-2: sessão de liberação reduzida e seis correções (CMIaM F4)

**Decisão (agent-cmcrm, dentro do contrato do master F4; achados de `cmcrm-achados-2.md`).** (1) **Alto**: a sessão `cmiam_grant` (doc 02 §9) deixa de ter poder de administrador pleno. `GrantSessionBlockGuard` (`cmiam-contingency/grant-session-block.guard.ts`, depois de `JwtAuthGuard` e `OrgAdminGuard`) nega com 403 `GRANT_SESSION_RESTRICTED`, lendo `user_sessions.auth_method` pelo `sid`, as 15 rotas de usuário (`invite`, `assignment`, `role`, `master`, `deactivate`, `reactivate`, `remove`, `redefinir-senha`), equipe (`POST`, `PATCH`, `PATCH active`, `DELETE`) e perfil (`POST`, `PATCH`, `DELETE`); `grants` e `grants/{id}/approve` já recusavam (`GRANT_SESSION_CANNOT_GRANT`). Falha fechado (sem `sid`, sessão ilegível: negado). Não há rota de sessão que edite a ligação com o CMIaM (comando local e API de máquina). A sessão de contingência (`cmiam_contingency`) e a comum NÃO mudam: o guard só olha `cmiam_grant`. (2) **R05** `is_admin=false` sem perfil novo recusa com `ASSIGNMENT_INVALID` se o perfil atual é administrativo (`hasCapability` avalia o perfil também para `member`). (3) **CI** confere o tarball 0.3.0 com o `integrity` do lock; o lock deixou de dizer `version: 0.2.0` para o arquivo 0.3.0. (4) **R12** retirar capacidade administrativa de perfil também exige administrador. (5) **R19** é eliminação completa: a purga casa também por `changes->>'local_user_id'` e `changes->>'external_id'` e pelo `account_link_id` que saiu (`eraseUserAccount` o devolve); só a auditoria do próprio R19 fica (prova a operação, só ids); `user_sessions.ip`/`user_agent` da conta são anulados (a linha fica: o cache de revogação do guard a consulta). A purga roda no WORKER (`cmcrm_retention`): o worker precisa estar no mesmo SHA. (6) **R06** `master_retained` também invalida códigos CRM- e liberações.

**Alternativas recusadas.** Negar `cmiam_grant` dentro de `OrgAdminGuard`: cortaria também billing, IA e política de senha, fora do que o doc 02 §9 pede. Apagar as `user_sessions` na eliminação: tira a linha que o cache de revogação consulta e deixa o access token vivo até o TTL.

## 20/11/2026 — CMIaM F4, C7: autor da liberação local é o usuário do SO

**Decisão (agent-cmcrm, doc 02 §3.4 e §9, D-4).** `cmiam-contingency grant` grava a liberação sem administrador: `iam_temporary_access.granted_by_local_user_id` passa a aceitar nulo e nasce `granted_by_os_operator`, com CHECK `iam_temporary_access_author_check` (exatamente um dos dois). Migration 0136, que também dá a `cmcrm_iam_admin` SELECT e INSERT em `iam_temporary_access` e `iam_contingency_event`. O comando não dispensa as condições 1, 5 e 6; o acesso ao servidor substitui a segunda aprovação.

**Alternativas recusadas.** Gravar um administrador qualquer como autor: falsifica a trilha. Criar rota HTTP para o caso: o doc 02 manda procedimento local e a rota exige sessão de administrador, que é justamente o que falta em D-4.

## F5-R20 — rota de máquina "Carga por conta" e SDK 0.4.0 (23/11/2026)

**Decisão (dono, 23/11/2026, f5-ficha-carteira-demandas, via agent-master).** O CMCRM expõe R20 para a Ficha da pessoa no CMIaM mostrar Carteira/Demandas de pessoa ativa. Só contagens por tipo, com o MESMO critério de R06/R08/R09 (`DEFS` em `handover-items.ts`); R08 passou a somar o resultado de `countHandoverItemsByTypeForUsers`, sem mudar comportamento. SDK `@cmiam/product-sdk` 0.3.0 → 0.4.0 (assinatura Ed25519 e fingerprint conferidos; tarball sha256 `dc1eda4a…564ef0`), `ci.yml` e lock atualizados. Sem migration e sem índice novo; avaliar índice quando uma organização tiver tabelas grandes (ver `04-INTEGRACOES.md`). Alternativas recusadas: campo novo no R08 (acopla exibição à fonte do desligamento) e R09 por conta ativa (expõe `item_id`).

## F5-IDX-CRM — índices de responsável dos itens de repasse (23/11/2026)

**Decisão (dono, 23/11/2026, f5-indices-r20-cmcrm, via agent-master).** A revisão de segurança da F5-R20 achou (baixo) que 10 dos 13 tipos de `DEFS` não tinham índice na coluna do responsável, e cada página do R20 (até 500 contas) varre a tabela por tipo. Migration 0137 (expand puro, só `create index if not exists`): `(organization_id, <responsável>)` em `companies`, `people`, `opportunities` (dono e pré-vendas), `leads`, `teams`, `proposals`, `economic_groups`, `presales_demand_project_state` (`owner_crm_user_id`, `text`) e `ai_analysis_schedules`. O predicado real é org + responsável (RLS `organization_id = current_org_id()`); nenhum dos 10 tem `extraWhere`. Já tinham: `tasks`, `communications`, `presales_demand_cancellations`. Os `*_sem_dono_idx` (`IS NULL`) não servem. Ajuste de consulta sem mudar resultado: `countHandoverItemsByTypeForUsers` filtrava `coluna::text in (...)`, e o cast impede o índice (o plano cai em outro índice da tabela); agora é `coluna in (...)`, e o literal sem tipo assume uuid (ou `text` em `crm_owner`). R08, R09 e R20 não mudam de comportamento. Alternativa recusada: índice de expressão `(coluna::text)`, que serviria só a R20 e não a R06/R09 (`coluna = id`).

## F7-C06 — contingência do CMCRM fica em passo único (24/11/2026)

**Decisão (architect, aceita pelo agent-master, F7-ESPEC §5.7).** O login de contingência do CMCRM mantém o passo único (senha + código no mesmo `POST /auth/login`); vira variante registrada no doc 02 §4 do CMIaM. Não se cria desafio nem `/contingency/mfa`; V18 é n/a (sem MFA local) e o CMCRM fica no SDK 0.4.0. Os cinco critérios obrigatórios foram conferidos e dois deles corrigidos: código ausente e `grant_code` inválido sozinho saíam por caminho mais barato que uma senha errada (agora pagam o mesmo scrypt), e a tela de contingência não tinha campo de código (agora tem).

**Alternativas recusadas.** Migrar o CMCRM para dois passos: fora da especificação (lista "NÃO fazer"). Dar código de erro próprio `contingency_login_failed` só à contingência: distinguiria a falha da do login local, que o servidor se recusa a distinguir.

## F7-C14 — revisão de segurança do passo único: M2 e B3 (24/11/2026)

**M2 (médio).** Com `mfa_required`, "senha certa + código errado" pagava scrypt + leitura dos códigos livres + até 20 HMACs (e a consulta de liberação, pois a tela manda o mesmo texto em `codigoContingencia` e `codigoLiberacao`); "senha errada" pagava só o scrypt, e a diferença revelava a senha certa pelo relógio. **Decisão:** toda recusa de `CmiamContingencyService.verificar` (conta fora dos status que entram, recusa durável, sem material, sem pepper, `VerifierError`, senha errada) termina em `recusar`, que paga o scrypt do caso e, depois, o MESMO trabalho do segundo fator com `semConsumir` (nada é gasto nem gravado; conta sem verificador usa `externalId` vazio). `grants.consumir` passou a percorrer o mesmo caminho para formato inválido (um `CRM-...` no campo da liberação deixou de sair barato). Prova: contagem de leituras de pepper igual (4) nos cinco casos da tela (antes 1 x 4) e 1º quartil de 15 amostras por caso com razão < 1,25 (medido 1,01 a 1,07). O 1º quartil substitui a mediana porque no host de teste o tempo é bimodal sob carga e a mediana oscilava sem diferença de caso.

**B3 (baixo).** O texto recebido em `codigoContingencia`/`codigoLiberacao` nunca é gravado: o filtro de exceções loga só rota, método e status; `iam_contingency_event`, `audit_log` e `iam_contingency_limit` não têm campo para ele. Teste grava os textos de uma falha e procura nas saídas e nas tabelas.

**Sem diff:** `trustProxy` só confia em `TRUSTED_PROXIES` (`main.ts`, `trusted-proxies.spec.ts`); a 429 do limite é igual para identificador inexistente (`cmiam-contingency-verifier.spec.ts`); consumo concorrente do mesmo `code_id`: uma passa, as outras recebem a mesma 401 (teste concorrente em `cmiam-contingency-codes-grants.spec.ts`).

## F11-C75 — `--chart-5` converge para o verde do CMSaaS (dono, 26/11/2026, f11-d10)

`--chart-5` passa de `#5a7a1a`/`#69970c` para `#168839` (claro) e `#1eb84c` (escuro), os valores medidos no CMSaaS (hsl 138,72%,31% e 138,72%,42%), nos quatro blocos de `production/apps/web/src/tokens.css`. O `DistributionPieChart` escreve a porcentagem dentro da fatia com `fill-surface` (10 px, texto normal, limite 4,5:1). Medido pelo WCAG: claro `#ffffff` sobre `#168839` = 4,55:1; escuro `#16202b` sobre `#1eb84c` = 6,28:1. Os dois passam.

## P7 — Dependabot #196/#197/#198: googleapis 190, OpenTelemetry 0.222, fastify/static 10.1.12 (27/11/2026)

`googleapis` 174 → 190 (com `google-auth-library` 11, `googleapis-common` 9, `gaxios` 8, sem `rimraf`/`glob` 10); `@opentelemetry/auto-instrumentations-node` 0.79 → 0.80 (instrumentation-http 0.222) com `sdk-node` e exporters 0.222.0 e `resources`/`sdk-metrics` 2.11.0; `@fastify/static` ≥ 10.1.12 (glob 14 — o override passou de `>=10.1.2`); eslint 10.15.0, typescript-eslint 8.73.0, eslint-plugin-sonarjs 4.2.2. O CHANGELOG do googleapis 175–190 não lista quebra em `calendar` nem `gmail`; os usos do CMCRM (OAuth2 do usuário, `calendar.events.*`, `gmail.users.*`) compilam e se comportam igual — **zero linha de código alterada**. Prova: smoke contra servidor HTTP local (consent, `getToken`, `refreshAccessToken`, `events.insert`, `delete` engolindo 404/410 e relançando 500 com `response.status`).

Override novo, ESCOPADO ao pai (`@opentelemetry/resource-detector-gcp>gcp-metadata: 9.2.3`): o detector (todas as versões até 0.60) fixa `gcp-metadata` ^8, que fixa `gaxios` 7.1.3 → `rimraf` 5 → `glob` 10.5 / `minimatch` 9.0.9. `gcp-metadata` 9.2 tem a mesma superfície usada pelo detector e usa `gaxios` 8. Remover quando o detector subir para `gcp-metadata` 9.

Resto: `minimatch` 10.2.6 só via `eslint-plugin-sonarjs` 4.2.2 (devDependency); a 4.2.3 (`minimatch` ^11) tem menos de 7 dias e o `minimumReleaseAge` a barra até 02/12/2026 — a guarda não foi afrouxada.

## S1 — três achados de segurança da revisão d02eb639 (27/11/2026)

1. **Webhook Pub/Sub (`integrations-webhook.controller.ts`)**: o `JSON.parse` do `message.data` agora está em `try/catch`. Corpo malformado (ou JSON `null`/sem `emailAddress` string) responde **200**, loga só o `messageId` (nunca o conteúdo) e não toca o banco — o Pub/Sub reentrega toda resposta não-2xx, então o 500 antigo virava reentrega sem fim.
2. **Mesma conta Google em duas organizações — NÃO é possível, nada mudou.** Migration `0009_integrations.ts` cria o índice único parcial `integration_connections_provider_email_idx (provider, account_email) WHERE account_email IS NOT NULL`; nenhuma migration posterior o remove. Com ele, `executeTakeFirst` por `account_email` nunca descarta linha. (Também há `(organization_id, provider)` único: uma conexão por provider por org.)
3. **Licença do CMSaaS — anti-replay (`infra/temporal/src/platform/license-replay.ts`, `runCmsaasHeartbeat`)**: nenhum outro ponto conferia `issued_at`; `valid_until` só era usado para derivar "expired". Agora, com a assinatura válida, a licença cujo `issued_at` é **estritamente anterior** ao gravado em `platform_installation_status.license_issued_at` é recusada: log `replay suspected`, o estado gravado fica intacto (o patch só registra `last_heartbeat_ok`; nenhum campo de licença, nem os `?? null`, é tocado) e `licenseVerified` do resultado sai `false`. Primeiro boot (nada gravado) e renovação (mais novo) passam; `issued_at` **igual** também passa (mesma licença reemitida, idempotente — decisão para não travar a renovação caso o CMSaaS repita o `issued_at`). `issued_at` ilegível com licença gravada é recusado.

Auditoria de dependências (`pnpm audit`): runtime 0; dev 1 moderate (minimatch 10.2.6 via eslint-plugin-sonarjs, já registrado em P7). Sem correção neste contrato.

### Limpeza do repositório (27/11/2026, S2)

`f4-senha-do-master.ts` deixou de imprimir a senha sorteada: grava em arquivo 600 (diretório 700 em `tmpdir`) e imprime só o caminho. Saíram, por não terem nenhuma referência no repositório (o histórico do git preserva o conteúdo): `apps/api/scripts/{cdc16-f3-publicacao,cdc16-f7-prova,conferir-endpoint-system-health-20261022}.ts`, `infra/data-cleanup/2026-08-22-saneamento-producao/` e `infra/temporal/scripts/cdc16-f{6,7}-limpar.{sh,sql}`. Ficaram os que alguma doc, teste ou script cita. `apps/api/scripts/README.md` lista o propósito de cada script operacional.

## Aviso "Limite de 300 páginas por documento" nos uploads que vão para a IA (28/11/2026)

Ordem do dono (28/11): toda tela que envia documento para a IA avisa o limite de 300 páginas. **Só texto — nenhum bloqueio, validação ou mudança de comportamento.** Entra pela prop `hint` do `FileDropzone` (o mesmo `<p>` de dica que a tela já usa), só nos pontos de uso de IA: `pages/documents/DocumentsPanel.tsx` (edital/documentos da empresa e da oportunidade → `documentProcessingWorkflow`: embeddings + `sistema:enriquecimento-edital`/`sistema:ficha-presales`) e `shared/CnpjEnrichmentField.tsx` (cartão CNPJ → `sistema:ocr-cnpj`; usado em `CreateCompanyDialog` e `OrganizationStepPage`). Ficam sem o aviso: import de CSV de empresas, anexo da mensagem ao Pré-vendas, e o áudio de reunião/nota de voz (transcrição — não é documento paginado). Teste: `pages/documents/limite-paginas.test.tsx`.

## AUD-CMCRM-001 — o cache de revogação de sessão deixa de crescer sem limite (28/11/2026)

**Defeito (baixa).** `SessionRevocationCache` guardava cada `sid` (válido ou revogado) até o processo reiniciar: crescimento sem limite com a rotação de refresh e o logout.

**Decisão.** Mesma regra de negócio, memória limitada. (1) Revogada sai só depois de `AUTH_ACCESS_TOKEN_TTL_MINUTES` (a validade real, já grampeada em 5–60 min por `SessionTokenService`) mais 60 s de folga, contados da revogação: aí o JWT cai por `exp` antes de chegar ao guard. `revoked_at` nunca volta a ser nulo (só há `set revoked_at = <data>` no código; nenhuma escrita de nulo). Expulsa, a revogada volta a ser decidida pela consulta a `user_sessions`, que a recusa. (2) Teto de 10 000 entradas (~1 MB; as válidas vivem 5 s, então só um pico de >10 mil sessões distintas em 5 s o alcança): a varredura expulsa primeiro as VÁLIDAS mais antigas e nunca uma revogada dentro do prazo; se só sobrarem revogadas dentro do prazo, o Map passa do teto (limite natural: revogações por validade do token). (3) A varredura roda na escrita, amortizada (a cada 256 escritas ou 60 s), então recolhe o `sid` que nunca mais é lido; sem timer, nada a segurar com `unref()`. (4) Válidas seguem com 5 s. `estaRevogado` também apaga a entrada vencida que lê.

**Limitação registrada.** Sob falha do banco, a proteção é a MESMA de antes, não maior: o fail-open do guard (`jwt-auth.guard.ts`, falha na consulta = "não revogado") não mudou. Revogada dentro do prazo segue recusada pelo cache mesmo com o banco fora; depois do prazo o token já está expirado. Sessão revogada que o processo nunca viu (processo reiniciado) segue aceita sob falha do banco até o `exp`, como já era.

**Consumidores mapeados** (todos usam só `estaRevogado`/`lembrarValido`/`marcarRevogado`; a API pública não mudou): `JwtAuthGuard`, `SessaoPendenteGuard`, `AuthService` (logout, rotação, troca de senha, desativação, saída global, revogação por vínculo). O construtor agora recebe `SessionTokenService` (mesmo `AuthModule`).

**Prova.** `test/unit/session-revocation-cache.spec.ts` (7): prazo da revogada, TTL de 5 s, teto expulsa válidas e nunca revogada no prazo, só-revogadas passam do teto, sid nunca mais lido é recolhido, tamanho limitado após 100 mil rotações, revogada expulsa continua recusada pelo banco no `JwtAuthGuard`. Mutante (varredura desligada) derruba 3.

## AUD-CMCRM-002 — o PATCH genérico recusa `ownerUserId` (28/11/2026)

**Defeito.** `PATCH /opportunities/:id` (só `BusinessWriteGuard`) aceitava `ownerUserId` pelo DTO herdado de `CreateOpportunityDto` e o serviço o gravava sem `perfilPodeAtribuir`. Um pré-vendas vinculado trocava o dono por fora da fila, contra a regra vigente (o editor genérico não reatribui; a reatribuição vai pela fila `PATCH /opportunities/sem-dono/:id/dono`).

**Correção.** `opportunities.controller.ts`: o `update` devolve 400 ("a troca de responsável é feita pela fila de atribuição…") quando o corpo traz `ownerUserId` (inclusive `null`). Só a entrada HTTP: `OpportunitiesService.update` não mudou (o lote do `analytics.service.ts` o usa), nem a política global de DTOs, nem o bulk-action `atribuir_responsavel` (pergunta CMCRM-Q3, com o dono).

**Chamadores mapeados.** Web: um só (`OpportunityDetailPage` → `updateOpportunity`, manda `name/origin/value`). E2E e integração mandam `value`, `expectedCloseDate`, `nextAction`. Copiloto, importação, worker e PreSales→CMCRM não passam por esse PATCH (chamadores internos usam o serviço direto). Nenhum chamador legítimo mandava `ownerUserId`.

**Prova.** `test/integration/aud-cmcrm-002-owner-patch.spec.ts` (3): edição permitida (200), `ownerUserId` → 400 com o dono intacto, fila sem dono segue atribuindo.

## 28/11/2026 — artifacts/: saída bruta de scanner fora do índice

**Decisão.** Os 38 arquivos .json/.html/.txt de `artifacts/` (~12 MB: SBOM, trivy, grype, semgrep, zap, k6, lint, knip) saíram do índice (`git rm --cached`) e entraram no `.gitignore`. Seguem no histórico do git e no disco de quem os gerou. Ficam versionados os 8 arquivos autorais (.md e zap.yaml).

**Quem lê.** Nenhum CI, build ou script lê esses arquivos commitados. O `ci.yml` só os cita em comentário. O vitest e o sonar usam `artifacts/test-results/`, gerado em runner. O `.dockerignore` já exclui `artifacts`. O `.gitleaks.toml` e o `.gitleaksignore` só tratam o caminho como allowlist/histórico. Os docs de `docs/engineering-control/` citam os caminhos como evidência, em texto, sem link.

**SDK.** `production/vendor/cmiam/cmiam-product-sdk-0.6.0.tgz` fica (substituído pela 0.8.0 em 23/12/2026): o ci.yml o verifica por assinatura (`verify-release.mjs`) em todo job. O `.sha256` ao lado já existe e confere.

## 28/11/2026 — CI Forgejo: openssl no job `test`, não no `test-temporal`

**Decisão.** Os specs `cmiam-contingency`, `cmiam-contingency-reconcile` e `cmiam-session-exit` (em `production/apps/api/test/integration/`) geram certificado de teste com `/usr/bin/openssl`. Rodam no job `test` (`pnpm --filter api run test:cov`), cuja imagem não traz o binário: falhavam com `spawnSync /usr/bin/openssl ENOENT` (run 3548). O passo `apt-get install openssl` estava no `test-temporal` por engano (commit b4c29751); passou para o `test` e saiu do `test-temporal`, que roda só `infra-temporal` e não chama openssl. O `quality-pr.yml` já tinha o passo.

**Prova.** A execução dos 3 specs dentro do job `test` vem do run no Forgejo, lido pelo agent-infraops; não foi rodada à mão aqui.

## 28/11/2026 — Setup: a etapa "Sistema" não afirma mais verificação (AUD-CMCRM-003)

**Decisão.** A tela de Boas-vindas/Sistema (`apps/web/src/pages/setup/WelcomeStepPage.tsx`) mostrava selos "OK" fixos e o texto "Confirmamos que o ambiente está pronto", sem checagem nenhuma por trás. Os selos e a afirmação saíram; a segunda etapa agora se chama "Próximos passos" e lista só o que o wizard vai pedir (Administrador, Organização, Equipes). Navegação, rota e botão são os mesmos. Não foi criada checagem nem gate de instalação.

**Prova.** `tsc -p tsconfig.app.json`, eslint (0 erros) e `vite build` em `apps/web`; os e2e que passam por `/setup/welcome` só clicam "Começar" e "Continuar", que continuam existindo.

## 28/11/2026 — Dono novo de oportunidade é usuário ATIVO; lote `atribuir_responsavel` exige o perfil da fila (CMCRM-Q2, CMCRM-Q3)

**Decisão do dono (28/11/2026).** Q2: ao CRIAR oportunidade, TROCAR o dono ou ADOTAR da fila, o novo dono tem de ser usuário `ativo` (`convite-pendente`, `inativo` e `removido` não contam — a mesma noção de empresa/pessoa e do repasse da R06). Oportunidade antiga cujo dono foi inativado depois FICA como está: sem reescrita, sem migration, e reenviar o mesmo dono (hoje inativo) no `update` não recusa. Q3: o lote `atribuir_responsavel` (`POST /analytics/bulk-action`) exige o MESMO `perfilPodeAtribuir` da fila: só `org_admin`, `executivo-comercial` e `gestor-comercial`; os demais recebem 403 no lote inteiro. `criar_tarefa` em lote não muda.

**Onde.** `OpportunitiesService`: `create`, `update` (só quando o dono muda) e `assignUnassigned` chamam `assertOwnerAssignable` (`companies/owner-assignable.ts`), a validação única, com a mensagem "o responsável precisa ser um usuário ativo desta organização" (422). Novo `assertViewerPodeAtribuir` reaproveita `perfilPodeAtribuir`; `AnalyticsService.bulkAction` o chama antes de tocar item. Mudança de contrato: adotar da fila com usuário inexistente/de outro tenant passa de 404 para 422. `presalesUserId` segue com `assertUserInOrg` (fora do escopo). O repasse da R06 no desligamento (`assertReassignDestination`, `owner_crm_user_id` junto com a carteira) já exigia destino `ativo` e não foi tocado.

**Prova.** `apps/api/test/integration/a7-owner-ativo-atribuir.spec.ts` (5 testes; vermelho antes: 4 falhas, verde depois); suítes de opportunities/analytics/AUD-CMCRM-002/bulk verdes (11 arquivos, 83 testes).

## 28/11/2026 — quality-pr: SHA exato do evento e SBOM CycloneDX
Os 4 scans (gitleaks, semgrep, trivy-fs, sonar-scan) e o passo do SBOM fazem checkout manual do SHA do evento (`EXPECTED_SHA` = `pull_request.head.sha || github.sha`), imprimem esperado e HEAD e falham se divergirem (AUD-PROC-001); gitleaks busca o historico completo. **Intencao e limite:** o `build-and-test` NAO foi alterado e nao tem `EXPECTED_SHA`: usa o `actions/checkout` padrao, que em `pull_request` pode ser o commit de MERGE da PR. Portanto, em PR, os 4 scans examinam o head da PR e o build-and-test pode examinar o merge: nao se afirma que examinam o mesmo commit (em `push`, `schedule` e `workflow_dispatch` o SHA do evento e o do checkout coincidem). Alinhar o build-and-test seria mudanca separada, nao feita.

**SBOM CycloneDX do trivy (WF-CMCRM-002).** Passo proprio; antes so ele nao era gerado. A prova e: arquivo nao vazio e presenca do marcador `"bomFormat": "CycloneDX"`. NAO e validacao de esquema CycloneDX. **Retencao: o arquivo NAO e retido.** `sbom/cmcrm-fs-<sha>.cdx.json` fica no workspace do container do job, descartado ao fim dele; nao ha passo de upload e o log traz so nome e tamanho. Proposta, NAO aplicada: `actions/upload-artifact` do `sbom/` com `retention-days` definido pelo dono; atencao, os artifacts deste Forgejo responderam 500 na Fase 5 (v3 e v4), entao antes e preciso confirmar que o backend de artifacts voltou, ou escolher outro destino (registry/repositorio de artefatos). O cabecalho nao promete mais branch protection: push direto no master e decisao do dono.

## 28/11/2026 — Dono ou gestor NÃO ativo não recebe oportunidade: vai para a fila (AUD-CMCRM-004)

**Decisão do dono (28/11/2026).** Na entrada do PreSales (`POST /external/presales/v1/opportunities`), se o dono da empresa não estiver ativo (inativo, removido ou convite pendente), a oportunidade NASCE SEM DONO (`owner_user_id` NULL) e vai para a fila, como quando a empresa não tem dono; nada é recusado nem perdido. Na varredura de SLA (worker), se o gestor da equipe não estiver ativo, a oportunidade vai para a fila sem dono em vez de ficar com o dono atual. Os seletores de dono só listam usuários `ativo`.

**Onde.** (a) `GET /users?assignable=true` (`UsersTeamsService.listUsers`, opção `assignable`) devolve só `ativo`, mesma projeção mínima; o GET genérico (que também lista `convite-pendente`) e `includeInactive` não mudaram. `UnassignedOpportunitiesPage` e `CreateOpportunityDialog` chamam `listUsers({ assignable: true })`; o filtro `status !== "inativo"` da fila, que era inócuo (a projeção mínima não traz `status`), foi retirado. (b) `runSlaSweep` (`infra/temporal/src/activities.ts`): `teams.manager_user_id` com `users.status <> 'ativo'` grava `owner_user_id` NULL, `sla_events.new_owner_user_id` NULL (detalhe diz "devolvida à fila"), sem notificar o gestor e com log sem dado pessoal; gestor ativo: igual a antes. (c) `PresalesInboundService.criarOportunidade`: a consulta da empresa traz `users.status` do dono; só dono `ativo` é herdado. O 201 mantém os campos (`owner` some e `unassigned: true` quando não herda). Idempotência e replay intocados: a resposta guardada é a mesma de hoje. Empresa e oportunidades antigas não são reescritas.

**Prova.** `a8-aud004-owner-ativo.spec.ts` (9 testes API: seletor, três estados não ativos, ativo, replay com a mesma `Idempotency-Key` cria UMA oportunidade, antigas intocadas, fila visível ao admin), `infra/temporal/test/a8-sla-gestor-ativo.spec.ts` (4) e `users-teams.assignable.test.ts` (3, web). Vermelho antes: 4 falhas na API e 3 no worker; verde depois.

## AUD-CMCRM-005 — 404 `company_not_found` libera a chave de `POST /opportunities` (28/11/2026)

**Problema.** O 404 de empresa inexistente era devolvido (não lançado) depois da reserva e por isso gravado como resposta concluída, sem prazo. Com a chave fixa `opp-<projectId>`, criar a empresa depois não adiantava: o mesmo corpo repetia o 404 e o corpo corrigido dava 409 `idempotency_key_reused`.

**Decisão.** O 404 é pré-condição não atendida e não grava nada: `criarOportunidade` chama `soltarIdempotencia` (a mesma saída do 500). Ficam como estavam: hash do corpo, escopo (organização e rota), a reserva de 90 s e o replay de sucesso. Não se estendeu aos outros erros pós-reserva: `event_out_of_order` tem contrato próprio documentado (03-FLUXOS: reenviar exige chave nova) e `proposal_version_conflict` é determinístico (versão registrada é imutável); companies, project e messages não devolvem erro depois da reserva. Registros antigos não foram apagados.

**Guard e seu limite.** O guard hoje e `response.status === 404`, sem olhar o codigo de erro. No mapa atual, o unico 404 devolvido depois da reserva neste metodo e `company_not_found`, entao o efeito e o pretendido. Isso NAO garante que todo 404 futuro seja sem efeito: se surgir outro ramo de 404 depois da reserva, o guard deve passar a se vincular ao CODIGO de erro (`company_not_found`), nao ao status. Codigo do guard nao alterado nesta entrega.

**Reforco de teste (28/11/2026, Q1b).** `presales-inbound-idempotency.spec.ts`, testes (d) e (d2): cada chamada simultanea e classificada por status e code; (d) aceita so 201 e 409 `idempotency_in_progress`; (d2) aceita so 404 `company_not_found` e 409 `idempotency_in_progress`, exige ao menos um 404 `company_not_found` e termina com zero oportunidades e zero chaves. Rejeicao de promessa ou par fora da lista reprova (provado por mutante). **Corrida da reserva corrigida (AUD-CMCRM-006, 28/11/2026).** `reservarIdempotencia` fazia SELECT e depois INSERT; duas primeiras chamadas simultaneas com a mesma chave estouravam a unique `presales_inbound_idempotency_org_scope_key` (SQLSTATE 23505) e a promessa rejeitava (500 na rota). Opcoes: (a) SAVEPOINT em volta do INSERT, com rollback to savepoint e releitura (3 idas extras por reserva); (b) `INSERT ... ON CONFLICT DO NOTHING RETURNING id` e, sem linha, releitura. Escolhida (b): a reserva roda em `withTenant` (transacao propria, READ COMMITTED) e um 23505 abortaria essa transacao, impedindo a releitura; com DO NOTHING a transacao segue sa, o INSERT concorrente espera o commit do vencedor e a releitura enxerga a linha, caindo nos ramos de replay, `em_execucao` (409 `idempotency_in_progress`) ou `conflito` (409 `idempotency_key_reused`). Releitura vazia (chave solta no meio) repete ate 3 vezes e, esgotadas, devolve `em_execucao`. Escopo tenant+rota, hash do corpo e A9 (404 libera) intactos. Testes: (d) e (d2) sem a tolerancia ao 23505, com 12 chamadas; (f) corpos diferentes simultaneos; (g) tenants diferentes com a mesma chave. Fora do escopo, nao alterado: a reassuncao de reserva abandonada (>90 s) e um UPDATE sem condicao, entao duas chamadas simultaneas sobre a mesma reserva abandonada podem ambas executar.

## Idempotência do DEV: 2 registros 409 `event_out_of_order` ficam preservados (dono, 28/11/2026, 17:00)

**Decisão (dono, 28/11/2026, 17:00, repassada pela sessão AUDITORIA).** Os 2 registros de `presales_inbound_idempotency` do CMCRM DEV (scope `demand_event`, 409, `event_out_of_order`, gravados em 17/11/2026 às 08:21 UTC; só no dev) ficam PRESERVADOS: sem apagar e sem reprocessar. A investigação desse reparo está encerrada e só se reabre com evidência nova. As chaves e os corpos não são reproduzidos aqui.

**Causa.** A recusa veio de um defeito do CMCRM anterior ao commit `3c8330f6` (R1C), que passou a aceitar `reassigned` com a demanda em `in_analysis`, 18 min depois (08:39 UTC do mesmo dia). Os dois eventos chegaram com a demanda em `in_analysis` (não terminal) e seriam aplicados pelo predicado de hoje. O 409 gravado é reproduzido para a mesma chave (doc 03: reenviar exige chave nova), então o repasse nunca foi aplicado.

**Vínculo com a demanda: só inferido.** A linha de idempotência não guarda o corpo da requisição nem o `demand_ref` (só o hash do corpo, não reversível), e a rejeição não grava em `presales_demand_events`. O vínculo vem do formato da chave: o trecho `<prefixo>_<token>` das duas chaves aparece em 39 eventos aceitos de uma só demanda, a candidata `10358bea…`, hoje `completed`/`entregue`, e em nenhuma outra. Não é prova: 24 tokens para 14 demandas, então o token não é garantidamente 1:1.

**Por que não se reprocessa.** (1) A demanda candidata está em estado terminal (`completed`) e recusaria o `reassigned` de novo por fora de ordem; a correção 3c8330f6 só aceita `reassigned` em `in_analysis`. (2) O corpo original não foi guardado, então não há o que reenviar com fidelidade. Depois de 17/11 08:22 UTC não entrou nenhum evento no banco.

**Alternativas recusadas.** Apagar as linhas: perde o registro do que foi recusado e por quê. Reenviar com chave nova: reabriria a demanda terminal com um corpo reconstruído, sem prova do original.

**Fonte.** Análise da AUDITORIA, `/tmp/auditoria/cmcrm-005-medicao.md` (complementos 1 e 2).

## CP1c (29/11/2026) — porta por job na CI; cache por job do trivy NÃO aplicado

**Decisão do dono (sessão AUDITORIA).** `sla-sweep-deleted-opportunity.spec.ts`, o 5º spec com a guarda `:5546/` fixa, lê `CMCRM_TEST_PG_PORT` (fallback 5546) como os outros quatro.

**Cache por job do `trivy-fs`: tentado e revertido.** O plano era montar `trivy-db-cache` somente leitura e rodar `trivy fs --cache-dir` numa cópia de `db/`. O runner `quality` não monta volume nomeado somente leitura: `trivy-db-cache:/dir:ro` vira o diretório literal `/dir:ro`, montado rw (run 3684), e `options: --mount ...,readonly` é ignorado, sem montagem nenhuma (run 3686). O job voltou ao `quality-pr.yml` de afd757b4 (volume rw em `/root/.cache/trivy`). Pendente de decisão do dono.

## CP1d (29/11/2026) — cache por job do trivy-fs, variante volume rw

**Decisão do dono (sessão AUDITORIA, "porta e cache por job"); variante técnica do agent-master.** O volume `trivy-db-cache` segue montado como antes (leitura e escrita, em `/root/.cache/trivy`). Um passo novo copia `db/` (`trivy.db` e `metadata.json`) para `/tmp/trivy-<run_id>-<job>` e os três `trivy fs` rodam com `--cache-dir` nessa cópia e `--skip-db-update`. O `fanal.db` fica no diretório do job; o job não grava no volume compartilhado. Severidades, saídas e o passo de idade do snapshot não mudam.

## F1c (30/11/2026) — quality-pr: M2 isolado e idade do trivy-db fail closed

**Decisão do dono (30/11/2026): "M2 roda isolado, segue bloqueando".** No job `build-and-test` o teste `F7-C14 M2 ... mesmo tempo no formato real da tela` sai da suíte principal (filtro `-t` com lookahead negativo, sem `skip`) e roda num passo próprio, depois da suíte, com um arquivo e um teste, sem paralelismo. Limiar 1,25, timeout e teste não mudam; o passo reprova o job.

**Verde falso do trivy-fs.** `trivy-db-age-check.sh || [ $? -ne 1 ]` só reprovava a saída 1; ferramenta ausente (127) ou erro davam verde. O passo agora reprova script ausente, não executável ou qualquer saída diferente de 0.

## CM2 — o CMCRM não escolhe modelo de IA (30/11/2026, decisão do dono)
"Quem deve definir o modelo é o CMSaaS. Produto não define modelo." Toda chamada de IA do CMCRM leva só
`task_type` (mais o contexto/atribuição de sempre), nunca `provider`/`model`. Saíram: o par openai/gpt-4o-mini
fixo do teste de IA do Billing (`POST /billing/ai-proxy-test`, agora só `prompt` e `taskType` opcional, padrão
`analise-ia`) e o repasse de `organizations.ai_model_overrides` pelo agent-runtime; `PATCH /ai/org-settings` deixa
de aceitar `modelOverrides`. Coluna e migration 0039 ficam (sem uso). Detalhe e risco de rótulo divergente em
`08-PENDENCIAS.md`.

## FLG2 — a API recusa subir com a flag de bootstrap múltiplo em produção (03/12/2026, decisão do dono)
`ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true` com `NODE_ENV=production` derruba a API na partida, na validação do
`ConfigModule` (`assertBootstrapFlagSafe`). Antes só `check-release-env.sh` e o checklist do doc 11 protegiam. Em
desenvolvimento e teste a flag continua valendo. A linha saiu de `apps/api/.env` do dev: e2e que cria várias
organizações contra uma API local precisa exportar a flag no ambiente ao subir a API.

## AUD5 — fechar a auditoria do CMCRM (03/12/2026, decisão do dono, opção "(b)")
Fecha a seção 5 do AUD1: trigger nas tabelas de configuração e credencial que não deixavam rastro, registro explícito do export do tenant, do login local e das ações da plataforma, e log HTTP guardado fora do contêiner. Escolhas: (1) tabelas de volume técnico ou conteúdo de mensagem ficam de fora (lista com motivo em `docs/tecnico/auditoria.md`); (2) `platform_*` não tem `organization_id`, então a trilha é evento explícito no tenant de quem agiu; (3) exportação do tenant só sai depois de o registro gravar; login e refresh nunca caem por falha de auditoria; (4) retenção do log HTTP de 90 dias, porque o repositório não tinha regra. Limite: login com e-mail inexistente não tem organização onde gravar.

## CRM-B — escopo de linhas por perfil (06/12/2026, decisão do dono; entregue 07/12/2026)
(1) O Executivo Comercial e o Visualizador veem e editam só os próprios registros, inclusive empresas e pessoas ("Só vê o seu"). (2) Oportunidade criada sem responsável passa a ter como dono quem criou. Não mudam: org_admin, diretor, gestor (equipe), pré-vendas. Critério da SEGINFO: filtro de dono no servidor em toda rota da entidade, 404 fora do escopo, teste cruzado nos dois sentidos.
Substitui a leitura de 18/11/2026 que mantinha esses perfis com visão ampla (`02-DOMINIO.md` §5-B). Implementação: o ramo por slug deixou de devolver "vê tudo" e cai no predicado de dono; empresas e pessoas ganharam predicado por `owner_user_id`; `row-scope.ts` guarda o conjunto de slugs e a cópia do Temporal (`copilot-scoped-tools.ts`) segue em sincronia. Aprovação de proposta: o gestor direto do solicitante a enxerga mesmo com a oportunidade sem dono (N-CRM-B03).
Resíduos assumidos: vínculos por referência (tarefa/reunião/documento apontando para empresa de outro dono) só validam existência; apagar análise salva e relatório alheio continua permitido ao executivo (`ai-analysis`, `report-definitions`); conta sem dono não abre no detalhe antes da adoção.

## CRM-B2 — resíduos do escopo de linhas (07/12/2026)

O resíduo assumido no CRM-B contrariava a decisão do dono (06/12/2026) e foi fechado: exclusão de análise salva e relatório por Executivo/Visualizador só do próprio (alheio = 404); vínculos de tarefa, reunião, atividade, comunicação e documento com empresa/pessoa só do próprio escopo (a recusa reaproveita `findById` com `viewerEmail`); stakeholder, evento de agenda e objeção de conta seguem o mesmo recorte. Não decidido: conta sem dono continua fechada até ser adotada (levado ao dono). Teste: `executive-row-scope.spec.ts`.

## CRM-E — usuários e perfis (07/12/2026, decisões do dono de 06/12/2026)
1. **O administrador não rebaixa a si mesmo** (A-NEW-02). `assertNotSelf` já valia para desativar e remover; vale também para `POST /users/:id/role` com `member`. A comparação só dispara quando há ator igual ao alvo: `setUserRole` também roda sem ator (testes, CMIaM) e não pode virar fail-closed. Quem quiser abdicar pede a outro administrador.
2. **Faixa de exceção (30% a 50%) sem Diretor** (N-CRM-B02). Mantido por desenho: `assertCanDecideDiscount` exige ser o gestor direto E ter a capacidade, e o produto não tem hierarquia de gestor do gestor (um nível só). O Diretor Comercial só decide essa faixa quando for o gestor direto do vendedor; o administrador cobre os demais casos. Regra "titular de `approvals.decide.exception` decide a faixa sem ser gestor" foi **não adotada**: quebraria o D30 ("sempre o gestor real").
3. **"Sessão encerrada" ao desativar usuário** (A-NEW-04) é por desenho. `deactivateUser` revoga as sessões e o `JwtAuthGuard` confere sessão revogada ANTES do status; o token vivo cai no primeiro ramo. "Acesso desativado" aparece no login e no refresh. A segurança não depende da mensagem. Comportamento aceito; o plano de teste T-CRM-09 deve esperar "sessão encerrada" para o token vivo. Consultar `users.status` antes da revogação mexeria na ordem de um guard global, risco desproporcional ao ganho.
4. **Perfis de sistema são cinco** (S-CRM-12; `02-DOMINIO.md` §5-B). Comentários de código corrigidos. Seed (`SYSTEM_PROFILE_SEEDS`) e migration `0120` batem por leitura (reassign em todo perfil com `business.write`; queue em executivo, gestor e diretor). A conferência de organização migrada contra organização criada pelo bootstrap é de banco, não de código (`select slug, capabilities from permission_profiles where is_system`, só leitura, comparado ao seed por organização) e **continua em aberto**: a identidade deste lead não alcança o banco da demo nem o do dev. Vai ao `agent-master` para execução por quem tem acesso de leitura.

## CRM-E passo 0 — rotas por id fora do recorte e três leituras aguardando decisão (07/12/2026)
Fechado: enriquecimento da empresa (4 rotas), trilha de valor e PreSales por oportunidade ou demanda passam a respeitar o recorte do Executivo e do Visualizador (fora do escopo = 404). Critério da classe: toda rota que lê ou escreve por id de entidade já recortada pelo CRM-B passa pelo mesmo predicado de dono. Ficam de fora, por serem agregados ou configuração e não linha de dono: `GET /value-trail/kpi`, `GET /presales/response-times`, `POST /presales/cancellations/:id/decide` (decisão do líder direto) e `/ai-runs/*` (só gestor e administrador).
**Decidido pelo dono em 07/12/2026 ("Cada um no seu papel")**: as três leituras que ficaram em aberto aqui foram fechadas no CRM-V (seção abaixo). `crm-e-passo0-row-scope.spec.ts` agora afirma o comportamento novo.

## CRM-V — visibilidade de funis, metas e agenda (07/12/2026, decisão do dono, "Cada um no seu papel")
**Decisão.** Funis (`pipelines` e etapas): todos leem, só o Administrador altera. Metas (`sales-targets`): cada Executivo vê a PRÓPRIA; Gestor e Administrador veem TODAS. Agenda (`calendar-events`): só o DONO do evento e os PARTICIPANTES veem. Fora do escopo = 404, igual ao inexistente (como no CRM-B); escrita sem permissão = 403.
- **Funis.** Já era assim: as nove rotas de escrita estão atrás de `OrgAdminGuard` (403) e `GET /pipelines` só exige sessão. Sem mudança de código; a matriz de teste prova todos os perfis nas duas direções.
- **Metas (revisado no mesmo dia).** Letra do dono: "cada executivo vê a própria; gestor e admin veem TODAS". **Interpretação da GERENTE (07/12/2026): o Diretor também vê TODAS** (acima do Gestor); o Pré-vendas segue só a própria. A primeira versão do CRM-V dava a Gestor e Admin só "as de liderança" (`source = 'lider'`): ficavam ocultas a meta pessoal (`source = 'pessoal'`) de outro usuário, e o Gestor e o Diretor não tinham a visão do Admin. Agora Gestor, Diretor e Administrador leem TODAS as metas da organização, de qualquer tipo (liderança ou pessoal) e alvo (organização, equipe, vendedor). Executivo e Visualizador veem só a própria (decisão do dono de 06/12/2026: Executivo e Visualizador veem e editam só os próprios registros); Pré-vendas só a própria. Escrita: quem lê todas mas não é dono não altera meta pessoal alheia (403); quem só vê o próprio recebe 404 em PATCH/DELETE de meta de liderança alheia, da equipe ou da organização e 403 ao cadastrar meta de liderança para outro alvo. **Escrita de quem lê todas (CRM-FIX, 07/12/2026, provada por teste).** A escrita segue a mesma regra dos demais e nunca é mais larga que a leitura. Diretor: meta PESSOAL alheia = 403 em PATCH e DELETE; o que o perfil permite (`sales_targets.write`, migration 0045) segue valendo, então meta de liderança de outro = 200. No V antigo ele lia só a própria e alterava a de liderança de outro com 200; isso não existe mais, porque o que ele altera ele também lê. Gestor: lê todas e recebe 403 ao alterar, apagar ou cadastrar meta, porque o perfil não tem `sales_targets.write`; a decisão do dono fala de VER, e esta não muda. Consequência: o Executivo deixa de ver a meta da organização e da equipe, e o painel comercial dele (`forecast`, que usa `SalesTargetsService.list`) mostra só a meta própria.
- **Agenda.** O modelo não tinha participante (só `calendar_events.owner_user_id`). Migration `0147_calendar_event_attendees`: coluna `attendee_user_ids uuid[]` (índice GIN), preenchida só quando o dono informa `attendeeUserIds` no POST/PATCH (a API recusa id que não é usuário da organização, 400). **A migration não preenche nada:** os eventos anteriores à 0147 ficam com `attendee_user_ids = {}` e o dono NÃO consta como participante deles; ele os vê por `owner_user_id`, então não há efeito e não há backfill. O sync do Google/Microsoft não preenche convidados (lista vazia): evento sincronizado é visto só pelo dono até ele convidar. Ler: `owner_user_id = viewer OR attendee_user_ids @> {viewer}`, para todo perfil, **inclusive o Administrador** (antes ele via a agenda de todos; o texto da decisão não abre exceção). Escrever (PATCH/DELETE): só o dono; participante recebe 403; quem não vê, 404. O Administrador deixa de editar evento alheio, o que também fecha o caminho em que reescrevia a agenda pessoal do dono no Google/Outlook.
- **Por que só o dono escreve na agenda e o Visualizador só lê a própria meta.** (1) Agenda: a decisão do dono de 06/12/2026 ("Executivo e Visualizador veem e editam só os próprios registros") vale para o evento: o participante LÊ (a decisão de 07/12 o inclui) mas não edita o que não é dele (403). Antes do CRM-V nem existia participante, então nenhuma escrita de terceiro é perda. (2) Metas: o Visualizador fica no recorte de 06/12 (só o próprio, sem escrita fora dele), mesmo critério do Executivo; a abertura "todas" é de Gestor, Diretor e Administrador.
- **Defeito achado no caminho.** `PATCH /sales-targets/:id` sem período no corpo comparava `String(Date)` com `String(Date)` e recusava com 400 metas de janeiro a dezembro (ordem alfabética de "Dec" e "Jan"). Passou a usar `toDateOnly`.
- **Consumidores.** Meu Dia, painel comercial e relatórios leem metas por `SalesTargetsService.list` e a agenda por `CalendarEventsService.list`: herdam o recorte. Kanban, integração e IA leem funis sem dono: sem mudança. O worker do Temporal (sync de calendário, retenção, casamento com Read.ai) roda no escopo da organização e não usa o recorte do usuário.
- **Prova.** `apps/api/test/integration/crm-v-visibilidade.spec.ts` (matriz por HTTP, banco descartável), `crm-e-passo0-row-scope.spec.ts` e `calendar-events-idor.spec.ts` ajustados.

## CRM-V, item extra — por que ai-knowledge, ai-memory e automações NÃO levam recorte por dono (07/12/2026, SEGINFO e QUALITY)
Análise de leitura, sem mudança de código. Conclusão: sem vazamento entre donos.
- **Sem coluna de dono.** `ai_knowledge_entries`, `ai_memory_entries` e `automation_rules` guardam só `created_by_user_id` (autoria), nunca o dono do dado; o recorte por dono não tem a que se prender.
- **Rotas administrativas por desenho.** `/ai-knowledge` (todas as rotas) e `/automation-rules` (incluindo `/:id/runs`): só `org_admin`. `/ai-memory`: listagem exige `ai.governance` (Gestor e Administrador), criação e `/:id/archive` só administrador. Executivo e Visualizador recebem 403 (teste).
- **A IA não lê essas tabelas hoje.** `grep` por `ai_memory_entries|ai_knowledge_entries|AiMemoryService|AiKnowledgeService` em `apps`, `infra` e `packages` só acha os próprios módulos, o export/import do tenant e os tipos. `AiAgentsModule` importa os dois módulos, mas nenhum serviço de IA injeta os serviços (nenhuma leitura). Automações executam no Temporal no escopo da organização.
- **Condição futura.** Quando a IA passar a usar memória de oportunidade ou de lead (`scope_type` com `scope_id` de linha), a consulta passa a seguir o recorte da entidade (`row-scope.ts`), e esta decisão é reaberta.
- **Prova.** Bloco "item extra" de `crm-v-visibilidade.spec.ts`.

## D18 — keyset da chave de licença: raiz nova offline, raiz de reserva e chave diária (05/12/2026, decisão do dono)
A chave pública que hoje verifica a licença no build NÃO vira raiz: a privada correspondente está no banco do CMSaaS de Miami desde 17/11 e replicada no treino. Decisões: (1) a raiz é nova, gerada offline, nunca tocou servidor, e entra literal no build; (2) uma segunda raiz, de reserva, também offline, entra desde já, e o produto aceita keyset assinado por qualquer uma das duas; (3) a raiz assina SÓ o keyset, e uma chave DIÁRIA listada no keyset assina licença, comandos, mensagens e envelope offline, cada um com o `kid` dentro do payload; (4) a cerimônia é da Fase 3, com runbook, só o dono assina com uma segunda pessoa testemunhando, e nenhum agente gera nem guarda a privada. Escolhas do CMCRM: o literal antigo continua só como chave legada, para payload sem `kid`, e só até o primeiro keyset ser aplicado; keyset que lista uma raiz como chave de licença é recusado (papéis separados); keyset guardado que não verifica mais contra as raízes do build bloqueia, não volta à chave legada; as raízes nascem vazias no código e nenhuma chave real foi embutida.

## CRM-B3 — registros antigos sem dono vão ao criador, senão ao administrador (07/12/2026, decisão do dono)
**Decisão ("Atribuir ao criador").** Registro antigo sem dono vai ao criador quando ele é conhecido e `ativo` na organização; senão, ao administrador da organização. Migração única, com relatório.
**Regra.** Criador = a coluna de autoria da própria tabela (`created_by_user_id`, em propostas, tarefas e comunicações) ou, na falta dela (empresas, pessoas, leads, oportunidades, grupos econômicos), o ator da linha `insert` mais antiga da própria linha em `audit_log`. Administrador = o `org_admin` `ativo` mais antigo (`created_at`, desempate por `id`). Organização sem administrador ativo e registro sem criador: fica vazio (`sem_destino`), nada é inventado.
**Mapa.** Dono por entidade: `owner_user_id` (empresas, pessoas, leads, oportunidades), `responsible_user_id` (grupos econômicos, propostas), `assignee_user_id` (tarefas, comunicações). Reuniões, documentos e atividades não têm dono: o recorte usa a autoria (`created_by_user_id`, `uploaded_by_user_id`), que não se reescreve; o administrador as vê. `calendar_events.owner_user_id` é `NOT NULL` e `presales_demand_project_state.owner_crm_user_id` é texto do CMPCP: fora. Quem consome o dono: `row-scope.ts` e os predicados de cada serviço, `opportunity-scope.ts`, Meu Dia (`today-overview.service.ts`, fila de contas sem dono), repasse de usuário (`handover-items.ts`), cópia do Temporal (`copilot-scoped-tools.ts`).
**Por que ficam de fora os autores nulos.** Trocar a autoria de uma reunião para o administrador diria que ele a criou. O efeito prático seria nenhum: ninguém além do administrador a vê.
**Prova.** `apps/api/test/migrations/owner-backfill-0146.spec.ts`.


## CRM-G3 — funil, pontuação do lead e download de documento infectado (07/12/2026, decisões do dono de 06/12/2026)
**Funil (S-CRM-07).** Oportunidade ganha ou perdida PODE voltar a uma etapa aberta (pelo Kanban ou por `PATCH /opportunities/:id/stage`): o status volta a `aberta`, o desfecho (`outcome_reason`) é limpo mesmo que o pedido traga um texto, e a linha de `opportunity_stage_history` (etapa terminal -> etapa aberta) é o registro do evento. Mover para a MESMA etapa é sempre recusado (400, "a oportunidade já está nesta etapa"): não grava histórico, não enfileira a automação `mudanca_etapa` e não avisa o PreSales. O aviso ao PreSales de uma reabertura diz que a oportunidade foi reaberta. O motivo antigo da perda não fica em coluna própria: o histórico guarda só as etapas. Sem correção retroativa de oportunidades já reabertas sem motivo.
**Pontuação do lead (S-CRM-06).** A classe "quente" (>= 65) continua inalcançável hoje, POR DESENHO: só a origem do lead é medida (±5), o máximo é 55. O dono manteve corte e pesos; o selo "parcial" da tela já avisa que a nota é parcial. Quem quiser "quente" alcançável precisa decidir novos pesos ou novo corte (um objeto em `lead-score.ts`). Prova do comportamento: `apps/api/test/unit/lead-score.spec.ts`.
**Download de documento (A-C-07, SEGINFO).** `GET /documents/:id/download-url` não gera URL para documento `infectado` (ou com veredito `infected`) nem para `falha` sem veredito `clean` (a falha também ocorre quando o próprio scan falha; o arquivo nunca foi dado como limpo). Responde 403. `processando` e `processado` continuam baixando, para não travar o vendedor durante a extração. Essa rota é a única que entrega o arquivo de documento: não há outra rota de download para recusar. Os anexos de mensagem e de comunicação já bloqueavam. Documentos infectados antigos continuam no armazenamento (limpeza fora de escopo).
**Prova.** `apps/api/test/integration/opportunity-reopen-g3.spec.ts` e `apps/api/test/integration/documents-download-scan-g3.spec.ts`.

## CRM-G3b — reabertura guarda o desfecho anterior (07/12/2026, decisão do dono de 06/12/2026)
"Ganha ou perdida PODE voltar a aberta, limpando o desfecho e REGISTRANDO NO HISTÓRICO." O G3 limpava o desfecho e a linha de histórico só tinha de/para, então o motivo da perda se perdia. Migration aditiva `0148_opportunity_reopen_outcome`: `opportunity_stage_history.reopened_from_status` (`ganha`|`perdida`) e `reopened_from_outcome_reason`, nulas, preenchidas só na reabertura (quem = `changed_by_user_id`, quando = `changed_at`). Sem backfill: reaberturas anteriores ao G3b não têm o motivo. A oportunidade segue com `outcome_reason` limpo. Leitura em `GET /opportunities/:id/reopenings`, no mesmo recorte de visibilidade de `GET /opportunities/:id`. Prova: `opportunity-reopen-g3.spec.ts` e `packages/db/test/migrations-roundtrip.spec.ts`.

## CRM-G2 (07/12/2026) — CNPJ no PATCH e literal IPv6 no guarda de SSRF (A-C-01, A-C-04)

- **A-C-01.** `CompaniesService.assertTaxIdFree` (privado) é a única checagem de CNPJ duplicado por organização, chamada por `create` e por `update` (este exclui o próprio `id`). Mesma normalização `regexp_replace(tax_id, '\\D', '', 'g')` da tela Duplicatas. Índice único por organização **não** entra agora (decisão do dono, 06/12/2026): a demo e o dev podem ter duplicatas e a migration falharia.
- **Corpo de erro.** `AllExceptionsFilter` devolve `existingCompanyId` apenas quando o status é 409 e o campo é string; qualquer outro campo do objeto lançado continua descartado (`openOpportunities`, por exemplo), então o formato dos demais erros não mudou.
- **A-C-04.** `host-guard.ts` normaliza o host (`semColchetes`) e expande o IPv6 em 8 grupos antes de decidir. Tirar só os colchetes abriria SSRF por `::ffff:7f00:1`; por isso o IPv4 embutido (mapeado, compatível, NAT64 `64:ff9b::/96`) passa pela mesma lista de faixas privadas do IPv4. `fe80::/10`, `fc00::/7` e `fec0::/10` recusados. Revisão de segurança pela SEGINFO pendente.



## CRM-AU — tarefa de automação vai ao dono do registro (07/12/2026, decisão do dono)
**Decisão** (dono, 07/12/2026, pelo formulário, repassada pela GERENTE): "Tarefa vai ao dono da oportunidade". A ação `criar_tarefa` das automações atribui SEMPRE ao `owner_user_id` do registro que disparou (empresa, pessoa, lead ou oportunidade: as quatro entidades de `CUSTOM_FIELD_ENTITY_TYPES`), ignorando o responsável fixo da regra.
- **Sem dono (ou dono desligado):** regra do CRM-B3: o criador (ator do `insert` mais antigo do registro em `audit_log`), se ativo na organização; senão o `org_admin` ativo mais antigo (`created_at`, desempate por `id`). Organização sem nenhum dos dois: tarefa sem responsável (`assignee_user_id` NULL, sem erro, nada é inventado). É o mesmo caso `sem_destino` do CRM-B3, que o dono aceitou; **mantido de propósito** (CRM-FIX2, 07/12/2026). Onde aparece: não há fila própria de tarefas sem responsável (a fila "sem dono" do Meu Dia é de contas). A tarefa aparece na lista de Tarefas, com "—" na coluna Responsável, para quem enxerga a organização inteira (o Administrador); quem vê só a própria carteira ou a equipe não a vê, porque não há responsável nem criador que a ligue a essa pessoa. Para tirá-la do limbo, o administrador abre a tarefa e escolhe um responsável. Função única `resolveTaskAssignee` em `infra/temporal/src/automations/actions.ts`; a migration 0146 aplica a mesma regra em SQL, porque roda sobre milhares de linhas.
- **Regras existentes.** `action_payload.assigneeUserId` continua gravado nas regras antigas e é ignorado na execução; nada é migrado nem apagado. A validação da API deixou de aceitar e de gravar o campo em regra nova ou editada. O editor nunca teve campo de responsável; ganhou o aviso "A tarefa vai ao dono do registro que disparou a automação", no padrão `type-aux` da tela.
- **Teste.** `infra/temporal/test/automation-task-assignee.spec.ts` (banco descartável): dono A com fixo B na regra, regra antiga, sem dono → criador, sem criador ativo → administrador mais antigo.


## CRM-VIDEO3 — a empresa acompanha o dono da oportunidade (08/12/2026, decisão do dono)
**Decisão** (dono, 08/12/2026, pelo formulário, repassada pela GERENTE): "Empresa acompanha". Ao ATRIBUIR uma oportunidade cuja empresa está SEM responsável, a empresa recebe o MESMO responsável. Se a empresa já tem dono, nada muda; a regra nunca troca um dono existente e nunca tira dono. Caso que motivou: no fluxo F3 do PreSales ("Criar empresa e oportunidade"), empresa e oportunidade nascem sem dono; o admin atribuía a oportunidade à vendedora e a empresa seguia "Sem responsável".
- **Ponto único:** `empresaAcompanhaDono` (`opportunities/company-follows-owner.ts`), um `UPDATE companies ... where id in (...) and owner_user_id is null` na MESMA transação do caminho que grava o dono; cai no gatilho de auditoria genérico de `companies`.
- **Caminhos cobertos** (inventário de quem grava `opportunities.owner_user_id`): `OpportunitiesService.create` (responsável informado ou, na omissão, quem cria), `update` (inclui o lote `atribuir_responsavel` do analytics, que chama `update`), `assignUnassigned` (fila "Sem dono"), `UsersTeamsService.reassignPortfolio` (desativar/remover com destino) e `moveHandoverItems`, tipo `opportunity_owner` (repasse por tipo, R06). `LeadsService.convert` passa por `create`; a oportunidade criada pelo PreSales já nasce com o dono da empresa (ou sem dono, com a empresa sem dono de propósito, AUD-CMCRM-004), então não há o que propagar ali.
- **Não muda:** editar a oportunidade sem mexer no dono; trocar a empresa da oportunidade; empresa com dono inativo (continua com dono, D3). Sem migration.
- **Prova:** `test/integration/opportunity-company-follows-owner.spec.ts` (7 testes, um por caminho; base 5 reprovam, depois 7 passam).

## 09/12/2026 — Três defeitos de permissão do vídeo (CRM-L3)

**Decisão** (dono, 09/12/2026): são defeitos. (1) Pipelines e etapas abre para o Administrador com perfil Diretor Comercial. (2) "Atribuir responsável" em Relatórios só para perfil comercial. (3) O Visualizador vê as metas da organização, sem editar.
- **Causa 1:** `AdminPipelinesPage` decidia `podeVer` pelo próprio `useShellData()` (sete chamadas; `user` nulo até todas voltarem, e para sempre se uma falhasse). Passa a ler `UsuarioDaAdministracao`, o usuário que `GuardaAdmin` já resolveu. A guarda não afrouxou: sem `business.write` segue recusando.
- **Causa 2:** o recorte de `OpportunitiesService.list` do Gestor (equipe que gerencia) exclui a oportunidade sem dono; `AnalyticsService.dataQuality` agora soma a fila sem dono (`listUnassignedIfAllowed`, `[]` para quem não atribui). Na tela, o lote `atribuir_responsavel` exige `podeAtribuirSemDono` (mesmo critério de `assertViewerPodeAtribuir`).
- **Causa 3:** `SalesTargetsService.list` dava ao Visualizador só `user_id = ele`. Passa a incluir as metas de liderança sem alvo (`user_id` e `team_id` nulos). `update`/`remove` não mudaram (o Visualizador não tem as capacidades; recebe 404 do recorte de escrita).
- **Consumidores:** `business.write` é lida por ~40 telas e rotas (inalteradas); `GET /analytics/forecast` também usa `SalesTargetsService.list`, então o Visualizador passa a ver a meta da organização ali, apurada sobre o recorte dele de oportunidades.
- **Prova:** `AdminPipelinesPage.test.tsx`, `ReportsPage.escrita.test.tsx` (bloco CRM-L3), `crm-l3-gestor-sem-dono.spec.ts`, `crm-v-visibilidade.spec.ts` (metas).

## 10/12/2026 — Metas do Visualizador: só a própria (CRM-L3b)

**Decisão** (dono, catálogo §10): "Metas: o Diretor vê todas (como o Gestor e o Admin); o Pré-vendas e o Visualizador veem só a própria." O item 3 do CRM-L3 foi escrito ao contrário (o Visualizador lendo a meta da organização) e é revertido.
- **Código:** `SalesTargetsService.list` volta a `user_id = viewer` para todo perfil que não é Administrador, Gestor ou Diretor (`seesOrganizationTargets` removido). `GET /analytics/forecast` é o único outro consumidor de `list` e segue a mesma regra, apurando só o que lê.
- **Causa do "Visualizador não via a própria meta" (item 2):** a API devolvia a meta com `user_id` dele, e a tela já a mostrava (tabela de metas de liderança). O que faltava era o DADO: a semente não cadastrava meta para a Visualizadora, e o vazio dizia "Nenhuma meta da organização cadastrada" (`ReportsPage.tsx`, bloco `leaderTargets.length === 0`). A semente passa a cadastrar uma (`META_DO_VISUALIZADOR`), e o texto vazio e o título falam da meta do próprio usuário (`veTodasAsMetas` em `shell/useSession.ts`, espelho de `seesAllTargets`).
- **Prova:** `crm-v-visibilidade.spec.ts` (Visualizador lê só `liderVis`, falha na f66f34d6), `ReportsPage.escrita.test.tsx` (blocos CRM-L3b), contagens de metas da semente (11 → 12).

## CRM-L6 — resíduos de prontidão comercial (09/12/2026)
- **S-CRM-06 (lead "quente").** Máximo real do cálculo = base 50 + melhor origem (+5) = 55; com o corte em 65 a classe era inalcançável. Menor ajuste: corte de "quente" 65 → 55 (`LEAD_SCORE_CUTS` em `lead-score.ts`); pesos medidos intocados. Origem formulario/evento/api passa a "quente"; o resto não muda de classe. A nota é calculada na leitura (`LeadsService.withScore`), nada gravado a recalcular. Consumidores: `GET /leads` e `/leads/:id` (selo na lista e no detalhe, tom verde) e a explicação por IA (`getScoreExplanation`, usa score e fatores, não a classe). **Lacuna:** "frio" (< 35) também é inalcançável (mínimo 45); não alterado, a decidir.
- **A-NEW-04 (conta desativada).** 401 com `code: "ACCOUNT_DISABLED"` e a mensagem "Sua conta foi desativada. Fale com o administrador da sua empresa." no login, no refresh, no `JwtAuthGuard` e no `SessaoPendenteGuard` (quando a sessão foi revogada com motivo `desativacao`). Sessão revogada por outro motivo segue genérica, sem `code`. A web guarda o aviso (`sessionStorage`, lido uma vez) e a tela de login o mostra; sem laço (a sessão local é apagada antes).
- **ACH-E-02 (ficha só com título).** O DTO da ficha (`CriarDemandaDto`/`ProjectSheetDto`) deixa de exigir os campos obrigatórios; só confere o tipo. O que falta é regra de negócio (`faltamNaFicha`) e sai como 422 com a lista ("a ficha está incompleta: falta …"), como os outros 422. Tipo errado segue 400. A tela já bloqueia o envio por `calcularPendencias` e mostra a mensagem do servidor; nenhum outro consumidor do endpoint.
- **G-04 (trilha).** O patch K-CRM-D2 (`608108c2`, `formatFieldValue`/`formatNumericValue`/`summarizeChanges` + `AdminAuditTrailValores.test.tsx`) já está na master. As 55 tabelas da 0154 têm rótulo (teste "CRM-AUDIT48b" em `AdminAuditTrailPage.test.tsx`); as ações dos gatilhos novos são insert/update/delete, já rotuladas.
- **`PATCH /tasks/bulk`.** Não é engolido por `:id`: o Fastify dá prioridade à rota estática, qualquer que seja a ordem. Teste de guarda: `tasks-route-order.spec.ts`. Sem mudança de código.
- **CRM-L7 (09/12/2026).** (1) Textos: aba Documentos e página de conhecimento da IA sem "embedding/trecho/chunk/vetor"; a falha do documento mostra texto fixo em português, não a mensagem crua do worker. (2) "Abrir o CMIaM" é botão com a logo `CMIaM_logo_light.svg` (repositório do CMIaM, `assets/brand/v1/01_svg/`, commit `b5fc5825`), copiada para `apps/web/src/assets/cmiam-logo-light.svg`; decisão do dono, 09/12/2026. (3) Fecha a lacuna do S-CRM-06: mínimo real 45, então `LEAD_SCORE_CUTS.neutro` 35 → 50. Faixas: quente ≥ 55 (formulário/evento/API), neutro 50–54 (manual, WhatsApp, indicação, integração, e-mail), frio < 50 (importação). Consumidores da classe: selo em `LeadsPage`/`LeadDetailPage` (tom por classe) e o texto da explicação por IA; a nota continua calculada na leitura.

## CRM-L12 (10/12/2026) — ficha da empresa sem dono para os perfis recortados
- **Causa**: a lista liberava `semDono` (CRM-B) e a ficha (`findById`) não; empresa sem dono aparecia e abria 404 (HML73).
- **Decisão**: leitura da ficha = critério da lista (dono = viewer OU sem dono); escrita e guardas de vínculo seguem só o dono. Dois predicados em `row-scope.ts`: `resolveCompanyReadCondition` (leitura) e `resolveOwnerRowCondition` (escrita). `findById` ganhou `options.read`, padrão estrito, porque 9 módulos o usam como guarda de escrita.
- **Rotas de leitura ajustadas**: `GET /companies/:id`, `/intelligence` (painel), `/enrichment`, `/enrichment/runs`, objeções (lista), produtos da empresa (lista). Fora: gerar/perguntar da IA, consolidar execução, `PATCH`/`run` de enriquecimento, resolver objeção, busca, exportação, contagem, dedup, `linkCompany`, "Empresa acompanha".
- **Prova**: `test/integration/crm-l12-ficha-sem-dono.spec.ts` (7; na base 0ae53bd1 falham os 2 de leitura sem dono).

## CRM-L12b (10/12/2026) — corrige o L12: leitura da ficha sem dono só para quem acessa a fila
- **Causa**: o L12 supôs que a lista de Empresas mostrava a empresa sem dono. `semDono` (`companies.service.ts`) é só um filtro opcional da lista, que dispensa o recorte quando ligado; a lista padrão não a mostra. O HML75 mediu: Diego vê só as 8 dele, Patrícia vê 0, e a ficha abria por URL direta fora de qualquer lista. O único caminho de tela é a fila `/app/opportunities/sem-dono`, do Administrador, Executivo e Gestor (`perfilComercialPodeAtribuir`).
- **Decisão**: `resolveCompanyReadCondition` libera empresa sem dono só para quem pode atribuir; o Visualizador volta ao recorte estrito (404). A lista de Empresas não muda.
- **Tela**: na ficha, `EscritaDaFicha` (contexto em `shared/permissao.ts`) desliga `usePodeEscrever` quando o Executivo/Visualizador não é o dono; some "Editar", os lápis e as ações de escrita dos painéis.
- **Prova**: `crm-l12-ficha-sem-dono.spec.ts` (Visualizador 404 na sem dono) e `CompanyDetailPage.leitura.test.tsx`.

## CRM-L13 (10/12/2026) — troca de dono pela gestão, inclusive dono inativo
- **Causa** (medida na 341, 8a948cb6): `PATCH /opportunities/:id` recusa `ownerUserId` com 400 (AUD-CMCRM-002); `assignUnassigned` dava 409 a toda oportunidade com dono; `perfilPodeAtribuir` não incluía o Diretor (403 na fila). Três oportunidades abertas de dono inativo sem saída.
- **Decisão** (dono: "troca de dono pela gestora" é defeito): `OpportunitiesService.assignOwner` (ex-`assignUnassigned`, mesma rota `PATCH /opportunities/sem-dono/:id/dono`) adota da fila e troca dono. Dono existente: Administrador, Gestor e Diretor (`perfilComercialPodeTrocarDono`); Gestor só na equipe que gerencia (`resolveScopeCondition`, 404 fora); Executivo só a própria (403 na alheia). Destino: ativo (`assertOwnerAssignable`) e com perfil comercial (`perfilComercialPodeSerDono`), 422 caso contrário. Corrida: o UPDATE compara o dono lido, 409 se mudou.
- **Fila e lote**: `GET /opportunities/sem-dono` lista também as abertas com dono inativo (`ownerStatus`), só para quem troca dono; o lote `atribuir_responsavel` do analytics chama `assignOwner` em vez de `update()`. O Diretor passa a usar a fila (`perfilComercialUsaFilaDeDono`); `perfilComercialPodeAtribuir` não mudou (decide a visibilidade de empresa sem dono, CRM-L12b).
- **O que não muda**: "Empresa acompanha" (só empresa sem dono recebe o dono), `presales_user_id` e a integração CMPCP, auditoria genérica de `opportunities` (0154), `PATCH /:id` com 400.
- **Prova**: `test/integration/crm-l13-troca-dono.spec.ts` (9 dos 10 falham na base) e `UnassignedOpportunitiesPage.guarda.test.tsx`.

## CRM-CADEIA (14/12/2026) — linha do tempo do negócio e trilha encadeada
- **Decisão do dono** (página de pendências, letra A): (1) vendedor, pré-vendas e quem vê a oportunidade veem na aba Histórico uma linha do tempo do NEGÓCIO, sem detalhe técnico; o Administrador mantém a trilha completa. (2) Cada registro do `audit_log` carrega o hash do anterior; verificação por rota de Administrador; sem reescrever o passado: a cadeia começa num marco auditado.
- **Como ficou**: migration 0158 (gatilho único `BEFORE INSERT`, cabeça por organização travada, lápides, marca de alteração), `GET /api/audit-log/chain/verify`, `GET /api/opportunities/:id/timeline`. Ver `docs/tecnico/auditoria.md`.
- **Custo aceito**: gravações de auditoria da mesma organização se enfileiram até o commit.


## Piloto da skill cloudflare/security-audit: triagem dos 13 achados (15/12/2026, fix/crm-cf)
Fonte: `/srv/agents/_shared/esteira-qualidade/relatorios/PILOTO-CLOUDFLARE.md`. Achado de agente é pista; cada um foi conferido no código. Nenhum contradiz decisão registrada (SEC-2 trata da sessão `cmiam_grant`, sem relação).
- **Corrigidos (9)**: parser octet-stream sem autenticação; reassunção de idempotência; cache de chaves do par; descartes simultâneos; eliminação LGPD sem retomada; moeda de proposta; consulta de run de inteligência sem amarra à empresa (era leitura e escrita de snapshot cruzando empresas); `cnpj-analysis` sem teto; DTO de oportunidade. A "reassunção não atômica" já constava como limite aceito em 28/11/2026 (AUD-CMCRM-006, "fora do escopo, não alterado"); agora fechada. Polling de run sem `AiGovernanceGuard`: não adicionado, a amarra à empresa fecha o risco e o guard mudaria o comportamento com a IA desligada.
- **Devolvidos ao dono (3, mudam regra de negócio)**: (a) Elegibilidade de organização (`presales-inbound.service.ts:2162`) e `demand_ref` sem par (`:307-322`): `presales_demands` não guarda o par e `platform_presales_pair` é linha única (`id = 'singleton'`), então hoje só há um par por instalação e o achado A é latente. Filtrar por par exige coluna nova com preenchimento das demandas antigas (decisão: o que fazer com as sem par). (b) Enriquecimento automático de IA ao criar empresa ou torná-la estratégica não tem cota por usuário (só cooldown de 10 min por empresa): impor cota deixaria empresas sem análise automática em lote. (c) `POST /opportunities` com `stageId` de etapa ganha/perdida pula as regras de fechamento: o comentário do serviço diz que o contrato permite `stageId` explícito; recusar muda o contrato.

## CRM-Q3: as 3 decisões do dono sobre os achados do piloto (15/12/2026, fix/crm-q3)
- **(a) "Amarrar ao par".** Migration `0159`: `presales_demands.pair_id` (texto, nulo, índice parcial). Toda demanda nova grava o `pair_id` que o CMSaaS declara para a chave em uso: a enviada pelo vendedor (`PresalesService.criarDemanda`, que confirma o par no CMSaaS antes de gravar; se não confirma, responde 503 e nada é gravado) e a espelho criada pelo Pré-vendas (`par.pairId`). A elegibilidade de organização (`organizacoesElegiveis`, `/pair/verify` e `X-Crm-Organization-Id`) e o `demand_ref` (`resolverDemanda`) só enxergam as demandas do próprio par **ou sem par**. Demanda antiga, sem par, segue lida como hoje (leitura legada, sem backfill: não há como provar de que par ela veio). Par sem `pairId` enxerga só o legado (falha fechada). A importação de tenant descarta `pair_id` (ele identifica o par da instalação de origem). **Limite aceito:** enquanto a instalação tem um par só, nada muda para ninguém; o efeito aparece quando houver um segundo par.
- **(b) Limite de análises automáticas de IA por usuário.** Decisão verbatim do dono: *"deve ser configuravel no painel de controle"*. Migration `0160`: `organizations.ai_auto_analysis_per_user_daily` (inteiro 0 a 1000, padrão **20**). O gatilho automático (criar empresa, torná-la estratégica) conta as execuções `trigger_type = 'automatico'` do usuário nas últimas 24 horas (janela móvel, inclui as que falharam) e, no teto, responde 429 internamente: a empresa é criada normalmente, o aviso fica no log e a análise sai pelo botão da empresa. Configuração em Administração > Consumo de IA > "Análise automática de empresas" (`PATCH /api/ai/org-settings`, só Administrador), com o padrão exibido na tela; a mudança é auditada pelo gatilho `audit_organizations`. **Por que 20:** cobre as empresas que um vendedor cadastra à mão em um dia de trabalho e barra importação em lote e laço de script, que gastavam o orçamento mensal da organização inteira. `0` desliga o automático. **Mantida** a pausa de 10 minutos por empresa e o botão manual (fora desta conta). **Limite aceito:** a contagem não reserva vaga; pedidos simultâneos do mesmo usuário, no mesmo instante, podem passar do teto pelo tamanho da concorrência.
- **(c) "Bloquear" criação em etapa de fechamento.** `POST /api/opportunities` com `stageId` de etapa `ganha` ou `perdida` responde 400 ("Uma oportunidade nova não pode nascer em etapa ganha ou perdida...") e nada é gravado. O fechamento passa sempre por `moveStage`, que aplica motivo de perda, valor e data de ganho, itens e a trilha de valor. Etapa aberta, desativada ou de outro pipeline seguem como antes.
- **Prova**: `crm-q3-par-da-demanda.spec.ts`, `crm-q3-limite-analise-automatica.spec.ts`, `crm-q3-criar-oportunidade-etapa-fechada.spec.ts`.

## Limite de requisições por usuário, teto por IP só contra abuso (18/12/2026, feat/crm-rl-por-usuario)
Decisão do dono (17/12/2026): o limite deixa de ser por IP e passa a ser por usuário logado. Valores: 600/min por usuário (o número que valia por IP; a média medida é ~16/min), teto por IP de 12000/min (200 usuários x 60/min), ambos por variável de ambiente. Login e `/api/auth/*` ficam por IP mesmo com token; o balde por usuário só nasce de assinatura verificada. Risco residual registrado: um anônimo atrás do mesmo NAT ainda esgota o balde anônimo do IP (600/min) e afeta login e refresh daquele IP; já era assim. O contador segue em memória, por processo.


## CMPEX F7, K1-CRM-B (17/12/2026) — par CMCRM ↔ CMPEX (decisões da LEAD_CMPEX sobre as lacunas L1–L13)

Decisão do dono N-14: obra só na branch `cmpex-f7`, sem deploy. Decisões aplicadas, todas pela fonte:
- **L1** contrato novo `CMCRM.v2` (o v1 congelado fica intocado); `dados` leva o dono e a etapa.
- **L2** o CMCRM nunca emite `opportunity.cancelled`.
- **L3** o v2 leva documento e país da empresa; o vínculo empresa ↔ cliente fica no CMPEX.
- **L4** o CMCRM envia os eventos de venda (endereço = configuração do par, sem valor de fábrica) e recebe o aditivo.
- **L6** (revista em 17/12/2026, K1-CRM-D, pela R6) não existe `addendum.adjusted`: o aditivo do CMPEX termina em `aplicado` e a correção é um novo aditivo de supressão, delta negativo, que chega como outro `addendum.client_accepted` (registro auxiliar, soma na receita líquida). Receptor e CHECK do livro (0163, não publicado) só aceitam `client_accepted`.
- **L7** o delta assinado entra só na receita líquida; aditivo fora de ganhos, conversão e ticket; negativo = registro auxiliar.
- **L8** "ganha exige proposta aceita" bloqueada sem par com o PreSales.
- **L9** num ganho com várias propostas vale a aceita mais recente.
- **L13** inventário de `chamar_webhook` em dev: leitura mascarada, sem escrita.
- **Fora**: C15 e C16.
K1-CRM-C (17/12/2026): **A1** o delta do aditivo soma só em `receita_ganha`; **A2** país por tabela ISO 3166 completa, só na emissão, sem migrar o gravado e ausente se não casar; **A3** rota `/api/external/cmcrm/v1/eventos` definida pelo CMPEX, recibo com `protocolo`; **A4** chave de saída = `pair_key_cmpex` da licença assinada.
Decisões de implementação: gatilho de banco (não chamada por escritor); contador de revisão em tabela própria (não em `opportunities`); `pais` só quando mapeia com certeza para ISO-2; segundo `client_accepted` do mesmo aditivo é 409 (a correção vai em novo aditivo, outro `addendum_ref`).

## A trilha não se apaga: eliminação de titular oculta o dado (22/12/2026, fix/crm-trilha-ocultar)
Decisões do dono de 29/09/2026 (ocultar em vez de apagar) e 14/12/2026 (ninguém apaga trilha). Migration `0165`; retenção da trilha retirada; limpeza de organização de teste desativa. Detalhe em `docs/tecnico/auditoria.md`. Não publicado.

## Pós-F7 (22/12/2026, pos-f7-crm): espera das migrações, registros do CMIaM e servidor da interface

Autorização do agent-master pelas ordens do dono (não apagar trilha, consertar a causa, acelerar).
- **Migrações:** limite no executor (`src/migrate-limits.ts`), não em cada migration.
- **CMIaM:** `iam_contingency_event` e `iam_event_outbox` são registro e não se apagam (0166). `iam_applied_operation` (idempotência) e `iam_machine_jti` (anti-replay) seguem com limpeza: a operação aplicada está no `audit_log`.
- **Proteção da 0166:** `REVOKE DELETE` para as roles do produto; o dono das tabelas e a cascata de organização continuam podendo apagar.
- **Interface:** nginx no lugar do `vite preview`. Diferenças aceitas: cabeçalho `Server: nginx`, `Accept-Ranges`, host em maiúsculas aceito, caminho acima da raiz devolve 400, respostas 404/405 com corpo HTML.

## Parecer jurídico, segunda remessa (22/12/2026, branch `resgate-2212-juridico`)

Decisões do dono, no formulário: IA direta, **"Desligar"**; e-mail integrado, **"Desligar até refazer"**.

- **IA (questão 20).** O IAcache/D17 saiu do código. Sem a plataforma, a IA fica indisponível, sem fila e sem destino alternativo. A chave que já estava no banco (`platform_iacache`) deixa de ser usada e não é apagada pela migração: apagar é decisão do dono.
- **Correio (questão 22).** `CORREIO_INTEGRADO_EM_REVISAO` desliga leitura e sincronização. O acesso guardado no provedor **não** foi revogado: no Google a revogação derruba a concessão inteira, inclusive a agenda, que não pode mudar. Cada pessoa retira o acesso desconectando a conta. Envio (SMTP), agenda e transcrição não mudam.
- **Decisores (questão 21, N014).** Desligados por padrão (migration `0167`); ligar exige Administrador e aviso aceito. Redes sociais, LinkedIn e foto não são importados.

## Trilha de auditoria sem expurgo por prazo (22/12/2026, trilha-sem-expurgo-2212)
Ordem permanente do dono: ninguém apaga trilha; a exceção por prazo é só do CMSaaS. `audit_log` saiu do catálogo de retenção e a migration `0168` tira da role `cmcrm_retention` o EXECUTE de `audit_log_retention_purge` e desliga políticas já salvas. A varredura ignora, sem erro, política de `audit_log` que venha de instalação antiga ou de importação. A eliminação de titular e a limpeza de `iam_contingency_event` e `iam_event_outbox` não mudam aqui: estão em `pos-f7-crm` (0165 e 0166).

## Senha provisória: 24 horas e uma entrada (22/12/2026, senha-provisoria-2212)
Provisória é a senha com `must_change_password`. Prazo fixo de 24 h contado de `password_changed_at`, sem configuração; uso único por `users.provisional_used_at` (`0169`), marcado por `update` condicional. A sessão aberta com ela, inclusive renovada, não passa do prazo, e a troca é recusada depois dele. O motivo (vencida ou usada) só aparece para quem acertou a senha. Conta gerida pelo CMIaM não entra na regra. O fundador da instalação também: se não entrar em 24 h, a recuperação é o script do servidor.

## CMIaM em toda instalação, primeira leva (22/12/2026, cmiam-universal-f0)

- **Ordem do dono:** em modo integrado, política de senha só leitura e conta vinculada não se desativa nem se remove no produto. Substitui, para esses casos, a regra anterior de que o desligamento local era sempre possível. Consequência: com o CMIaM fora do ar, não há desligamento de conta vinculada pelo produto.
- A recusa fica no serviço (`recusarContaGeridaPeloCmiam`), o mesmo predicado da reativação (CRM-L14). R06 e R19 não passam por ela.
- **Nascer sem senha:** o bootstrap não grava o modo da integração (nenhuma rota o altera; `bootstrap-link` só roda em `preparing`). Sem migration.
- **Em aberto:** troca do e-mail mestre em modo integrado (o CMIaM não a faz e o R06 da conta mestre depende dela); emergência para administrador sem senha.

## Virada para o CMIaM e colunas da lista (22/12/2026, integracao-2212)

- **Virada como a do CMPEX:** `cmiam-integration mode managed` lista quem perde o acesso, exige `--confirmacao` com a impressão digital da lista (lista mudou, confirmação cai) e recusa sem administrador vinculado ou sem contingência: conta mestre ativa, chave `contingency` válida, pepper legível e `CMIAM_PROBE_BASE_URL`. A conferência roda na mesma transação que muda o modo.
- **Sem exigir o verificador R17:** o contrato (§4.1) diz que o CMCRM vira sem material e o recebe em `managed`. Exigi-lo travaria toda virada.
- **Último acesso em `iam_account_link`** (migration 0170), não em `users`: o gatilho de auditoria de `users` gravaria uma linha por login. Só login novo conta; renovação de sessão não.
- **Origem:** `auth_source` do login; para quem nunca entrou, `identity.never_signed_in_origin`. Sem dado: "Não informado".

## CMIaM em toda instalação, F2 (22/12/2026, integracao-2212)

- **Decisão "a" da obra (dono, resolvida pela GERENTE):** conta sem vínculo perde a senha local quando a instalação vira integrada. Aplicada num ponto só, `lerEstadoDeContaGerida`, que vale para login, renovação de sessão, troca de senha e revogação na virada.
- **Emergência sem senha (decisão "d"):** os comandos que já existiam bastam: `cmiam-integration emergency-window open` e `scripts/f4-senha-do-master.ts`, ambos no servidor.
- **Telas aprovadas (dono, 22/12):** com o CMIaM de pé o produto não pede e-mail nem senha.
- **Continuam locais:** telefone e cargo do próprio perfil (assinatura de e-mail), desativar, reativar e remover conta sem vínculo (limpeza antes da virada) e a troca do e-mail mestre, enquanto o CMIaM não a faz.

## Squawk nas migrations Kysely (23/12/2026, integracao-2212)

- O gerador `scripts/ci/esteira_migracoes_sql.mjs` envolve cada arquivo em `begin`/`commit`, porque o Migrator roda o lote numa transação. Sem isso, 34 dos 62 achados da PR #94 eram do gerador. Nenhuma regra foi desligada.
- **Em aberto, decisão de quem responde pela esteira:** `ban-drop-constraint` na 0165. A FK `audit_log_actor_user_id_fkey` sai de propósito (a trilha não pode ser alterada quando um usuário é eliminado, e o autor mascarado não existe em `users`). O `pr-extra/squawk` fica vermelho até haver exceção aprovada.
- Quem já aplicou a 0161–0164 (dev) continua com `integer` e com o índice antigo; o código aceita os dois.

## Desligamento antes da virada (23/12/2026, login-decisoes-2312)

- **Decisão do dono:** desligar no CMIaM corta também a senha local do produto que ainda não virou. Contrato do CMIaM, doc 03 §4.1.
- **Conta mestre:** continua ativa (D-6), então `users.status` não a barra. A marca fica no vínculo (`master_offboarded_at`, 0173), e não em `users` nem na trilha de auditoria.
- **Janela de emergência fora de `managed`:** só abre quando há mestre marcado. Sem isso a instalação com um único administrador ficaria sem entrada.
- **Devolver o acesso do mestre:** exige `reactivation_origin: installation_admin`. Uma sincronização de diretório não tira a marca.
- **Efeito na virada:** o mestre desligado não recebe material R17. Enquanto o titular não for trocado e o R06 repetido, a virada cobra o material dele e não liga.

## Vertical e subvertical (dono, 23/12/2026, por formulário)

Telas aprovadas como no desenho; vertical obrigatória só para enviar ao CMPCP; o CMCRM manda na lista, cadastrada uma vez nele e enviada ao CMPCP; a lista começa vazia.

## Automação "chegar a data" (dono, 23/12/2026, por formulário: "Incluir já")

- O gatilho por data é uma varredura própria, de hora em hora, que só enfileira; o executor é o existente. Avaliador de condição e retrato do registro passaram para `packages/db`, usados pela API e pelo worker.
- Nada vence antes do dia da última ativação da regra (vale o dia do disparo, não a data do campo). Religar ou trocar data ou prazo renova a marca.
- Arquivado ou excluído não dispara; ganho e perdido disparam, como nos outros gatilhos. A condição "Situação" permite excluí-los.
- Desfazer a 0176 se recusa enquanto houver regra do tipo novo, para não apagar regra.
- A 0176 cria as restrições como `not valid` e a 0177 as valida, como em `0174`/`0175`. `trigger_days` é `bigint` (exigência do squawk).
- **Em aberto, decisão do dono:** `ban-drop-constraint` na 0176. Ampliar o CHECK de `trigger_type` obriga a derrubá-lo e recriá-lo na mesma instrução. Até haver exceção aprovada, o `pr-extra/squawk` fica vermelho.

## 24/12/2026 · números digitados (crm-completo-2412)

- A leitura de número é uma só (`web/src/shared/numero.ts`); campo de número é texto com aviso (`InputNumero`, `InputDeNumero`, `InputDeReais`), nunca `type="number"`, que descarta `1.234,56` calado.
- Campo inteiro recusa casas decimais; não arredonda.
- O aviso de falha de licença sai na terceira execução seguida (escolha de quem implementou, ajustável em `FALHAS_PARA_AVISAR`).


## Ações sem volta e envios ao CMPEX (24/12/2026, defeitos-admin-2412)

- Confirmação de identidade: conta local digita a senha; sessão do CMIaM precisa ter começado há menos de 10 minutos; contingência não confirma.
- Sem migração nova: a desistência de envio é `state = 'sent'` com recibo `{"status":"discarded", motivo, por, em}` (no replay, `delivery_state = "discarded"`); o arquivo e a entrega do pedido de titular ficam em `data_subject_requests.result`.
- Prazo do pedido de acesso e portabilidade: 15 dias do registro (LGPD, art. 19, II).
- **Não conferido:** se o CMPEX aceita a revisão que falta depois de uma desistência (contiguidade). Conferir com o CMPEX antes de usar em produção.

## Manual dentro do produto (dono, 24/12/2026)

Manual do usuário e de administração, organizado por tarefa ("Como faço para...") com referência por tela, passo a passo numerado, português simples e link no rodapé. Vai dentro da imagem do web, sem variável de ambiente. Gerador adaptado do CMPCP.

## Motivo da perda é uma lista em Funis (24/12/2026)

- O cadastro (`taxonomy_terms`, `loss_reason`) ganhou tela e rotas; sem migração.
- A lista é fechada quando há motivo ativo (D-GANHO-PERDA, 08/11/2026). Explicação livre só com o motivo "Outro" cadastrado pelo Administrador, gravada no mesmo campo `outcome_reason` como "Outro: explicação".
- Sem cadastro, continua texto livre (3 caracteres ou mais).

## Manual dentro do produto (dono, 24/12/2026)

Manual do usuário e de administração, organizado por tarefa ("Como faço para...") com referência por tela, passo a passo numerado, português simples e link no rodapé. Vai dentro da imagem do web, sem variável de ambiente. Gerador adaptado do CMPCP.

## 25/12/2026 — botão segue a regra do servidor

Botão de decisão que o servidor recusaria não é oferecido. A tela pergunta à API (`viewerIsRequester`, `viewerCanDecide`, `viewerCanApprove`), calculada pela mesma função que recusa. No pedido próprio de aprovação não há botão, só o nome de quem decide.

## 25/12/2026 · Administração (crm-admin2-2512)

- Ação que muda ou apaga dado não vai no primeiro toque. A exceção é reordenar etapa do funil (setas), que se desfaz com a seta contrária.
- Duplicatas deixa de propor registro arquivado ou anonimizado. Substitui, neste ponto, a D-ARQUIVAR de 09/11.
- Versão nova só é oferecida se a release tem referência de código, não é o commit no ar e foi publicada depois de a imagem em execução ser construída (`CMCRM_BUILD_CREATED`). Sem uma das datas, nada é oferecido.

- Exportação da organização é trabalho do worker (`tenantExportWorkflow`), com arquivo temporário de 24 h no armazenamento. Pedido, término, cancelamento, falha e download vão para a trilha. `GET /privacy/export` deixa de devolver o arquivo.

## 25/12/2026 — uma regra só para "tarefa atrasada"

`situacaoDoPrazo` (`production/packages/db/src/task-due.ts`) é a única regra. Prazo gravado ao meio-dia exato de Brasília é a marca de "só data" (é o que a tela grava) e vence no fim do dia, no fuso de `organizations.timezone` (Brasília quando não houver ou for inválido). Outro instante vence na hora. A API devolve `overdue` em cada tarefa; a web só lê. Sem migração. Consequência: um prazo com hora marcado exatamente às 12h00 de Brasília é tratado como "só data".

## Limite de chamadas de IA por execução (DIRETOR, 26/12/2026)

Cada execução (um workflow do Temporal) pode fazer 10 chamadas de IA, contando as repetições. O contador é reservado antes de a chamada sair, no banco (`ai_execution_calls`), e por isso sobrevive à repetição da Activity. Fica num só ponto: o gancho `antesDeChamar` do `ai-gateway`, ligado em `opcoesDoGateway` do worker. No limite, o agente encerra como `truncado` com o texto já escrito; o documento grande grava os lotes prontos e falha com o aviso. Chamadas diretas da API (lead, ficha de pré-vendas, CNPJ) são uma por pedido e não usam o contador.

## 30/12/2026 — envio pela organização e acesso por link (R1-02, R1-05, R1-06)

Só existe o SMTP da organização; a conexão pessoal, a abertura de conversa e a resposta por e-mail saíram. Recuperação e convite são links diferentes, de uso único, presos à conta e à organização; o banco guarda só o hash (`account_access_links`, 0194). A tela de entrada, sem sessão, consulta `installation_outbound_mail`, mantida por gatilho, para não ler dado de organização. Credenciais pessoais já gravadas continuam no banco, sem uso, até decisão do dono.

## 30/12/2026 — leitura de arquivo separada da indexação (L6)

O texto é gravado em `document_chunks` sem vetor (migração 0226) e não passa pelo histórico do Temporal. Alterar o texto (esquecimento) descarta o vetor. A retomada usa o padrão já existente de `withScheduler` só para listar organizações.

## 30/12/2026 — o que conta como resposta ao cliente (R4-3-004)

Só a confirmação explícita do BDM. O sistema não lê e-mail nem deduz resposta de status, comentário ou conclusão. A base de resposta são as tarefas ligadas a um cliente, porque não há marca de "exige resposta"; se isso distorcer a leitura, o próximo passo é essa marca na tarefa.

## 30/12/2026 — recorte e veredito valem antes de qualquer saída (L7)

A busca da IA usa o mesmo recorte de `documents` que a tela; sem usuário identificado, não devolve nada. Sem veredito do antivírus, o arquivo não sai (falha fechada), o que inclui documentos antigos sem veredito. A IA preenche rascunho; só a pessoa confirma.

## 30/12/2026 — mensagens da equipe (R11-01, 02, 03, 05, 06; R5-14)

Escolhas do porte, onde o parecer não fixava o detalhe (podem ser revistas pelo dono): quem entra num grupo não vê o histórico anterior; o dono do grupo é quem criou, e a posse passa ao participante mais antigo quando ele sai; com pré-vendas pareado, a tela abre no CMPCP; o nome do grupo não é cifrado (entra no esquecimento e fica fora da trilha). A retenção usa 1.095 dias como valor sugerido, desligada. (Superado no mesmo dia: R11-04 manda não sugerir prazo; o campo vem vazio.)

## 30/12/2026 — mensagens com o CMPCP (R10-01 a R10-05, R11-05)

Do parecer: só com par autorizado, vínculo com a demanda e permissão; a pessoa escolhe a demanda; pendente, entregue, falhou e lida são estados diferentes; repetir não duplica; a mesma identidade com conteúdo diferente é conflito; o nome declarado não autoriza nada.

Escolhas do porte, que podem ser revistas pelo dono:

- A mensagem é só texto. Arquivo segue pela demanda, que já tem conferência e varredura. O anexo pela conversa deixou de existir; os antigos continuam baixáveis.
- O histórico anterior aparece como “Não enviada” e não é disparado depois.
- A entrega é uma fila persistente: o worker tenta até conseguir (intervalo de até 15 min) e o heartbeat retoma o que ficou pendente.
- A ocultação do titular vale para o que o CMCRM guarda. A cópia que o CMPCP já recebeu não é alcançada por este contrato.

Contrato das duas pontas: `docs/04-INTEGRACOES.md`, seção de mensagens.

## 30/12/2026 — ações da reunião (R4-3-005)

- O arquivo da reunião usa `documents`, para herdar antivírus, leitor, retenção, exportação e esquecimento. Não é indexado nem usado pelo copiloto, porque o copiloto não aplica o acesso da reunião.
- Prazo só de data escrita e única no trecho. Expressão como "semana que vem" é mostrada e o campo fica vazio.
- A mesma tarefa da CMSaaS que resume reunião atende a sugestão: criar outra exigiria cadastro na curadoria.
- O rascunho não salvo fica só na memória da aba.

## 30/12/2026 — arquivo só sai pela API (substitui a URL assinada)

A URL assinada era `file://` com o caminho interno do servidor: o navegador não abria e o caminho vazava. O armazenamento em disco é o único que existe, então o download passou a ter um caminho só, `GET /documents/:id/content`, que confere acesso, antivírus e conteúdo a cada clique. As rotas `download-url` (documentos e reunião) e a variável `SIGNED_URL_HMAC_SECRET` saíram. Armazenamento novo precisa entregar os bytes por essa mesma rota.
## 30/12/2026 — consultas da IA por empresa (L9)

Toda consulta por empresa ou por oportunidade usa o recorte das telas de quem pediu a execução, inclusive a carteira atual. Sem pessoa identificada (gatilho ou agendamento sem solicitante), nada é lido, salvo a conversa que disparou o gatilho.

## Licitações em Leads (L9, 30/12/2026)

- Um lead por licitação, com os lotes dentro; só o gestor separa, com justificativa; a previsão não soma o mesmo lote duas vezes (decisão do dono).
- O número de controle do PNCP é apelido, nunca identidade.
- Quem vê e é avisado é o responsável de hoje (oportunidade, lead, dono da empresa do órgão, responsável do radar, nessa ordem), ou quem cuida de um lote separado.
- O PDF copiado acompanha o responsável atual do lead ou da oportunidade.

## L10 e R3-9C-A05 (30/12/2026)

- Distribuição automática; o lead e a tarefa do evento de portal nascem no clique do responsável.
- Entrada só por entrega do servidor de e-mail; o CMCRM não lê caixa.
- Corpo, cabeçalho e anexo não são gravados. O original é retido pelo servidor de e-mail.
- A previsão comercial deriva só da sessão confirmada; diferença entre a data da oportunidade e a última derivada vale como edição do vendedor, para sempre.
## 30/12/2026 — portais estaduais: só integração nativa oficial (dono)

"Vamos seguir somente com portais estaduais que tem integração nativa oficial": PE, PB, RS, BA, RJ, ES. Sem leitura de página, Diário Oficial, API não documentada ou captcha. O mesmo certame em duas fontes é um lead; semelhança parcial fica com uma pessoa.

## 30/12/2026 — par em dúvida entre publicações do PNCP (L8F)

A dúvida aberta pelo banco só é resolvida sozinha (`diferente`, sem autor) quando os dois certames têm apenas publicações do PNCP e todos os pares são do mesmo sistema publicador, com valor diferente, e: código de compra do próprio sistema distinto; ou objeto diferente com número diferente; ou objeto diferente, mesmo número, processos sem relação e outra unidade ou modalidade. Qualquer outro caso fica com a pessoa: liberar errado cria dois leads.
## Esquecimento entre as pontas (30/12/2026)

Decisão do dono: quando uma ponta esquece alguém, a outra **avisa o responsável**. Ela registra o pedido e avisa quem cuida de privacidade, que decide caso a caso. Nada é apagado nem trocado sozinho.

## P0F — licitação repetida, lembretes e itens de PE (30/12/2026)

- **Sem chave igual, semelhança retém, nunca junta** (`radar/mesmo-certame.ts`, `pareceRepetida`). Só entre sistemas diferentes, no mesmo estado e em ano vizinho. Sinais: valor igual até R$ 1 com data ou órgão; itens iguais; processo contido no outro ou mesmo número, com valor e data; ou objeto muito parecido, mesmo órgão e data, sem valor nem medidas que contradigam. Ano diferente exige data próxima. Medido em dado real: acrescenta 35 pares na BA, 6 na PB, 6 em PE e nenhum em ES, RJ e RS; 22 lidos, os dois falsos positivos da primeira versão (RS) saíram.
- **Situação do certame soma todas as origens** (`situacaoDoCertame`): revogação ou anulação cancela; suspensão em qualquer publicação cala, e fonte que nunca soube dela não religa. Datas: PNCP primeiro. Evento de portal só vale depois que uma pessoa aprova.
- **Teto de avisos de lead** vale por destinatário, inclusive quando o aviso vai ao administrador.
- **Itens de PE**: `Remessa_ProcessoContratacaoOrcamento` com `processoContratacaoId` = `CODIGOPL`, aceito só se o cabeçalho da remessa conferir o número do processo.

## 30/12/2026 — repetida com número diferente (L13)

Pedido do dono: "Só precisa ter cuidado para não criar leads duplicados". Lead digitado, rascunho por arquivo e evento de portal usam a regra do Radar (`pareceRepetida`). Sem estado informado, o órgão precisa bater. O que a pessoa informou fica em `bids.informed` (0292), para a publicação que chegar depois também perguntar. Nunca junta sozinho.

L13, privacidade: o arquivo do titular alcança as tabelas do parecer (só o que é do titular; menção vira aviso) e a trilha registra domínios confiáveis e perfil do Radar (R5-03, R5-05).

## 30/12/2026 — terceira revisão (FECHAREV3)

- **`sync_meeting_to_crm` nunca é automática** (decisão da gestão), nem por limiar nem por promoção, e nenhuma ação sem aprovação de pessoa leva a etapa a ganha ou perdida.
- **Lote com proposta liberada** só se separa depois de proposta nova sem ele. O CMPCP não informa os lotes da proposta; o CRM exige uma liberada de total menor que a anterior e a confirmação do gestor presa a ela.
- **Arquivo da retenção** sai depois do commit, pela fila `retention_file_queue` (0295).

## 31/12/2026 — prova pela tela e quarta revisão (FECHAREV4)

- **Texto da mensagem de fornecedor passa a ser guardado** (pedido do contrato): substitui a decisão do L10 de guardar só os campos. Só texto puro, até 20.000 caracteres.
- **Vínculo direto do evento a uma oportunidade** exige que ela esteja aberta e na carteira de quem decide.
- **Retenção de fornecedores** preserva só o aprovado de situação e prazo, com ou sem lead (REVISAO-4).
- **Pedido de esquecimento continua sem prazo:** a política aprovada define 15 dias só para acesso e portabilidade (seção do prazo do pedido, LGPD art. 19, II).

## 31/12/2026 — quinta revisão (FECHAREV5)

- **A mesma licitação tem um lead ou uma oportunidade** (regra do dono: não criar leads duplicados). A leitura do vínculo direto fica num ponto só, `packages/db/src/certame.ts`.
- **O corpo da mensagem de fornecedor é cifrado dentro de `supplier_events.proposal`**, como as conversas. Voltar para um código anterior a esta mudança mostra o texto cifrado na fila de Fornecedores.
- **Registro ilegível não conclui nada.** A trilha é ocultada no próprio pedido; a troca que sobrou é retomada pelo administrador e roda na API, com a conta do programa.
- **Retenção** segue a política existente: nenhum prazo novo.

## 31/12/2026 — sexta revisão (FECHAREV6)

- Troca presa só em registro ilegível: o administrador encerra, com motivo, senha e trilha; o `spec` é apagado.
- A ocultação da trilha precisa se repetir, e não há de onde reler os identificadores depois da primeira. A própria `audit_log_subject_mask` guarda o que leu em `erasure_mask_terms` (sem GRANT ao programa nem à retenção) enquanto há troca aberta. Alternativa descartada: passar identificadores por parâmetro, que deixaria o programa mandar ocultar qualquer texto da trilha.
- Sem volta de código para versão anterior à cifra (decisão de roteiro, `docs/tecnico/operacao.md`).

## 31/12/2026 — pedido de acesso preso em registro ilegível (PUBDEV)

- Encerra com motivo, senha e trilha, como o esquecimento, e só depois da entrega registrada do arquivo que diz ao titular o que não abriu. O aviso vai no próprio arquivo porque o produto não envia a resposta sozinho.
- O servidor reconta na hora do encerramento: se a quantidade por lugar mudou (chave voltou ou outro registro parou de abrir), recusa e pede nova entrega.

## 31/12/2026 — sétima revisão (FECHAREV7)

- **Trilha na transação do ato.** Cada serviço de privacidade grava o próprio evento; o controller só grava o do expurgo, que roda no worker e é registrado depois de terminar. Antes a linha vinha na frente ("sem registro, a ação não roda") e afirmava atos que não aconteceram.
- **Motivo de encerramento por lista fechada.** Mascarar texto livre pelo nome deixava passar primeiro nome e CPF.
- **Chave ausente do chaveiro** exige confirmação de perda, olhando todas as versões usadas na organização, não só a dos registros do titular.
- **Ressalva ao titular** é calculada na leitura, num ponto só (`packages/db/src/encerramento.ts`); o produto não a envia.
- **Trocas anteriores à 0297** são completadas pela migração `0298`, a partir do `spec`. Alternativa descartada: derivar em tempo de execução, o que daria ao programa um caminho para escolher o que ocultar na trilha.
- **`result.entrega.resposta` sai do gatilho de auditoria.** O que já está na trilha não se reescreve.

## 31/12/2026 — oitava revisão (FECHAREV8)

- **`chave_perdida` sempre exige confirmação.** O chaveiro só é comparado por identificador; chave errada com o mesmo identificador passaria por presente. A regra é `pedeConfirmacaoDePerda` (`packages/db/src/encerramento.ts`), usada pelos dois encerramentos, e `perdaConfirmada` na trilha é o resultado dela.
- **Encerramento da troca oculta antes.** Havendo `reocultar`, a API roda a mesma ocultação auditada de "Continuar a troca" e só então encerra, reconferindo tudo na segunda transação. A ocultação fica fora da transação porque usa a conta de retenção, no worker.
- **Expurgo à mão (B2):** sem mudança. O worker grava `retention_purge`, com o ator, para cada tipo em que apagou; a linha `privacy.retention_run` da API é complementar.

## 31/12/2026 — DEV novo assume a instalação antiga no CMSaaS (PAR2)

- A instalação nova do DEV usa a identidade `inst_bed57121b7635e0c` no CMSaaS DEV (decisão da gestão, só DEV, só dado fictício). O par existente com `inst_presales_dev` continua valendo, sem cadastro novo.
- O histórico no CMSaaS passa a cobrir as duas bases. A pilha antiga e a nova não podem ficar no ar juntas (`voltar.sh` para a nova antes).
- Teto de IA US$ 0 no CMSaaS e IA desligada na organização.
- Alternativa descartada: instalação e par novos.

## LOTE11 (31/12/2026): bloqueio, licença e o que o CMSaaS não assina

- O bloqueio gravado não expira. `valid_until` continua valendo para o status exibido, não para soltar bloqueio. Substitui o critério de 08/11/2026 (bloqueio só com licença verificada e dentro da validade).
- A instalação se amarra à primeira licença aceita. Saída para troca legítima: gravar a chave de novo, só sem bloqueio.
- Faturamento sem assinatura não entra; o formato pedido ao CMSaaS é aditivo, para versões instaladas continuarem conferindo o que já conferem.

## LOTE12 (31/12/2026): quem decide o cancelamento quando só há uma pessoa

- A D18 (doc 16) pede aprovação do líder direto: gestor da equipe ou administrador. Não proíbe que o administrador único decida; a proibição de autoaprovação de 08/11/2026 é só de desconto.
- Aplicada a regra da casa: sem outra pessoa habilitada (ativa), o administrador decide o próprio pedido; solicitante e decisor iguais ficam gravados e auditados.
- Havendo outra pessoa habilitada, o solicitante não decide o próprio pedido, nem sendo administrador (antes a API aceitava).

## LOTE13 (31/12/2026): chave do CMSaaS com bloqueio em vigor

- Decisão da gestão: com bloqueio em vigor, o administrador grava só a chave do CMSaaS. Sem isso, uma chave revogada nunca traria a licença que solta.
- A exceção é `PUT /platform-operations/credential`, caminho exato, em `license-enforcement.guard.ts`. Não vale se a licença não puder ser lida (503).
- Gravar não solta: o bloqueio segue a regra do LOTE11, e a instalação continua amarrada à mesma `installation_id`, então chave de outra instalação não entra.

## LOTE14 (01/01/2027): estados da licença num ponto só

- A decisão mora em `packages/db/src/license-state.ts` (`bloqueioEmVigor`, `decidirLicenca`, `formatoDeLicenca`), usada por API e worker. Um teste por linha da tabela em `infra/temporal/test/lote14-3112.spec.ts`.
- Decisão da gestão (A1): bloqueio herdado já vencido fica "aguardando confirmação" (coluna nova, migração 0299) até a primeira licença aceita.
- Decisão da gestão (A2): chave gravada depois do último aceite desfaz a amarração com a instalação. Substitui a regra do LOTE13 de que chave de outra instalação não entra.
- Data no futuro: recusada acima de 24 h. Data futura já gravada se corrige gravando a chave, e só com licença datada de agora (±15 min).
- Limite que fica: banco restaurado aceita resposta capturada mais nova que a restaurada. Fechar exige o CMSaaS assinar um desafio do pedido.

## LOTE15 (01/01/2027): assinatura nova obrigatória e relógio adiantado

- Comandos, mensagens e notas passam a exigir as assinaturas amarradas à instalação (`commands_signature_v3`, `messages_signature_v2`, `release_notes_signature`). As antigas não são mais aceitas, sem período de transição (decisão da gestão). CMSaaS mínimo: `e88b5b21`.
- O que chega sem prova não entra e não derruba o sinal de vida. Fica em `platform_installation_status.cmsaas_unsigned` (migração `0300`) e aparece na Subscrição.
- O instante que decide se a resposta é da chave anterior é marcado antes da leitura da chave, e vale para o reenvio.
- Data de chave ou de aceite mais de 1 minuto no futuro indica relógio que esteve adiantado: deixa de ordenar, volta para agora quando entra uma licença assinada e gera `platform.license.clock_corrected`.

## LOTE18 (01/01/2027): uma fila e um entregador para o CMPCP

Duas rodadas consertando envio por envio reprovaram. Decisão do contrato: todo envio entra na transação do ato numa só tabela e sai por um só laço do worker, sem Temporal. Custo aceito: até 3 s entre o ato e a saída, e voltar à imagem anterior deixa a fila nova sem entrega.

## LOTE22 (01/01/2027): o banco decide o resultado da tentativa

O clique durante a tentativa falhou duas vezes com o worker decidindo a partir do que tinha lido. O resultado passa a ser um comando só, condicionado à posse (`posse`) e ao clique feito desde ela (`pedido_novo`): entregue, conclui; com clique e sem entrega, volta zerado para já; sem a posse, não vale. O clique marca o item mesmo em posse, em vez de criar um segundo (a lista de verticais é a exceção, porque o conteúdo muda). O aviso da organização existe enquanto algum worker tiver testemunho válido (`cmcrm_falha_de_envio`), para um worker saudável não apagar o de outro. Custo aceito: testemunho de worker que morreu dura 2 min (envios) ou o intervalo da rotina mais 2 min (até 32 min). No erro de leitura, o teto de 10 vale para erro do arquivo ou do disco (`EIO`, `ESTALE`, `ENOENT`, `EACCES`, `EPERM`, `EISDIR`); o resto repete sem teto.

## LOTE21 (01/01/2027): a situação da fila vem do banco

Com dois workers, o que um lembrava deixava o aviso preso na tela. O aviso passa a ser gravado a cada volta (repetir não cria linha nem trilha), e o de envios só sai quando nenhum item aberto está em posse, que é o rastro de uma gravação que falhou. A agenda das conferências continua na memória de cada worker: reiniciar só antecipa uma conferência.

## LOTE20 (01/01/2027): teto para arquivo ilegível e falha por organização na tela

Um erro de leitura pode passar (permissão, volume, cópia em andamento), então parar na primeira tentativa dava demanda parada à toa; repetir para sempre escondia arquivo perdido. Ficou teto de 10 leituras, e a pasta de guarda fora do ar não conta. Custo aceito: os envios seguintes da mesma demanda esperam o teto, para manter a ordem. A falha por organização vai numa tabela própria, lida à parte da fila, porque a própria fila pode ser o que falha.

## LOTE19 (01/01/2027): retenção da fila e um retrato por demanda

A fila é transporte, não registro: o concluído sai depois de 90 dias e a trilha continua sendo a prova. O banco impede a aplicação de apagar o que não foi entregue. A atualização parada é trocada no lugar, em vez de ganhar outra linha a cada edição.

## 02/01/2027 — LOTE24: repetição de criação decidida no servidor, por chave da tela

- A tela gera uma chave por formulário, mantém enquanto não grava e troca depois de gravar ou ao reabrir. A API (`CriacaoSemRepetirInterceptor`, ponto único) devolve ao segundo pedido o resultado do primeiro. Sem chave, nada muda.
- Não se usa o conteúdo sozinho como critério: dois registros iguais são legítimos.
- Ficam sem chave o convite de usuário e a liberação de contingência (a resposta traz senha provisória, que não se guarda) e o envio de arquivo.
- Limite conhecido: se a API cair depois de gravar o registro e antes de concluir a chave, a repetição é recusada com aviso para conferir a lista. Depois de um reinício, a repetição devolve só os identificadores.
- Aviso de negócio sem responsável: a "equipe" é a de quem enviou a demanda mais recente, porque o negócio sem dono não tem equipe própria.

## 02/01/2027 — LOTE25: a chave é marcada no commit, e o prazo do retrato parado

- Prazo curto sozinho deixaria duplicar se o processo caísse depois do commit. Por isso a transação que insere marca a chave antes de confirmar (`antesDoCommit`, em `withTenant`). Marcada, a chave não é mais solta. Sem marca e sem sinal por 30 s, a repetição assume o pedido; o processo antigo, se voltar, tem a transação desfeita. Substitui o "limite conhecido" do LOTE24.
- Quem vê uma oportunidade passou a ser decidido em `packages/db` (`opportunity-scope.ts`), usado pela API e pelo aviso do worker.
- Retrato de envio parado: prazo de 90 dias, o mesmo dos concluídos, decidido pela gestão. Apaga só o conteúdo guardado na fila; a trilha não é tocada.
- CBS/IBS: o formato manda 2 casas e não declara folga, então a comparação é em centavos inteiros.

## 02/01/2027 — LOTE27: filtro de CBS/IBS no banco, e salvar sem mudar

- As Pendências cortavam nas 500 propostas mais novas antes de procurar a divergência; a antiga sumia. O filtro passou para a consulta (`cbsIbsNaoFechaNoBanco`), ao lado da regra que escreve o texto, sem corte.
- A edição da oportunidade só avisa o CMPCP quando a linha gravada muda. Antes bastava o campo vir no pedido, e salvar sem mudar repunha o envio apagado pela retenção. Para enviar depois dos 90 dias é preciso mudar algum dado.
