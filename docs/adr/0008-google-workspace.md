# ADR 0008 — Google Workspace: OAuth, watch/Pub-Sub (Gmail) e webhook (Calendar), renovação, sincronização incremental e a decisão de retenção/criptografia de e-mail

**Status:** proposto — arquitetura fechada, scaffold técnico completo, decisão de retenção/criptografia de e-mail fechada; teste real contra a API do Google PENDENTE, adiado por decisão do proprietário do produto (05/08/2026) para o mesmo lote de testes consolidado ao final do Gate E já registrado no ADR 0007 — não bloqueia a sequência dos demais spikes.
**Data:** criada em 05 de agosto de 2026, decisão de adiamento registrada no mesmo dia
**Spike:** Gate E, Spike 8 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 3 — Integrações externas) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22, **"Spike 05"** (numeração dos dois documentos NÃO bate para este spike — confirmado antes de começar, mesma situação já registrada para MCP/Spike 6). Segundo spike do Grupo 3, sem dependência de nenhum spike anterior.

---

## 1. Contexto

Segundo spike do Grupo 3 — Integrações externas. Doc 07 §2.19 (gap analysis TwentyCRM, 04/08/2026) já fechou a profundidade da integração: **inbox completo via IMAP/SMTP (não só agenda/reuniões), nos moldes do TwentyCRM** — decisão **não reaberta por este ADR**, só implementada e refinada tecnicamente (ver §8 sobre a escolha real de transporte). O mesmo parágrafo já antecipava que este é "o spike de integração mais pesado dos cinco" por forçar, durante o próprio spike, a decisão de retenção/criptografia de e-mail — cumprida em §6.

Protótipo de validação isolado em `prototype/packages/spike-08-google-workspace` (não é o backend de produção do Gate F, mesmo padrão dos Spikes 2–7). Sem dependência de workspace de outro spike (diferente do Spike 7, que depende de `spike-05-ai-runtime` para handoff — este spike não tem critério de IA/handoff no doc 06 §22).

## 2. Critérios avaliados (doc 09 §3 + doc 06 §22, Spike 05)

OAuth (consentimento, escopos, refresh); watch; Pub/Sub; renovação; history; reconciliação; deduplicação; thread; calendar; privacidade.

## 3. Bloqueio real — nenhuma credencial provisionada

Mesma natureza de bloqueio do Spike 7 (ADR 0007 §3): **nenhuma credencial de Google Workspace reaproveitável em nenhum lugar do ecossistema**. Checado antes de escrever qualquer código (05/08/2026, já registrado no prompt de handoff que originou este spike, não repetido aqui):

- `home-comercial-01` (PreSales) — nenhuma referência a Google OAuth Client em `.env*` ou código.
- `saasmanager-01` (CMSaaS) — idem.
- `cmcrm-dev-01` (este repositório) — idem, nenhuma variável `GOOGLE_*` no ambiente.

Decisão explícita, reafirmando a mesma do Spike 7: **não mockar a chamada real à API do Google.** O trabalho foi dividido em (a) tudo que pode ser provado de verdade sem credencial (§4) e (b) o que fica pronto para rodar assim que a credencial existir (§5).

## 4. O que já está provado de verdade, sem nenhuma credencial do Google

### 4.1 OAuth — construção da URL de consentimento (`src/oauth/client.ts`, `buildAuthUrl`)

Construção pura da URL de autorização OAuth2 (sem chamada de rede): `access_type=offline` + `prompt=consent` (obrigatórios para garantir `refresh_token` mesmo em consentimentos que não sejam o primeiro do usuário — sem isso, uma integração de fundo não teria como renovar token sozinha), os 3 escopos corretos (`gmail.modify`, `gmail.send`, `calendar.events` — ver §8), e `state` preservado. `pnpm prove:oauth-url` confirma as 4 propriedades. **Pendente:** troca real do `code` por tokens (`exchangeCodeForTokens`) — precisa de Client ID/Secret reais e de um `code` genuíno emitido pela tela de consentimento (não é sintetizável, mesma natureza do Embedded Signup no Spike 7).

### 4.2 Renovação — temporização (`src/gmail/watchRenewal.ts`)

