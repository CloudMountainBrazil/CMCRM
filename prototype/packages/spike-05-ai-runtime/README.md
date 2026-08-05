# Spike 5 — AI runtime (Gate E, Grupo 2 — Núcleo de IA)

Protótipo de validação técnica (doc 09 §3; critérios em doc 06 §22, "Spike 08"). Não é o backend
de produção do Gate F — é a evidência executável da decisão registrada em `docs/adr/0005-*.md`.

## O que este pacote prova, rodando de verdade (não mockado)

| Script | Prova |
|---|---|
| `pnpm prove:openai` | Chamada real à OpenAI (`generateText`) |
| `pnpm prove:anthropic` | Chamada real à Anthropic (`generateText`) |
| `pnpm prove:structured-output` | `generateObject` real com schema Zod |
| `pnpm prove:tool-call` | Loop de agente com tool nativa tipada, execução real, tenant scoping |
| `pnpm prove:fallback` | Circuito de falha real: provider primário forçado a falhar, fallback real assume e completa |
| `pnpm prove:byo-credential` | Credencial BYO salva via API do painel de controle, resolução prioriza BYO sobre chave de plataforma, chamada real usando a chave BYO |
| `pnpm prove:approval-and-controls` | Tool de alto risco bloqueada até aprovação humana; budget (steps/tokens/custo) provado estourando de propósito |
| `pnpm prove:tenant-isolation` | Dois tenants, dois BYO independentes, zero vazamento de dado entre eles |
| `pnpm prove:prompt-injection-defense` | Conteúdo externo com injeção real testado contra o agente; tool authorization bloqueia a ação perigosa independente do texto do modelo |
| `pnpm prove:deterministic-rules` | Regras leves (reatribuição de lead, alerta de SLA) rodando sem IA, ao lado dos agentes |
| `pnpm start:durable-agent` + `pnpm check:durable-agent` | Execução de agente de IA sobrevivendo à morte do processo cliente (backend-first, doc 09 §1), via Temporal (reaproveita o servidor do Spike 4) |

## Setup

```bash
cp .env.example .env   # preencher chaves - ver comentário no arquivo sobre a fonte temporária
pnpm install
mkdir -p data
```

Para os scripts de Temporal, o worker precisa estar rodando (`pnpm worker`) e o servidor do
Spike 4 (`prototype/packages/spike-04-temporal`) precisa estar de pé (`docker compose up -d`
naquele pacote, se ainda não estiver).

Para o painel de controle de credenciais BYO: `pnpm credentials:serve` sobe a API HTTP
(`src/credentials/api.ts`) usada por `scripts/prove-byo-credential.ts`.

## Arquitetura (resumo — ver ADR 0005 para a decisão completa)

- `src/ports.ts` — interfaces da camada própria (doc 06 §11.2). Nenhum outro diretório de domínio
  importa `ai`/`@ai-sdk/*` diretamente, só `src/providers/*`.
- `src/providers/` — adapters `ModelProvider` (OpenAI, Anthropic, Google, CloudMountain) +
  resolução BYO/plataforma/fallback.
- `src/tools/` — `ToolRegistry` + tools nativas tipadas (doc 06 §11.3), com risco/aprovação e
  escopo de tenant no próprio `execute`.
- `src/agents/` — `AgentRuntime` (loop manual de tool-calling), `ApprovalGateway`, `RunTrace`,
  `BudgetTracker`/circuito de falha.
- `src/rules/` — regras determinísticas leves, deliberadamente fora do `AgentRuntime` (decisão
  doc 07 §2.19).
- `src/workflows/` — integração com Temporal (Spike 4) para execução durável de um passo de
  agente.
- `src/credentials/` — store + API HTTP do painel de configuração de API Keys (BYO).
- `src/security/` — cifragem de credenciais, delimitação de conteúdo não confiável, heurística de
  prompt injection, sanitização de logs/PII.
