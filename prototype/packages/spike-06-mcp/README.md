# Spike 6 — MCP (Gate E, Grupo 2 — Núcleo de IA)

Protótipo de validação técnica (doc 09 §3; critérios em doc 06 §22, "Spike 09"). Não é o backend
de produção do Gate F — é a evidência executável da decisão registrada em `docs/adr/0006-*.md`.

Depende do Spike 5 (`packages/spike-05-ai-runtime`) - importado como dependência de workspace
(`spike-05-ai-runtime: workspace:*`), reaproveitando `ports.ts`, `tools/registry.ts`,
`tools/crm-tools.ts`, `agents/runtime.ts`, `agents/approval.ts`, `providers/anthropic.ts` e
`security/sanitize.ts` diretamente - nenhum mecanismo de autorização/trace/tenant foi duplicado.

## O que este pacote prova, rodando de verdade (não mockado)

**Direção A — o CMCRM expõe um servidor MCP próprio** (`src/server/*`, montado em `/mcp/v1`):

| Script | Prova |
|---|---|
| `pnpm prove:tool-discovery` | Cliente MCP externo real descobre as 3 tools expostas via `tools/list`; confirma que tools de alto risco/internas do Spike 5 nunca aparecem |
| `pnpm prove:streamable-http-call` | 2 `tools/call` reais via Streamable HTTP, dado real do CRM fake do Spike 5 |
| `pnpm prove:tenant-isolation` | Listagem por tenant, tentativa cross-tenant explícita bloqueada, API key desconhecida rejeitada com 401 antes de qualquer tool rodar |
| `pnpm prove:audit-trail` | Trilha JSONL real (sucesso/erro/rejeição de auth), lida de volta do disco, sem nenhuma API key em texto puro |
| `pnpm prove:versioning` | Path de transporte versionado (`/mcp/v1`), negociação real de `protocolVersion` no handshake `initialize` (inclusive achado real de fallback quando a versão pedida não existe), versão de contrato por tool no `title` |

**Direção B — o CMCRM consome um servidor MCP de terceiro** (`src/external-server/thirdPartyMcpServer.ts`, `src/adapters/externalMcpToolSource.ts`):

| Script | Prova |
|---|---|
| `pnpm prove:consume-external-server` | Tool remota descoberta e adaptada para `ToolDefinition`, registrada no mesmo `ToolRegistry` do Spike 5 ao lado de uma tool nativa, chamada pelo mesmo `.execute()` |
| `pnpm prove:agent-uses-external-mcp-tool` | Chamada REAL à Anthropic: o `AgentRuntime` do Spike 5, sem nenhuma alteração de código, decide sozinho chamar a tool de origem MCP externa dentro do mesmo loop (allowlist/budget/trace) usado para tools nativas |

## Setup

```bash
cp .env.example .env   # ANTHROPIC_API_KEY reaproveitada do Spike 5 (ver ADR 0005 §1)
pnpm install
mkdir -p data
```

`prove:agent-uses-external-mcp-tool` é o único script com custo real de API (uma chamada curta à
Anthropic Claude Haiku 4.5, centavos de dólar). Todos os outros scripts não fazem nenhuma chamada
a modelo de IA - só protocolo MCP real sobre loopback HTTP.

## Arquitetura (resumo — ver ADR 0006 para a decisão completa)

- `src/server/tenantAuth.ts` — API keys por tenant + `OAuthTokenVerifier` real da SDK
  (`requireBearerAuth`), nunca uma checagem de header feita à mão.
- `src/server/cmcrmMcpServer.ts` — `McpServer` com um allowlist de tools **mais estreito** que o
  interno (exclui tools de alto risco/handoff); cada tool exposta delega para o `execute` nativo
  do Spike 5, sem reimplementar nada.
- `src/server/httpServer.ts` — Streamable HTTP real (`StreamableHTTPServerTransport`, modo JSON),
  auth obrigatória antes do transporte MCP.
- `src/server/auditLog.ts` — JSONL append-only, sanitizado com `sanitizeObjectForLog` do Spike 5.
- `src/external-server/thirdPartyMcpServer.ts` — servidor MCP simulando um terceiro, fora do
  CMCRM, fronteira de confiança própria.
- `src/adapters/externalMcpToolSource.ts` — adapter que transforma qualquer tool de um servidor
  MCP externo numa `ToolDefinition` do Spike 5, plugável no mesmo `ToolRegistry`.