Lógica pura: decide QUANDO renovar (`isWatchRenewalDue`) e calcula o delay até lá (`msUntilNextRenewal`), com margem de segurança de 24h antes da expiração real devolvida pela API — nunca deixa o watch/canal expirar de fato entre uma checagem e outra. A mesma função é reaproveitada pelos dois canais (Gmail e Calendar, ver §7) porque ambos devolvem `expiration` no mesmo formato epoch ms — não é coincidência de nome, é a mesma forma de contrato. 6 testes automatizados passando (`test/watchRenewal.test.ts`).

### 4.3 Pub/Sub — verificação criptográfica do token OIDC (`src/pubsub/verifyPushToken.ts`)

Verificação real de assinatura OIDC (RS256) do token que o Pub/Sub anexa a cada notificação push, contra JWKS injetável — testado com um par de chaves RSA sintético gerado na hora (`generateKeyPair`), assinando tokens reais e verificando contra a chave pública sintética correspondente, mesmo espírito do teste de HMAC com secret sintético do Spike 7. 7 testes cobrindo: assinatura válida aceita, audience errada rejeitada, issuer errado rejeitado, token expirado rejeitado, assinado por outra chave rejeitado, header ausente/malformado rejeitado. **Pendente:** verificação contra a chave pública REAL do Google (`https://www.googleapis.com/oauth2/v3/certs`, endpoint fixo já codificado como default) e um token genuíno emitido pelo Pub/Sub.

### 4.4 Calendar — verificação do channel token (`src/calendar/verifyChannelToken.ts`)

Mecanismo **diferente** do Pub/Sub (ver §7): comparação em tempo constante (`timingSafeEqual`) de um segredo compartilhado que o próprio CMCRM escolhe ao criar o canal, não uma assinatura. 5 testes automatizados passando.

### 4.5 Deduplicação (`src/gmail/dedup.ts`)

Chave primária é `gmailMessageId` (único por mensagem dentro de uma mailbox, garantido pela própria API), não `Message-ID` de RFC 5322 (pode faltar ou vir malformado). Cenário real coberto: `history.list` (sync incremental) e a listagem completa de fallback (reconciliação, §4.6) devolvendo a mesma mensagem — o merge produz o mesmo resultado final, mantendo a versão mais rica de metadado quando as fontes divergem. 7 testes automatizados. Segundo achado registrado como trabalho futuro (não bloqueante): `findCrossMailboxDuplicates`, usando `Message-ID` para o cenário — hoje fora de escopo — de duas mailboxes conectadas recebendo a mesma mensagem (paralelo ao modelo híbrido de número do WhatsApp, doc 01 §12.1).

### 4.6 Reconciliação (`src/gmail/reconciliation.ts`)

`decideSyncStrategy`: o Gmail não documenta um prazo fixo de retenção de histórico — a única fonte confiável de que o `historyId` local ficou velho demais é a própria API responder 404, o que decide o fallback para full-resync; falhas incrementais repetidas (≥3) também disparam o fallback por precaução, mesmo sem 404 explícito. `reconcileMessageIds`: diff mínimo (mensagens a adicionar/remover) entre o snapshot local e o snapshot do servidor após um full-resync. 8 testes automatizados.

### 4.7 Thread (`src/gmail/thread.ts`)

Agrupamento das mensagens já resolvidas pelo próprio Gmail (`threadId`) na forma que o CRM precisa: mensagens ordenadas cronologicamente dentro do thread, threads ordenados pela mais recente primeiro. Não reimplementa o algoritmo de threading do Gmail (que já considera assunto/References/In-Reply-To internamente) — só consome o resultado. 6 testes automatizados.

### 4.8 Privacidade — motor de decisão de retenção/criptografia (`src/privacy/retentionPolicy.ts`)

