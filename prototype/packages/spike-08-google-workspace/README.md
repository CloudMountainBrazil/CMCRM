# Spike 8 — Google Workspace

**Status: BLOQUEADO (05/08/2026).** Scaffold técnico pronto; nenhum teste contra a API real do
Google foi executado ainda. Mesmo padrão de bloqueio do Spike 7 (ADR 0007 §3): nenhuma
credencial de Google Workspace reaproveitável em nenhum lugar do ecossistema — checado em
`home-comercial-01` (PreSales), `saasmanager-01` (CMSaaS) e no próprio `cmcrm-dev-01`. Precisa
ser provisionada do zero pelo proprietário do produto.

Ver `docs/adr/0008-google-workspace.md` para o registro completo da decisão de arquitetura, da
decisão de retenção/criptografia de e-mail e do bloqueio.

## Como desbloquear

1. Criar (ou reaproveitar) um projeto no Google Cloud Console.
2. Habilitar **Gmail API** e **Google Calendar API** (APIs e serviços > Biblioteca).
3. Configurar a **tela de consentimento OAuth** (External, a menos que o teste seja feito só
   dentro de um Workspace controlado pela CloudMountain — nesse caso Internal simplifica).
4. Criar um **ID do cliente OAuth** tipo "Aplicativo da Web" (APIs e serviços > Credenciais),
   com `http://localhost:8788/oauth/callback` (ou o equivalente do túnel) como URI de redirect
   autorizado. Copiar Client ID e Client Secret.
5. Criar um **tópico Cloud Pub/Sub** (ex.: `cmcrm-gmail-watch`) e conceder o papel **Publicador
   Pub/Sub** à conta de serviço fixa `gmail-api-push@system.gserviceaccount.com` sobre esse
   tópico (documentado pelo Google — não é uma conta que criamos).
6. Expor este host publicamente via túnel HTTPS (ngrok/Cloudflare Tunnel) — `cmcrm-dev-01` está
   em rede privada (192.168.3.0/24).
7. Criar uma **assinatura push** no tópico Pub/Sub apontando para
   `<túnel>/pubsub/gmail`, com autenticação **OIDC** habilitada (audience = o próprio Client ID
   OAuth, reaproveitado como audience — não uma credencial nova).
8. Copiar `.env.example` para `.env` e preencher com os valores reais.
9. Rodar `pnpm prove:oauth-url`, abrir a URL impressa, completar o consentimento com uma conta
   de teste real, capturar o `code` do redirect e rodar
   `pnpm prove:oauth-token-exchange <code>` para obter o `refresh_token` — colar no `.env`.

O painel de Integrações do CMCRM (`design/gate-e-painel-spikes.html`, protótipo Fase 11 — mesmo
padrão do WhatsApp no Spike 7) ainda não tem um formulário de cadastro simulado para Google
Workspace — registrado como pendência de UI, não bloqueia este spike técnico.

## O que já roda hoje, sem nenhuma credencial de Google Workspace

| Comando | Prova | Critério (doc 06 §22, Spike 05) |
|---|---|---|
| `pnpm test` | Dedup, reconciliação, agrupamento por thread, política de retenção/criptografia, temporização de renovação, verificação OIDC do Pub/Sub, verificação do channel token do Calendar — tudo lógica pura ou criptografia real com chaves sintéticas, 100% testes automatizados passando | deduplicação, reconciliação, thread, privacidade, renovação (parcial), Pub/Sub (parcial) |
| `pnpm prove:oauth-url` | Construção real da URL de consentimento (`access_type=offline`, `prompt=consent`, escopos, state) | OAuth (parcial) |
| `pnpm prove:watch-renewal-timing` | Cálculo real de quando renovar, com margem de segurança | renovação (parcial) |
| `pnpm prove:pubsub-oidc` | Verificação criptográfica real de token OIDC contra chave RSA sintética (assinatura válida aceita, audience/issuer errados rejeitados, token expirado rejeitado, assinado por outra chave rejeitado) | Pub/Sub (parcial) |
| `pnpm prove:calendar-channel-token` | Verificação em tempo constante do token de canal do Calendar | watch — calendar (parcial) |
| `pnpm prove:dedup` | Merge de mensagens de duas fontes (sync incremental + reconciliação) sem duplicar | deduplicação |
| `pnpm prove:reconciliation` | Decisão incremental-vs-full-resync + cálculo de diff local/servidor | reconciliação |
| `pnpm prove:thread-grouping` | Agrupamento e ordenação de mensagens por thread | thread |
| `pnpm prove:retention-policy` | Decisão de retenção (retain/anonymize/delete) e política de criptografia em vários cenários de plano/contrato | privacidade |

