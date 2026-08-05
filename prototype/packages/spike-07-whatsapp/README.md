# Spike 7 — WhatsApp Cloud API

**Status: BLOQUEADO (05/08/2026).** Scaffold técnico pronto; nenhum teste contra a Cloud API
real da Meta foi executado ainda. Diferente do Spike 5 (ADR 0005 §1, chaves de IA reaproveitadas
do CMSaaS), aqui não existe nenhuma credencial de WhatsApp reaproveitável em nenhum lugar do
ecossistema — checado em `home-comercial-01` (PreSales), `saasmanager-01` (CMSaaS) e no próprio
`cmcrm-dev-01`. Precisa ser provisionada do zero pelo proprietário do produto.

Ver `docs/adr/0007-whatsapp-cloud-api.md` para o registro completo da decisão de arquitetura e
do bloqueio.

## Como desbloquear

1. Criar um Meta App tipo **Business** em developers.facebook.com, adicionar o produto
   **WhatsApp** (isso já provisiona um número de teste gratuito).
2. Copiar **App ID** e **App Secret** (App settings > Basic).
3. Criar um **System User** (Business Settings > Users > System Users), associar a WABA de
   teste e gerar um **token de acesso permanente** com escopos `whatsapp_business_messaging` +
   `whatsapp_business_management`.
4. Criar uma **Configuration de Embedded Signup** (WhatsApp > Configuration) e copiar o
   **Configuration ID**.
5. Expor este host publicamente via túnel HTTPS (ngrok/Cloudflare Tunnel) — `cmcrm-dev-01` está
   em rede privada (192.168.3.0/24), a Meta não alcança o host diretamente.
6. Cadastrar a URL do webhook + verify token no Meta App Dashboard (gerar o token com
   `pnpm prove:webhook-signature` como referência de formato, ou qualquer string própria).
7. Copiar `.env.example` para `.env` e preencher com os valores reais.

O painel de Integrações do CMCRM (`/app/admin/integrations/whatsapp`, protótipo) tem um
formulário de cadastro simulado para esses mesmos campos — não persiste nada de verdade, é só o
protótipo Fase 11.

## O que já roda hoje, sem nenhuma credencial de WhatsApp

| Comando | Prova | Critério (doc 09 §3) |
|---|---|---|
| `pnpm test` | Assinatura HMAC do webhook, política de janela de 24h/opt-in, mapeamento de handoff — tudo lógica pura, testes reais passando | webhook (parcial), política |
| `pnpm prove:webhook-signature` | Autoteste da função de assinatura contra payload sintético | webhook (parcial) |
| `pnpm prove:policy-window` | Janela de 24h + opt-in em cenários reais | política |
| `pnpm prove:handoff` | AgentRuntime real (mesmas chaves de IA do Spike 5) decidindo `requestHandoffToHuman` a partir de uma mensagem de WhatsApp simulada | handoff |

## O que depende de credencial real (nenhuma prova ainda)

| Comando | Precisa de | Critério (doc 09 §3) |
|---|---|---|
| `pnpm prove:embedded-signup-exchange <code>` | App ID/Secret + `code` real do popup | Embedded Signup |
| `pnpm webhook:serve` + túnel | App Secret + verify token | webhook (prova real end-to-end) |
| `pnpm prove:send-template` | Token + phone number ID + template aprovado | templates, status (delivery/read chegam depois via webhook) |
| `pnpm prove:media` | Token + phone number ID + URL pública de arquivo | mídia |
| `pnpm prove:number-status` | Token + phone number ID | número comercial |
| `pnpm start:retry-workflow` / `check:retry-workflow` | Token + phone number ID + worker rodando (`pnpm worker`) | retry |

## Modelo híbrido (doc 01 §12.1, decisão já fechada — não reaberta aqui)

- **Número de equipe** → mensagens inbound acionam `runInitialTriage` (`src/handoff/bridge.ts`,
  Agente de Atendimento Inicial, mesmo mecanismo de handoff do Spike 5).
- **Número pessoal do vendedor** → não aciona o agente automatizado; resumo/sugestão de
  rascunho fica fora do escopo deste spike (registrado como trabalho futuro).

## Retry

Não há backoff manual escrito para este spike — a reentrega é a política nativa do Temporal
(`src/workflows/workflows.ts`, `proxyActivities` com `retry`), reaproveitando o mesmo servidor
já validado nos Spikes 4/5 (task queue própria `cmcrm-spike07-whatsapp`).