A decisão que este spike força fechar (ver §6 para o registro completo da decisão em si). O MOTOR de decisão (`resolveEmailRetentionAction`, `resolveEncryptionPolicy`) está implementado e provado com 9 testes automatizados cobrindo: contrato ativo → retém; dentro do prazo de graça pós-encerramento → retém; prazo esgotado → anonimiza ou exclui (conforme configuração); prazo configurado pela organização é clampado ao teto do plano (organização não pode configurar retenção indefinida); criptografia em repouso exigida uniformemente independente do plano; parâmetros operacionais (RPO/RTO, rotação de chave) variam conforme o `PlanSlaTier` de entrada.

## 5. O que depende de credencial real — nenhuma prova ainda

- **OAuth (troca de código/refresh)** — `exchangeCodeForTokens`/`refreshAccessToken` implementados, precisam de Client ID/Secret reais e de um `code` genuíno do fluxo de consentimento.
- **Gmail watch/history end-to-end** (`prove:gmail-watch`) — precisa de refresh token real + tópico Pub/Sub real com `gmail-api-push@system.gserviceaccount.com` autorizado.
- **Calendar watch/events end-to-end** (`prove:calendar-watch`) — precisa de refresh token real + túnel HTTPS público.
- **Servidor de recebimento real** (`pnpm pubsub:serve`) — precisa de audience OIDC real configurada na assinatura push do Pub/Sub e do túnel HTTPS.
- **Renovação end-to-end via Temporal** (`start:watch-renewal-workflow`/`check:watch-renewal-workflow`) — o workflow em si (temporização, `continueAsNew`) roda e é typecheck-limpo, mas a Activity de renovação real precisa das credenciais acima.
- **Verificação do Pub/Sub contra a chave pública REAL do Google** — a lógica de verificação está provada com chave sintética (§4.3); falta o teste com o JWKS real do Google, que só é significativo contra uma notificação genuína.

## 6. Decisão de retenção/criptografia de e-mail (doc 07 §2.19, decisões #6 e #13 — reaproveitadas, não reinventadas)

Este spike não inventa um framework novo. Reaproveita explicitamente:

- **Doc 07 §1, decisão #6** (política de retenção padrão, já fechada): "retenção enquanto o contrato estiver ativo; exclusão/anonimização conforme LGPD após encerramento, com prazo configurável por organização." Aplicada aqui especificamente ao conteúdo de e-mail.
- **Doc 07 §1, decisão #13** (SLA e RPO/RTO por plano, já fechada): "reaproveitar o mesmo framework de SLA/backup/recuperação já validado no CMSaaS para o PreSales" — na prática (decisões #7/#8/#9 do mesmo documento), **planos, limites e SLA não são geridos dentro do CMCRM, são geridos centralmente no CMSaaS.** Por isso `PlanSlaTier` (`src/privacy/retentionPolicy.ts`) é modelado como um INPUT que o CMCRM consome (buscado do CMSaaS em produção, via o cliente OpenAPI do Spike 11), não como tiers novos definidos aqui.

**A decisão fechada por este spike** é a operacionalização dessas duas em cima de e-mail, especificamente:

1. **Retenção:** enquanto o contrato está ativo, todo o conteúdo de e-mail (corpo, anexos, metadados de thread) é retido. Ao encerrar o contrato, um prazo de graça — configurável pela organização (decisão #6), mas **clampado ao teto do plano** (`maxRetentionGraceDays`, vindo do CMSaaS) — mantém o conteúdo acessível (reativação, disputa de faturamento). Esgotado o prazo, o conteúdo é anonimizado ou excluído — a escolha entre as duas é uma configuração operacional da organização (o texto da decisão #6 já usa "exclusão/anonimização", uma ou outra; este spike só operacionaliza essa escolha como um campo, não decide por ela).
2. **Criptografia:** a EXIGÊNCIA de criptografia em repouso (AES-256-GCM, chave de envelope por tenant) é **uniforme, independente do plano contratado** — conteúdo de e-mail é sensível sob a LGPD qualquer que seja o tier, mesma postura de isolamento por tenant já provada no Spike 2 (ADR 0002, RLS) e no Spike 3 (ADR 0004, fronteira Keycloak por `org_id`). O que **varia por plano** são os parâmetros OPERACIONAIS em volta — cadência de rotação de chave, RPO/RTO do backup do armazenamento — vindos do CMSaaS (decisão #13), não uma segunda arquitetura de criptografia por tier.
3. **Mecanismo de exclusão real:** quando a ação resolvida é "delete", a implementação real (fora do escopo de execução deste spike de validação, mas registrada como decisão de design) é **crypto-shredding** — destruir a chave de envelope do tenant em vez de apagar cada linha/blob individualmente. Irreversível, auditável, e correto para "direito ao esquecimento" da LGPD em escala: torna inutilizáveis inclusive cópias em backup, sem precisar localizar cada uma fisicamente.

Nenhum destes três pontos exigiu um framework de RPO/RTO novo — o spike só precisou decidir COMO o e-mail, especificamente, se encaixa no que já existia.

## 7. Watch, Pub/Sub, renovação — mecanismo técnico (achado real: Gmail e Calendar NÃO são o mesmo padrão)

Apesar de ambos usarem o termo "watch" no doc 06 §22, os dois mecanismos de notificação são estruturalmente diferentes — vale o registro porque é fácil (e errado) supor que são o mesmo padrão:

| | Gmail (`users.watch`) | Calendar (`events.watch`) |
|---|---|---|
| Canal de entrega | Publica em um tópico **Cloud Pub/Sub**; uma assinatura push do Pub/Sub entrega ao nosso endpoint | Entrega direta via **webhook HTTP** no `address` configurado |
| Autenticação da notificação | Token **OIDC assinado** pelo Google no header `Authorization: Bearer` — verificado contra a chave pública do Google (§4.3) | Token **compartilhado escolhido por nós** (`requestBody.token`), ecoado no header `X-Goog-Channel-Token` — comparado em tempo constante (§4.4), não uma assinatura |
| Prazo de expiração | Documentado como teto fixo de 7 dias, independente do que for pedido | Não documentado como teto fixo — só o campo `expiration` devolvido é confiável |
| Conteúdo da notificação | Não diz O QUE mudou — só que a caixa mudou; próximo passo é `history.list` (`startHistoryId`) | Não diz O QUE mudou — só que o calendário mudou; próximo passo é `events.list` (`syncToken`) |
| "Renovar" | Chamar `users.watch` de novo antes da expiração | Não existe "renovar" — encerra o canal antigo (`channels.stop`) e cria um novo |

**Renovação (doc 06 §22 "renovação"):** implementada como um workflow Temporal de longa duração (`src/workflows/workflows.ts`, `watchRenewalWorkflow`) que dorme (`sleep`, não polling) até o mais próximo dos dois prazos, usa `continueAsNew` a cada renovação (evita crescimento sem limite do histórico de eventos — prática recomendada do Temporal para workflows "para sempre"), e chama a Activity correspondente (Gmail ou Calendar) — mesmo servidor Temporal já validado nos Spikes 4/5/7, task queue própria (`cmcrm-spike08-google-workspace`).

## 8. Escopo real da API — Gmail API cobre leitura E envio, não IMAP/SMTP literal (refinamento técnico, não reabertura da decisão)

A decisão do doc 07 §2.19 usa a expressão "IMAP/SMTP" para descrever a PROFUNDIDADE esperada (inbox completo, não só agenda) — comparando com o padrão do TwentyCRM. Tecnicamente, este spike usa a **Gmail API** (REST, com OAuth) tanto para leitura quanto para envio (escopos `gmail.modify` + `gmail.send`, `src/oauth/scopes.ts`), não os protocolos IMAP/SMTP literais. Razão: a Gmail API é o ÚNICO caminho para `watch`/`history`/Pub/Sub — nenhum dos três critérios deste spike tem equivalente em IMAP puro (IMAP IDLE existe, mas não é o mesmo mecanismo de notificação push, e SMTP não tem noção de "histórico incremental" alguma). Usar IMAP/SMTP literal exigiria abrir mão de watch/history/Pub/Sub ou construir um mecanismo de polling paralelo — pior em latência e custo, sem nenhum ganho real. **Não é uma reabertura da decisão #2.19** (a profundidade funcional — inbox completo — é exatamente a mesma), só o transporte concreto escolhido para entregá-la.

## 9. Consequências

- O scaffold em `prototype/packages/spike-08-google-workspace` (README.md) é o contrato de referência para quem retomar este spike: qual script prova qual critério, o que já roda hoje e o que precisa de credencial.
- Débito técnico documentado, não bloqueante: nenhuma prova real de OAuth end-to-end, watch/Pub-Sub/webhook contra a infraestrutura real do Google, `history.list` real, ou renovação real foi feita — a lacuna é exclusivamente falta de credencial, não uma decisão de arquitetura em aberto.
- A decisão de retenção/criptografia de e-mail (§6) está fechada e implementada como motor de decisão testável — pronta para ser ligada ao cliente OpenAPI do CMSaaS (Spike 11) quando esse existir, sem retrabalho de lógica.
- Painel de Integrações do CMCRM ainda não tem um formulário de cadastro simulado para Google Workspace (diferente do WhatsApp no Spike 7) — registrado como pendência de UI do protótipo Fase 11, não bloqueia este spike técnico.

## 10. Alternativas descartadas

- **Mockar a chamada real à API do Google para "fechar" o spike sem credencial** — descartado pelo mesmo motivo do Spike 7 (ADR 0007 §8): daria falsa confiança sobre fluxos (OAuth real, Pub/Sub real, webhook real, `history.list` contra uma caixa real) que só se comportam de um jeito específico contra a infraestrutura de verdade.
- **IMAP/SMTP literal em vez da Gmail API** — descartado, ver §8: nenhum caminho de watch/history/Pub/Sub real em IMAP puro; polling seria pior em latência/custo sem ganho.
- **Inventar um framework de RPO/RTO próprio para e-mail** — descartado por instrução explícita do doc 07 §2.19: reaproveitar o framework já fechado para o PreSales (decisão #13), não criar um segundo em paralelo.
- **Excluir fisicamente cada mensagem/anexo/backup individualmente ao invés de crypto-shredding** — descartado: não escala (backups incluem cópias que não são fáceis de localizar e apagar seletivamente) e é mais difícil de auditar/provar como completo; destruir a chave de envelope do tenant é irreversível e verificável em uma única operação.
- **Reimplementar retry/temporização manual em vez de Temporal `sleep`/`continueAsNew`** — descartado pelo mesmo motivo dos Spikes 4/5/7: o motor de execução durável já é um componente validado (ADR 0003), reescrevê-lo por spike introduziria divergência sem ganho.

## 11. Decisão de adiamento (05/08/2026) e próximos passos

**Decisão do proprietário do produto:** o provisionamento do projeto Google Cloud e o teste real contra a API do Google ficam para o mesmo lote de testes consolidado ao final do Gate E já registrado no ADR 0007 §9 (junto de WhatsApp e, presumivelmente, Microsoft 365 — Spike 9, mesma situação esperada). **Não bloqueia** a sequência dos spikes seguintes — o Spike 9 (Microsoft 365) segue imediatamente.

Quando o lote de testes for executado (retomada deste spike especificamente):

1. Proprietário do produto provisiona o projeto Google Cloud (OAuth Client, Gmail API + Calendar API habilitadas, tópico Pub/Sub com `gmail-api-push@system.gserviceaccount.com` autorizado, assinatura push com OIDC) e decide o túnel HTTPS — roteiro completo em `prototype/packages/spike-08-google-workspace/README.md`.
2. Preencher `.env` a partir de `.env.example`.
3. Rodar, nesta ordem: `prove:oauth-url` → completar consentimento manual → `prove:oauth-token-exchange <code>` (obtém o refresh token) → `prove:gmail-watch` → `prove:calendar-watch` → subir `pubsub:serve` atrás do túnel e cadastrar a URL na assinatura push/no canal do Calendar → `start:watch-renewal-workflow`/`check:watch-renewal-workflow` (com `pnpm worker` rodando).
4. Atualizar este ADR com os resultados reais (status → "aceito") e marcar o Spike 8 como concluído (não mais "adiado") em `design/gate-e-painel-spikes.html`.
5. Confirmar, no critério de saída do Gate E (doc 09 §5), que o teste real deste spike (e dos demais adiados pela mesma razão) foi concluído antes de autorizar o PRD executável.