## O que depende de credencial real (nenhuma prova ainda)

| Comando | Precisa de | Critério (doc 06 §22, Spike 05) |
|---|---|---|
| `pnpm prove:oauth-token-exchange <code>` | Client ID/Secret + `code` real do redirect de consentimento | OAuth (consentimento, refresh) |
| `pnpm prove:gmail-watch` | Refresh token real + tópico Pub/Sub real | watch, Pub/Sub, history (end-to-end) |
| `pnpm prove:calendar-watch` | Refresh token real + túnel HTTPS público | watch — calendar, calendar |
| `pnpm pubsub:serve` + túnel | Audience OIDC real configurada na assinatura push | Pub/Sub (prova real end-to-end) |
| `pnpm start:watch-renewal-workflow` / `check:watch-renewal-workflow` | Watch/canal reais já registrados + worker rodando (`pnpm worker`) | renovação (end-to-end) |

## Mecanismo de notificação — Gmail vs. Calendar (achado real, não são a mesma coisa)

Apesar de ambos usarem o nome "watch", os dois mecanismos de notificação são estruturalmente
diferentes — documentado aqui porque é fácil supor (errado) que são o mesmo padrão:

- **Gmail** (`users.watch`) publica em um **tópico Cloud Pub/Sub**; uma assinatura push do
  Pub/Sub entrega a notificação ao nosso endpoint via POST, autenticada por um **token OIDC
  assinado** no header `Authorization: Bearer` — verificação criptográfica contra a chave
  pública do Google (`src/pubsub/verifyPushToken.ts`).
- **Calendar** (`events.watch`) entrega direto por **webhook HTTP**, autenticado por um
  **token compartilhado que nós mesmos escolhemos** ao criar o canal (`requestBody.token`),
  ecoado de volta no header `X-Goog-Channel-Token` — comparação em tempo constante, não uma
  assinatura (`src/calendar/verifyChannelToken.ts`).

Nenhum dos dois payloads de notificação diz O QUE mudou — só QUE algo mudou. O passo seguinte é
sempre uma chamada de leitura: `history.list` (Gmail, incremental via `historyId`) ou
`events.list` com `syncToken` (Calendar).

## Renovação

Gmail documenta um teto fixo de 7 dias para qualquer watch, independente do que for pedido. O
Calendar não documenta um teto fixo — a única fonte confiável é o campo `expiration` devolvido
pela própria chamada. Por isso `src/gmail/watchRenewal.ts` não assume nenhum número fixo: lê o
`expiration` (epoch ms) de qualquer um dos dois mecanismos e decide "renovar" com uma margem de
segurança de 24h antes do vencimento real — a mesma função é reaproveitada pelos dois canais
(`src/workflows/workflows.ts`), não duas implementações separadas. Orquestrado por um workflow
Temporal de longa duração com `continueAsNew` (mesmo servidor já validado nos Spikes 4/5/7).

## Retenção e criptografia de e-mail (decisão fechada por este spike)

Ver ADR 0008 §6 para o registro completo. Resumo: retenção segue a política padrão já fechada
(doc 07 decisão #6) aplicada a e-mail — retém enquanto o contrato está ativo, anonimiza ou exclui
(configurável por organização) depois do prazo de graça pós-encerramento. Criptografia em
repouso (AES-256-GCM, chave por tenant) é exigida sempre, independente do plano; os parâmetros
operacionais em volta dela (RPO/RTO de backup, cadência de rotação de chave) vêm do plano/SLA
gerido centralmente pelo CMSaaS (doc 07 decisão #13) — não inventados aqui.
