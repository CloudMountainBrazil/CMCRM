# Spike 9 — Microsoft 365

**Status: BLOQUEADO (05/08/2026).** Scaffold técnico pronto; nenhum teste contra o Microsoft
Graph real foi executado ainda. Mesmo padrão de bloqueio dos Spikes 7 e 8 (ADR 0007 §3, ADR 0008
§3): nenhuma credencial Microsoft 365/Entra ID reaproveitável em nenhum lugar do ecossistema —
checado em `home-comercial-01` (PreSales), `saasmanager-01` (CMSaaS) e no próprio `cmcrm-dev-01`
(05/08/2026). Precisa ser provisionada do zero pelo proprietário do produto.

Ver `docs/adr/0009-microsoft-365.md` para o registro completo da decisão de arquitetura, da
confirmação de que a decisão de retenção/criptografia de e-mail foi REAPROVEITADA do ADR 0008
(não reaberta), e do bloqueio.

**Numeração:** este é o Spike 9 do doc 09 §3 (Gate E), mas o "Spike 06" do doc 06 §22 — a
numeração dos dois documentos NÃO bate para este spike, mesma situação já registrada para
MCP (doc 09 Spike 6 / doc 06 Spike 09, ADR 0006) e para Google Workspace (doc 09 Spike 8 / doc
06 Spike 05, ADR 0008).

## Como desbloquear

1. Ter (ou provisionar) um tenant Microsoft 365 ou Entra ID de teste.
2. Criar um **App Registration** no Entra ID (portal.azure.com > Microsoft Entra ID > Registros
   de aplicativo > Novo registro), tipo "Web", com `http://localhost:8888/oauth/callback` (ou o
   equivalente do túnel) como URI de redirecionamento. Copiar Client ID (Application ID) e
   Tenant ID; gerar um Client Secret (Certificados e segredos).
3. Adicionar as **permissões de Microsoft Graph** (API permissions): delegadas `Mail.ReadWrite`,
   `Mail.Send`, `Mail.ReadWrite.Shared`, `Calendars.ReadWrite`, `offline_access`; e, se for testar
   o modo de aplicação para caixa compartilhada, a permissão de aplicação `Mail.ReadWrite`.
4. **Conceder consentimento de administrador do tenant** para essas permissões — ou pelo botão
   "Conceder consentimento de administrador" no próprio portal, ou visitando a URL impressa por
   `pnpm prove:admin-consent-url` logado como administrador global/de aplicação do tenant. Sem
   isso, usuários individuais ainda veriam a tela de consentimento por escopo (funcional, mas não
   é o fluxo real de uma integração B2B pré-aprovada pelo tenant do cliente).
5. Se for testar o critério "shared mailbox" no modo de aplicação: criar uma
   **Application Access Policy** no Exchange Online (PowerShell,
   `New-ApplicationAccessPolicy -AppId <client-id> -PolicyScopeGroupId <grupo-com-a-caixa> -AccessRight RestrictAccess`)
   restringindo o token de aplicação só à(s) caixa(s) compartilhada(s) necessária(s) — sem isso,
   o grant de aplicação `Mail.ReadWrite` alcança QUALQUER mailbox do tenant (ver
   `src/mailbox/sharedMailboxPolicy.ts` e o ADR, seção "shared mailbox").
6. Expor este host publicamente via túnel HTTPS (ngrok/Cloudflare Tunnel) — `cmcrm-dev-01` está
   em rede privada (192.168.3.0/24), o Graph não alcança este host diretamente.
7. Copiar `.env.example` para `.env` e preencher com os valores reais.
8. Rodar `pnpm prove:oauth-url`, abrir a URL impressa, completar o consentimento com uma conta
   de teste real, capturar o `code` do redirect e rodar
   `pnpm prove:oauth-token-exchange <code>` para obter o access/refresh token.
9. Rodar `pnpm notifications:serve` atrás do túnel, depois `pnpm prove:subscription-create` —
   o Graph faz o handshake de validação síncrono contra a URL pública antes de aceitar.

