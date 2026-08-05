# ADR 0009 — Microsoft 365: OAuth/admin consent (Entra ID), subscriptions/delta (Graph), shared mailbox, throttling, e a decisão de retenção/criptografia de e-mail REAPROVEITADA do ADR 0008

**Status:** proposto — arquitetura fechada, scaffold técnico completo, decisão de retenção/criptografia de e-mail REAPROVEITADA do ADR 0008 (não reaberta); teste real contra o Microsoft Graph PENDENTE, adiado por decisão do proprietário do produto (05/08/2026, mesma decisão registrada nos ADRs 0007 §9 e 0008 §11) para o mesmo lote de testes consolidado ao final do Gate E — não bloqueia a sequência dos demais spikes.
**Data:** criada em 05 de agosto de 2026, decisão de adiamento registrada no mesmo dia
**Spike:** Gate E, Spike 9 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 3 — Integrações externas) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22, **"Spike 06"** (numeração dos dois documentos NÃO bate para este spike — confirmado antes de começar; mesma situação já registrada para MCP/Spike 6, ADR 0006, e para Google Workspace/Spike 8, ADR 0008). Terceiro spike do Grupo 3, sem dependência de nenhum spike anterior.

---

## 1. Contexto

Terceiro spike do Grupo 3 — Integrações externas, imediatamente após o Google Workspace (Spike 8, ADR 0008), que já havia antecipado (ADR 0008 §11) esta mesma situação para o Microsoft 365. Doc 07 §2.19 já fechou a profundidade da integração — inbox completo, não só agenda/reuniões — e o doc 09 §3 explicita que este spike segue a **mesma profundidade e a MESMA decisão de retenção/criptografia do Spike 8, adaptada ao Graph API da Microsoft**: não é uma segunda decisão, é a mesma decisão aplicada a um segundo provedor.

Protótipo de validação isolado em `prototype/packages/spike-09-microsoft-365` (não é o backend de produção do Gate F, mesmo padrão dos Spikes 2–8). Depende de workspace de `spike-08-google-workspace` (`"spike-08-google-workspace": "workspace:*"`, `package.json`) — mesmo padrão já usado pelo Spike 7 para depender de `spike-05-ai-runtime` — para reaproveitar, por IMPORT direto (não reimplementação), duas peças já provadas: a função de temporização de renovação (`src/gmail/watchRenewal.ts`) e o motor de decisão de retenção/criptografia (`src/privacy/retentionPolicy.ts`).

## 2. Critérios avaliados (doc 09 §3 + doc 06 §22, Spike 06)

OAuth (Authorization Code flow); admin consent; subscriptions; renewal; delta; shared mailbox; calendar; throttling. Mais, por exigência do handoff deste spike (não listada como bullet próprio no doc 06 §22 "Spike 06", mas herdada do doc 09 §3 e da profundidade fechada no doc 07 §2.19): a confirmação de que a decisão de retenção/criptografia de e-mail foi reaproveitada do ADR 0008, não reaberta (§6).

## 3. Bloqueio real — nenhuma credencial provisionada

Mesma natureza de bloqueio dos Spikes 7 e 8 (ADR 0007 §3, ADR 0008 §3): **nenhuma credencial Microsoft 365/Entra ID reaproveitável em nenhum lugar do ecossistema**. Checado antes de escrever qualquer código (05/08/2026):

- `home-comercial-01` (PreSales) — nenhuma referência a App Registration, Entra ID, Azure ou Microsoft Graph em `.env*`, código ou variáveis de ambiente do processo.
- `saasmanager-01` (CMSaaS) — idem.
- `cmcrm-dev-01` (este repositório) — idem, nenhuma variável `MS_*`/`AZURE_*`/`GRAPH_*` no ambiente ou em arquivos do repositório.

Decisão explícita, reafirmando a mesma dos Spikes 7 e 8: **não mockar a chamada real ao Microsoft Graph.** O trabalho foi dividido em (a) tudo que pode ser provado de verdade sem credencial (§4) e (b) o que fica pronto para rodar assim que a credencial existir (§5).

## 4. O que já está provado de verdade, sem nenhuma credencial Microsoft 365/Entra ID

36 testes automatizados (`pnpm test`, `test/`) + 8 scripts `prove:*` rodando de ponta a ponta, sem mock do Graph:

### 4.1 OAuth — Authorization Code flow (`src/oauth/client.ts`, `buildAuthUrl`)

Construção real da URL de autorização via `@azure/msal-node` (`ConfidentialClientApplication.getAuthCodeUrl`, sem chamada de rede) — mesma decisão de usar o SDK oficial do provedor já tomada no Spike 8 (`googleapis`). Confirma authority por tenant (`login.microsoftonline.com/{tenantId}` — diferente do authority único e fixo do Google), `prompt=consent`, os 6 escopos delegados corretos (`offline_access`, `openid`, `profile`, `Mail.ReadWrite`, `Mail.Send`, `Mail.ReadWrite.Shared`, `Calendars.ReadWrite`) e `state` preservado. `pnpm prove:oauth-url`. **Pendente:** troca real do `code` por tokens (`exchangeCodeForTokens`) — precisa de App Registration real e de um `code` genuíno (mesma natureza de bloqueio do `code` do Google no Spike 8 e do Embedded Signup no Spike 7).

### 4.2 Admin consent (`src/oauth/client.ts`, `buildAdminConsentUrl`)

Critério que NÃO existe no Spike 8/Google. Construção pura da URL do endpoint `/adminconsent` — estruturalmente distinto do `/authorize` usado pelo consentimento delegado: sem parâmetro `scope` na URL (as permissões consentidas são as declaradas no App Registration, não escolhidas ali), confirmado por `pnpm prove:admin-consent-url`. Não coberto pelo `msal-node` (a biblioteca cobre os flows de token, não este endpoint de consentimento de tenant) — montado manualmente, mesmo espírito de "URL pura, sem chamada de rede" do `buildAuthUrl`. **Pendente:** um administrador global/de aplicação real de um tenant de teste precisa efetivamente visitar a URL e aprovar.

### 4.3 Renewal — temporização (`src/graph/subscriptions.ts` + reuso de `spike-08-google-workspace/src/gmail/watchRenewal.ts`)

A FUNÇÃO (`isWatchRenewalDue`, `msUntilNextRenewal`) é importada diretamente do Spike 8, não reimplementada — já desenhada genérica a qualquer expiração em epoch ms. O que muda é o BUFFER: subscriptions do Graph para mail/calendar expiram no máximo em 4230 minutos (~2,94 dias, `MAX_SUBSCRIPTION_LIFETIME_MINUTES`) — bem menos que os 7 dias fixos do watch do Gmail — por isso o buffer de segurança foi recalculado para 6h (`SUBSCRIPTION_RENEWAL_BUFFER_MS`) em vez dos 24h do Spike 8: aplicar o buffer de 24h aqui representaria ~1/3 do ciclo de vida inteiro, desproporcional. 6 testes automatizados (`test/subscriptionRenewalTiming.test.ts`) + `pnpm prove:subscription-renewal-timing`.

### 4.4 Subscriptions — autenticação da notificação (`src/graph/verifyClientState.ts`)

O `clientState` do Graph é estruturalmente O MESMO mecanismo que o `channelToken` do Calendar do Google (Spike 8): segredo compartilhado escolhido por nós, ecoado em toda notificação, comparado em tempo constante — não uma assinatura criptográfica (diferente do Pub/Sub do Gmail, JWT OIDC). Por ser o mesmo mecanismo, a verificação é **reaproveitada por import direto** de `spike-08-google-workspace/src/calendar/verifyChannelToken.ts`, não reimplementada. 4 testes automatizados (`test/verifyClientState.test.ts`) + `pnpm prove:clientstate-verification`.

### 4.5 Delta (`src/graph/delta.ts`)

`decideDeltaSyncStrategy` (mesmo raciocínio de `decideSyncStrategy` do Spike 8, reescrito — não importado — porque o sinal de invalidação é um contrato HTTP diferente) e `isResyncRequiredError`: o Graph sinaliza token de delta expirado/inválido com `410 Gone` + `error.code: "resyncRequired"`, diferente do `404` simples do Gmail. 7 testes automatizados (`test/deltaSyncStrategy.test.ts`) + `pnpm prove:delta-resync-decision`. **Pendente:** `fetchDeltaPage` real (`pnpm prove:delta-sync`) — precisa de access token real de uma mailbox real.