O painel de Integrações do CMCRM (`design/gate-e-painel-spikes.html`) ainda não tem um formulário
de cadastro simulado para Microsoft 365 (mesma pendência de UI já registrada para o Google
Workspace no Spike 8) — não bloqueia este spike técnico.

## O que já roda hoje, sem nenhuma credencial Microsoft 365/Entra ID

| Comando | Prova | Critério (doc 06 §22, Spike 06) |
|---|---|---|
| `pnpm test` | Temporização de renovação (reaproveitada do Spike 8), verificação de clientState (reaproveitada do Spike 8), decisão de resync do delta, roteamento de shared mailbox, parsing de Retry-After, reuso do motor de retenção/criptografia — tudo lógica pura ou reaproveitamento direto, 100% testes automatizados passando, sem mock da API do Graph | renewal, subscriptions (parcial), delta (parcial), shared mailbox, throttling, privacidade (reaproveitada) |
| `pnpm prove:oauth-url` | Construção real da URL de Authorization Code flow (authority por tenant, escopos, state, `prompt=consent`) via `@azure/msal-node` | OAuth (parcial) |
| `pnpm prove:admin-consent-url` | Construção real da URL de consentimento de administrador (`/adminconsent`, endpoint distinto de `/authorize`, sem `scope` na URL) | admin consent |
| `pnpm prove:subscription-renewal-timing` | Cálculo real de quando renovar uma subscription do Graph, com buffer recalculado para o ciclo de vida bem mais curto (~2,94 dias) que o watch do Gmail (7 dias) | renewal |
| `pnpm prove:clientstate-verification` | Verificação em tempo constante do `clientState`, reaproveitada literalmente do `verifyCalendarChannelToken` do Spike 8 | subscriptions (parcial) |
| `pnpm prove:delta-resync-decision` | Detecção do sinal específico do Graph (`410 Gone` + `resyncRequired`, distinto do 404 do Gmail) + decisão incremental-vs-full-resync | delta |
| `pnpm prove:shared-mailbox-routing` | Resolução do modo de acesso (own / delegated-shared / application-shared) e do caminho `/me/...` vs `/users/{upn}/...`, incluindo a exigência de Application Access Policy no modo de aplicação | shared mailbox |
| `pnpm prove:throttling-retry-after` | Parsing do header `Retry-After` (segundos e data HTTP absoluta), com fallback conservador quando ilegível | throttling |
| `pnpm prove:retention-policy-reuse` | Confirma que a decisão de retenção/criptografia consumida aqui é a MESMA do Spike 8 (ADR 0008 §6), não uma reimplementação | privacidade (reaproveitada) |

## O que depende de credencial real (nenhuma prova ainda)

| Comando | Precisa de | Critério (doc 06 §22, Spike 06) |
|---|---|---|
| `pnpm prove:oauth-token-exchange <code>` | App Registration real + `code` real do redirect de consentimento | OAuth (Authorization Code flow, refresh) |
| Visitar a URL de `prove:admin-consent-url` com um admin do tenant | Tenant Microsoft 365/Entra ID de teste + usuário administrador | admin consent (end-to-end) |
| `pnpm prove:subscription-create` | Access token real + `notificationUrl` público respondendo ao handshake de validação | subscriptions (end-to-end) |
| `pnpm notifications:serve` + túnel | `MS_GRAPH_CLIENT_STATE` real cadastrado na subscription | subscriptions (prova real end-to-end) |
| `pnpm prove:delta-sync` | Access token real de uma mailbox real | delta (end-to-end) |
| `pnpm start:renewal-workflow` / `check:renewal-workflow` | Subscription real já criada + worker rodando (`pnpm worker`) | renewal (end-to-end) |
| Qualquer chamada real de mail/calendar em modo `application-shared` | Admin consent de permissão de aplicação + Application Access Policy configurada no Exchange Online | shared mailbox (end-to-end, modo aplicação) |

## Subscriptions, delta, renewal — mecanismo técnico do Graph (achados reais)

Diferente do Google (Spike 8, ADR 0008 §7), onde Gmail e Calendar usam DOIS mecanismos de
notificação estruturalmente diferentes entre si, o Microsoft Graph usa **um único mecanismo**
(`/subscriptions`) para qualquer recurso assinável (mail, calendar, etc.) — mas com
particularidades próprias sem equivalente direto em nenhum dos dois lados do Google:

- **Handshake de validação síncrono**: ao criar/renovar uma subscription, o Graph faz um
  `POST {notificationUrl}?validationToken=...` e exige resposta em até 10s com o token ecoado em
  `text/plain` — nem o Pub/Sub do Gmail nem o webhook do Calendar do Google têm esse passo
  (`src/graph/notificationServer.ts`).
- **Autenticação da notificação**: `clientState` — um segredo compartilhado ecoado em cada
  notificação, comparado em tempo constante. Mecanismo estruturalmente IGUAL ao `channelToken`
  do Calendar do Google — por isso reaproveitado por import direto (`verifyClientState.ts`), não
  reimplementado.
- **Notificação em lote**: o corpo é `{ value: [...] }`, um array — o Graph pode entregar várias
  notificações (de assinaturas diferentes) numa única chamada HTTP, diferente do Gmail/Calendar
  (uma notificação por request).
- **Expiração curta**: no máximo 4230 minutos (~2,94 dias) para mail/calendar, contra os 7 dias
  fixos do watch do Gmail — a FUNÇÃO de temporização de renovação (`msUntilNextRenewal`,
  `isWatchRenewalDue`) é reaproveitada literalmente do Spike 8 (já desenhada genérica a qualquer
  expiração em epoch ms), mas o BUFFER de segurança foi recalculado (6h em vez de 24h) porque o
  ciclo de vida é bem mais curto.
- **Renovação de verdade**: diferente do Calendar do Google (que só "para e recria canal"), o
  Graph tem um verbo de renovação (`PATCH /subscriptions/{id}`) — mais parecido com o
  `users.watch` do Gmail (chamar de novo), mas em um endpoint distinto do de criação.
- **Delta query** (`/…/delta`): equivalente ao `history.list` incremental do Gmail, mas o token
  de continuação é uma URL opaca inteira (`@odata.deltaLink`), não um ID curto. O sinal de "token
  velho demais" também é diferente: `410 Gone` + `error.code: "resyncRequired"`, contra o `404`
  simples do Gmail.

## Shared mailbox (critério que NÃO existe no Spike 8/Google)

Ver `src/mailbox/sharedMailboxPolicy.ts` para a modelagem completa e o ADR para o registro da
decisão. Resumo: uma caixa compartilhada não tem identidade OAuth própria — é acessada via
`/users/{upn}/...` em vez de `/me/...`, de duas formas com implicações de segurança bem
diferentes: **delegada** (usuário com "Full Access" concedido no Exchange Online, escopo
`Mail.ReadWrite.Shared`) ou **de aplicação** (client credentials, sem usuário — que por padrão
alcança QUALQUER mailbox do tenant, exigindo uma Application Access Policy no Exchange Online
para restringir o escopo real).

## Throttling (critério que NÃO existe explicitamente no Spike 8/Google)

O Graph aplica rate limiting agressivo e sempre devolve `Retry-After` (segundos) em `429`/`503`.
Diferente do retry genérico por backoff exponencial já usado nos Spikes 4/5/7/8, honrar
exatamente esse valor exige `ApplicationFailure.nextRetryDelay` (Temporal, confirmado suportado
pela versão pinada do SDK) na Activity de renovação — ver `src/workflows/activities.ts` e
`src/graph/errors.ts`.

## Retenção e criptografia de e-mail (REAPROVEITADA do Spike 8, não reaberta)

Ver ADR 0009 (seção de privacidade) e ADR 0008 §6 para o registro completo. Este spike não
inventa nem ajusta a decisão — importa o motor (`resolveEmailRetentionAction`,
`resolveEncryptionPolicy`) por dependência de workspace (`spike-08-google-workspace: workspace:*`)
e confirma, em `test/retentionPolicyReuse.test.ts` e `scripts/prove-retention-policy-reuse.ts`,
que o comportamento é idêntico ao já fechado para o Google Workspace.