### 4.6 Shared mailbox (`src/mailbox/sharedMailboxPolicy.ts`)

Critério que NÃO existe no Spike 8/Google — modelagem completa de dois modos de acesso: **delegado** (`Mail.ReadWrite.Shared`, usuário com "Full Access" concedido no Exchange Online, caminho `/users/{upn}/...`) e **de aplicação** (client credentials via admin consent, sem usuário — que por padrão alcança QUALQUER mailbox do tenant, exigindo uma **Application Access Policy** no Exchange Online para restringir o escopo real, achado de segurança documentado, não teórico). `resolveMailboxScope`/`resolveMailboxResourcePath` são lógica pura, testável sem nenhuma credencial. 7 testes automatizados (`test/sharedMailboxPolicy.test.ts`) + `pnpm prove:shared-mailbox-routing`.

### 4.7 Calendar (`src/calendar/client.ts`)

Mesmo padrão do Spike 8 (eventos, não só leitura) — cliente fino sobre `graphRequest`, reaproveitando `resolveMailboxResourcePath` para suportar tanto calendário próprio quanto de caixa compartilhada. **Pendente:** chamadas reais (`listEvents`/`createEvent`) — precisam de access token real.

### 4.8 Throttling (`src/graph/errors.ts`, `src/graph/httpClient.ts`)

Critério que NÃO existe explicitamente no Spike 8/Google. `parseRetryAfterSeconds` interpreta o header `Retry-After` do Graph nos dois formatos previstos pela RFC (segundos — formato real observado do Graph — e data HTTP absoluta), com fallback conservador (30s, nunca 0) quando ilegível. `graphRequest` converte qualquer `429`/`503` em `GraphThrottledError` carregando o valor exato em ms, no único lugar do código que fala HTTP com o Graph — nenhum chamador (mail/calendar/subscriptions/delta) precisa tratar throttling individualmente. 7 testes automatizados (`test/throttling.test.ts`) + `pnpm prove:throttling-retry-after`.

### 4.9 Privacidade — reuso confirmado do motor de retenção/criptografia (`src/privacy/retentionPolicy.ts`)

Ver §6 para o registro completo da confirmação de reaproveitamento. 5 testes automatizados (`test/retentionPolicyReuse.test.ts`) + `pnpm prove:retention-policy-reuse` confirmam que o comportamento consumido aqui é idêntico ao já fechado no ADR 0008 §6 para o Google Workspace.

## 5. O que depende de credencial real — nenhuma prova ainda

- **OAuth (troca de código)** — `exchangeCodeForTokens` implementado, precisa de App Registration real e de um `code` genuíno do fluxo de consentimento.
- **Admin consent end-to-end** — precisa de um tenant Microsoft 365/Entra ID de teste e de um usuário administrador visitando a URL real.
- **Subscriptions end-to-end** (`prove:subscription-create`) — precisa de access token real + `notificationUrl` público respondendo ao handshake de validação síncrono do Graph (`src/graph/notificationServer.ts`) — mesma exigência de túnel HTTPS do Spike 8.
- **Delta end-to-end** (`prove:delta-sync`) — precisa de access token real de uma mailbox real.
- **Renovação end-to-end via Temporal** (`start:renewal-workflow`/`check:renewal-workflow`) — o workflow em si (temporização, `continueAsNew`, tratamento de throttling via `ApplicationFailure.nextRetryDelay`) roda e é typecheck-limpo, mas a Activity de renovação real precisa das credenciais acima.
- **Shared mailbox end-to-end, modo aplicação** — precisa de admin consent de permissão de aplicação E de uma Application Access Policy real configurada no Exchange Online (§4.6) — sem a segunda, o teste seria tecnicamente "real" mas operacionalmente inseguro (acesso irrestrito ao tenant), por isso as duas são pré-requisito conjunto, não sequencial.
- **Calendar real** (`listEvents`/`createEvent`) — precisa de access token real.
- **Throttling contra o limite real do Graph** — a lógica de parsing/conversão está provada (§4.8); falta observar um `429` genuíno em carga real, que só é reproduzível contra a infraestrutura de verdade.

## 6. Decisão de retenção/criptografia de e-mail — REAPROVEITADA do ADR 0008 §6, explicitamente NÃO reaberta

Este spike **não inventa, não ajusta e não reinterpreta** a decisão de retenção/criptografia de e-mail. O motor de decisão (`resolveEmailRetentionAction`, `resolveEncryptionPolicy`, `PlanSlaTier`) é **importado por dependência de workspace** de `spike-08-google-workspace/src/privacy/retentionPolicy.ts` — `src/privacy/retentionPolicy.ts` deste pacote é um re-export literal (ver o comentário desse arquivo), não uma segunda implementação.

Justificativa de por que isso é seguro fazer sem reabrir a decisão: o motor do Spike 8 já foi desenhado **agnóstico a provedor** desde o início — nenhuma das interfaces (`PlanSlaTier`, `EmailRetentionInput`, `EmailRetentionDecision`, `EncryptionPolicy`) menciona Gmail, Google, Graph ou Microsoft. `PlanSlaTier` é um INPUT que vem do CMSaaS (doc 07 decisão #13), não de nenhum provedor de e-mail. A decisão de negócio — reter enquanto o contrato está ativo, anonimizar/excluir após o prazo de graça clampado ao teto do plano, criptografia em repouso uniforme (AES-256-GCM, chave por tenant) independente do plano, exclusão real via crypto-shredding — se aplica a "conteúdo de e-mail deste tenant", uma categoria que não distingue se o e-mail veio do Gmail ou do Outlook. Confirmado, não apenas assumido: `test/retentionPolicyReuse.test.ts` e `pnpm prove:retention-policy-reuse` rodam os MESMOS cenários do `prove:retention-policy` do Spike 8 contra o import deste pacote, com resultado idêntico.

**Por que reaproveitar por import de workspace em vez de extrair um terceiro pacote compartilhado** (`shared-*`): a alternativa foi considerada (sugerida no handoff deste spike) e descartada por ora — o único outro consumidor até este momento é o próprio Spike 8; promover para um pacote compartilhado agora seria abstração especulativa sem uma segunda necessidade real ainda validada. O padrão de dependência direta via `workspace:*` já é precedente estabelecido no repositório (Spike 7 → `spike-05-ai-runtime`). Se um terceiro provedor de e-mail/calendário for adicionado no futuro e repetir esta mesma necessidade, a extração deixa de ser especulativa e deve ser revisitada.

## 7. Subscriptions, delta, renewal — mecanismo técnico do Graph (achado real: um mecanismo unificado, mas com particularidades sem equivalente no Google)

Diferente do Google (Spike 8, ADR 0008 §7 — Gmail e Calendar usam DOIS mecanismos de notificação estruturalmente diferentes entre si), o Graph usa **um único mecanismo** (`POST /subscriptions`) para qualquer recurso assinável. Mas isso não significa "mais simples" — traz particularidades próprias, registradas aqui porque não têm equivalente direto em nenhum dos dois lados do Google:

| | Gmail (`users.watch`) | Calendar do Google (`events.watch`) | Microsoft Graph (`/subscriptions`) |
|---|---|---|---|
| Endpoint de criação/renovação | Mesmo endpoint para ambos | Endpoint próprio, sem "renovar" (só parar+recriar) | Endpoint único para qualquer recurso; renovação é um verbo próprio (`PATCH /subscriptions/{id}`) |
| Autenticação da notificação | JWT OIDC assinado (Pub/Sub) | Token compartilhado (`channelToken`) | Token compartilhado (`clientState`) — mecanismo IGUAL ao Calendar do Google |
| Handshake antes de aceitar | Nenhum | Nenhum | **Handshake síncrono de validação** (`?validationToken=`, responder em 10s) — sem equivalente no Google |
| Formato da notificação | Um evento por request | Um evento por request | **Lote** (`{ value: [...] }`, array) — pode agrupar notificações de assinaturas diferentes |
| Expiração | Teto fixo de 7 dias | Não documentada como teto fixo | Teto fixo de 4230 min (~2,94 dias) para mail/calendar — bem mais curto que o Gmail |
| Sincronização incremental | `history.list` + `historyId` (número) | `events.list` + `syncToken` | `/delta` + `@odata.deltaLink` (URL opaca inteira) |
| Sinal de "token velho demais" | `404` | (não documentado como teto fixo, N/A) | `410 Gone` + `error.code: "resyncRequired"` |

**Renovação:** implementada como um workflow Temporal de longa duração (`src/workflows/workflows.ts`, `subscriptionRenewalWorkflow`), mesmo desenho do `watchRenewalWorkflow` do Spike 8 (`sleep` + `continueAsNew`, task queue própria `cmcrm-spike09-microsoft-365`), reaproveitando a função de temporização do Spike 8 com o buffer recalculado (§4.3).

## 8. Shared mailbox — achado de segurança real (não teórico)

Um grant de permissão de APLICAÇÃO (`Mail.ReadWrite`, sem usuário, via admin consent) no Microsoft Graph, por padrão, alcança **qualquer mailbox do tenant inteiro** — não apenas a caixa compartilhada que a integração precisa. Isso é documentado pela própria Microsoft e é modelado explicitamente em `src/mailbox/sharedMailboxPolicy.ts`: `resolveMailboxScope` sempre retorna `requiresApplicationAccessPolicy: true` para o modo `application-shared`, e o README/ADR registram a exigência operacional de uma **Application Access Policy** no Exchange Online (`New-ApplicationAccessPolicy`) restringindo esse grant só às caixas realmente necessárias. Para um CRM B2B multi-tenant como o CMCRM, isso é uma exigência de segurança, não uma opção de configuração — sem ela, uma integração pensada para acessar a caixa de vendas de um cliente teria, tecnicamente, acesso de leitura/escrita à caixa pessoal de qualquer funcionário daquele tenant. O modo delegado (`Mail.ReadWrite.Shared`) não tem esse risco, porque a autorização de fundo (o usuário realmente ter "Full Access" na caixa) é decidida pelo Exchange Online, não pelo escopo do Graph.

## 9. Throttling — por que o backoff exponencial genérico dos Spikes 4/5/7/8 não é suficiente aqui

O Graph aplica rate limiting agressivo por tenant/aplicação e sempre devolve `Retry-After` (segundos) em `429`/`503` — documentado pela Microsoft como valor a ser honrado literalmente. A política de retry já usada nos Spikes 4/5/7/8 (`proxyActivities` com backoff exponencial fixo) é correta para falhas transitórias genéricas, mas **inadequada especificamente para throttling**: reentregar antes do `Retry-After` só estouraria o mesmo limite de novo; reentregar muito depois desperdiça o primeiro slot livre real. A solução implementada (`src/workflows/activities.ts`, `renewSubscriptionActivity`) converte `GraphThrottledError` em `ApplicationFailure.create({ nextRetryDelay: error.retryAfterMs })` — confirmado suportado pela versão pinada do SDK (`@temporalio/common@1.21.1`, `ApplicationFailureOptions.nextRetryDelay`, verificado nos `.d.ts` instalados antes de escrever o código). O Temporal usa esse valor no lugar do backoff da política só para a PRÓXIMA tentativa, mantendo o número máximo de tentativas e o tempo total da política intactos — reaproveita o motor de retry já validado (ADR 0003), sem reescrevê-lo, só ensinando-o a respeitar um sinal explícito do servidor quando disponível.

## 10. Consequências

- O scaffold em `prototype/packages/spike-09-microsoft-365` (README.md) é o contrato de referência para quem retomar este spike: qual script prova qual critério, o que já roda hoje e o que precisa de credencial.
- Débito técnico documentado, não bloqueante: nenhuma prova real de OAuth/admin consent end-to-end, subscriptions/delta/webhook contra a infraestrutura real do Microsoft Graph, ou renovação real foi feita — a lacuna é exclusivamente falta de credencial, não uma decisão de arquitetura em aberto.
- A decisão de retenção/criptografia de e-mail permanece fechada e agora comprovadamente reaproveitável por um segundo provedor sem retrabalho de lógica — evidência de que o desenho agnóstico a provedor do Spike 8 estava correto.
- O achado de segurança do shared mailbox app-only (§8) precisa ser levado ao runbook de onboarding de qualquer tenant de cliente que use o modo de aplicação — não é suficiente documentar aqui, sem operacionalizar a checagem da Application Access Policy antes de ativar a integração em produção (registrado como pendência para o Gate F, fora do escopo deste spike de validação).
- Painel de Integrações do CMCRM ainda não tem um formulário de cadastro simulado para Microsoft 365 (mesma pendência de UI já registrada para o Google Workspace no Spike 8) — não bloqueia este spike técnico.

## 11. Alternativas descartadas

- **Mockar a chamada real ao Microsoft Graph para "fechar" o spike sem credencial** — descartado pelo mesmo motivo dos Spikes 7 e 8: daria falsa confiança sobre fluxos (OAuth real, admin consent real, handshake de validação real, subscriptions/delta reais contra uma mailbox real) que só se comportam de um jeito específico contra a infraestrutura de verdade.
- **Extrair um terceiro pacote compartilhado para `retentionPolicy`/`watchRenewal` em vez de depender diretamente de `spike-08-google-workspace`** — descartado por ora (§6): só há um consumidor adicional até agora; extração seria abstração especulativa. Revisitar se um terceiro provedor repetir a necessidade.
- **Usar o SDK oficial `@microsoft/microsoft-graph-client` em vez de `fetch` puro** — descartado: as chamadas deste spike (mail, calendar, subscriptions, delta) são poucas e uniformes o bastante para não justificar a dependência extra, mesma decisão de custo/benefício já tomada implicitamente para as chamadas REST do WhatsApp no Spike 7. `@azure/msal-node` (OAuth) foi mantido como SDK oficial porque criptografia/assinatura de token não é algo a reimplementar.
- **Reimplementar `decideSyncStrategy`/`isWatchRenewalDue` do zero para o Graph em vez de reaproveitar/adaptar do Spike 8** — descartado parcialmente: `watchRenewalDue`/`msUntilNextRenewal` são reaproveitadas por import direto (mesmo contrato, epoch ms); já `decideDeltaSyncStrategy` foi reescrita (não importada) porque o sinal de entrada é um contrato HTTP genuinamente diferente (`410`+`resyncRequired` vs `404`) — forçar a mesma assinatura de função introduziria acoplamento artificial entre dois contratos de erro que não são a mesma coisa.
- **Permitir permissão de aplicação sem exigir Application Access Policy, por simplicidade de protótipo** — descartado (§8): mesmo em um spike de validação, documentar um caminho de acesso irrestrito ao tenant como "aceitável por enquanto" criaria um precedente perigoso de se copiar para produção sem o guardrail.
- **Reimplementar retry/temporização manual em vez de Temporal `ApplicationFailure.nextRetryDelay`** — descartado pelo mesmo motivo dos Spikes 4/5/7/8: o motor de execução durável já é um componente validado (ADR 0003) que já suporta o caso de uso (retry com delay customizado por tentativa); reescrevê-lo por spike introduziria divergência sem ganho.

## 12. Decisão de adiamento (05/08/2026) e próximos passos

**Decisão do proprietário do produto:** o provisionamento do tenant Microsoft 365/Entra ID e o teste real contra o Microsoft Graph ficam para o mesmo lote de testes consolidado ao final do Gate E já registrado nos ADRs 0007 §9 e 0008 §11 (junto de WhatsApp e Google Workspace). **Não bloqueia** a sequência dos spikes seguintes — o Spike 10 (Documentos e reunião) segue imediatamente.

Quando o lote de testes for executado (retomada deste spike especificamente):

1. Proprietário do produto provisiona um tenant Microsoft 365/Entra ID de teste, o App Registration (Client ID/Secret, permissões delegadas e, se necessário, de aplicação), concede o admin consent, e — se for testar shared mailbox em modo aplicação — configura a Application Access Policy no Exchange Online. Decide o túnel HTTPS — roteiro completo em `prototype/packages/spike-09-microsoft-365/README.md`.
2. Preencher `.env` a partir de `.env.example`.
3. Rodar, nesta ordem: `prove:oauth-url` → completar consentimento manual → `prove:oauth-token-exchange <code>` (obtém o access/refresh token) → `prove:admin-consent-url` (visitar como admin, se for testar modo de aplicação) → subir `notifications:serve` atrás do túnel → `prove:subscription-create` → `prove:delta-sync` → `start:renewal-workflow`/`check:renewal-workflow` (com `pnpm worker` rodando).
4. Atualizar este ADR com os resultados reais (status → "aceito") e marcar o Spike 9 como concluído (não mais "adiado") em `design/gate-e-painel-spikes.html`.
5. Confirmar, no critério de saída do Gate E (doc 09 §5), que o teste real deste spike (e dos demais adiados pela mesma razão) foi concluído antes de autorizar o PRD executável.
