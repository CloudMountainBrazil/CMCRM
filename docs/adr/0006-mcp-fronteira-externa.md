# ADR 0006 — MCP como fronteira externa: quando o CMCRM expõe, quando consome, e como convive com as tools nativas do Spike 5

**Status:** aceito
**Data:** 05 de agosto de 2026
**Spike:** Gate E, Spike 6 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 2 — Núcleo de IA) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22 (chamado "Spike 09" no doc 06; a numeração dos dois documentos não bate, ver nota no doc 09). Saída explícita a validar: doc 06 §11.4 — MCP só como fronteira para agentes externos, integrações, extensões, ferramentas de terceiros e automação autorizada; nunca obrigatório para o runtime interno (decisão já confirmada rodando no Spike 5, ADR 0005 §4.4/§6 — não reaberta aqui).

---

## 1. Contexto

Segundo spike do Grupo 2 — Núcleo de IA (doc 09 §3), depende do Spike 5 (AI runtime, ADR 0005) — dependência satisfeita. Diferente do Spike 5 (que provou o runtime interno de agentes), este spike prova a fronteira **externa**: como um agente/cliente de terceiro descobre e chama tools do CMCRM de fora, e como o CMCRM consome ferramentas de um servidor MCP de terceiro sem duplicar o mecanismo de autorização/trace do Spike 5.

Protótipo de validação isolado em `prototype/packages/spike-06-mcp` (não é o backend de produção do Gate F, mesmo padrão dos Spikes 2–5). Depende de `spike-05-ai-runtime` como dependência de workspace (`workspace:*`, mesmo padrão já usado por `spike-03-keycloak` → `spike-02-db`) — importa diretamente `ports.ts`, `tools/registry.ts`, `tools/crm-tools.ts`, `agents/runtime.ts`, `agents/approval.ts`, `providers/anthropic.ts` e `security/sanitize.ts`, sem reescrever nada.

**Achado real antes de escrever qualquer código, exatamente como o doc06 §11.4 pede ("confirmar a versão estável publicada na data de implementação"):** `npm view @modelcontextprotocol/sdk versions`/`dist-tags` em 05/08/2026 confirma que a linha estável publicada continua `1.x` — última versão `1.30.0`, sem nenhum `2.0.0` publicado no registry (o README da própria SDK já referencia uma "V2 API reference" como documentação em preparação, mas nada foi publicado no npm). O mesmo alerta do doc06 §11.4 sobre a v2 "seguir em desenvolvimento" continua válido meses depois, e é o mesmo tipo de deriva de versão que o Spike 5 encontrou na Vercel AI SDK (6→7, ADR 0005 §3.1) — decisão: **`@modelcontextprotocol/sdk@1.30.0`**, não uma v2 hipotética.

## 2. Critérios avaliados (doc 09 §3 + doc 06 §22, Spike 09)

SDK estável; auth; Streamable HTTP; external agent; tool discovery; isolation; audit; versioning.

## 3. Investigação técnica realizada

Toda prova abaixo rodou contra processos reais em rede real (loopback HTTP, mas protocolo/transporte MCP genuíno — nenhum transporte in-memory, nenhum mock de `Client`/`Server`/`fetch`) - scripts em `scripts/prove-*.ts`, reprodutíveis com `pnpm prove:<nome>`. A única chamada com custo real de API (`prove:agent-uses-external-mcp-tool`) usou a Anthropic de verdade.

### 3.1 SDK estável

Ver §1. `@modelcontextprotocol/sdk@1.30.0` + `zod@4.4.3` (mesma versão já usada no Spike 5, sem conflito - a SDK exige zod ≥3.25 e importa internamente de `zod/v4`, compatível com uma instalação de zod v4 direta, sem precisar do subpath `zod/v4` no nosso código).

### 3.2 Auth (`src/server/tenantAuth.ts`, `src/server/httpServer.ts`)

Usa o middleware real da própria SDK (`requireBearerAuth`, `server/auth/middleware/bearerAuth.js`) com um `OAuthTokenVerifier` próprio (`verifyAccessToken`) que resolve uma API key estática por tenant para um `AuthInfo` real, usando o campo `extra` que a própria SDK documenta para dado adicional preso ao token (`AuthInfo.extra: Record<string, unknown>`). Nenhuma checagem de header feita à mão - é o mecanismo oficial, só com um verifier de API key em vez de um Authorization Server OAuth completo.

**Achado real de engenharia (não documentado explicitamente no README, confirmado lendo `shared/protocol.ts`):** `AuthInfo` setado como `req.auth` pelo middleware é threadado pela SDK até `extra.authInfo` dentro do handler de cada tool (`RequestHandlerExtra.authInfo`), então `tenantContextFromAuthInfo(extra.authInfo)` dentro de cada tool exposta lê `organizationId`/`userId` de um lugar verificado pela própria SDK - nunca de um header/campo que a tool handler tenha que reler ou confiar por conta própria.

Provado em `prove:tenant-isolation` (parte 3/3): API key desconhecida rejeitada com **401 antes de qualquer tool rodar** (`invalid_token`), e em `test/tenantAuth.test.ts` (3 testes unitários).

### 3.3 Streamable HTTP (`src/server/httpServer.ts`)

`StreamableHTTPServerTransport` real, montado em `/mcp/v1` (path versionado, ver §3.8), modo `enableJsonResponse: true` (opção documentada da própria SDK - "JSON response mode", tabela de exemplos do README) para simplificar os scripts de prova (resposta HTTP normal em vez de stream SSE), às custas de notificações servidor→cliente e resumability via `Last-Event-ID` - fora do escopo dos critérios deste spike (nenhum deles pede notificação assíncrona). Sessão gerenciada por `mcp-session-id` (`sessionIdGenerator`/`onsessioninitialized`), mesmo padrão do exemplo oficial `simpleStreamableHttp.ts` da própria SDK.

Provado com chamadas reais fim-a-fim em `prove:streamable-http-call`: 2 `tools/call` reais (`listOpportunities`, `getOpportunity`) via HTTP, retornando dado real do CRM fake do Spike 5 (`Opportunity` de `crm-tools.ts`), com `content` (texto) e `structuredContent` (objeto tipado) reais na resposta.

### 3.4 External agent (duas direções)

**Direção A - CMCRM expõe, um agente externo consome** (`src/client/externalAgentClient.ts`): cliente MCP real (`Client` + `StreamableHTTPClientTransport`, mesmas classes que qualquer parceiro de terceiro usaria) simulando uma integração autorizada - nunca importa nada de `spike-05-ai-runtime` nem de `src/server/*`, do seu ponto de vista o CMCRM é só uma URL HTTP com Bearer token.

**Direção B - CMCRM consome um servidor MCP externo** (`src/external-server/thirdPartyMcpServer.ts` simula um terceiro real, fora do CMCRM, com sua própria fronteira de auth/porta; `src/adapters/externalMcpToolSource.ts` conecta como cliente MCP nesse servidor e adapta a tool descoberta para um `ToolDefinition` do Spike 5). Prova mais forte da coexistência (`prove:agent-uses-external-mcp-tool`, chamada REAL à Anthropic Claude Haiku 4.5): o `AgentRuntime` do Spike 5, **sem nenhuma linha de código alterada**, executou um run completo (`stoppedReason: "completed"`, `finalText: "5.42"`) em que o próprio modelo decidiu chamar `getUsdBrlExchangeRate` - uma tool cuja implementação real é uma chamada MCP para um processo externo - pelo mesmo loop (allowlist, budget, trace) usado para qualquer tool nativa. O `RunTrace` registrou o `tool_call` normalmente, indistinguível de uma tool nativa.

### 3.5 Tool discovery (`prove:tool-discovery`)

`tools/list` real retorna exatamente 3 tools (`getOpportunity`, `listOpportunities`, `createFollowUpTask`) com `title`/`description`/`inputSchema` reais, derivados diretamente do `ToolDefinition` nativo (`inputSchema` é o `.shape` do próprio `z.ZodObject` do Spike 5, não reescrito). Confirmado que nenhuma das 3 tools de alto risco/uso interno (`sendEmailToCustomer`, `deleteAllOpportunities`, `requestHandoffToHuman`) aparece - allowlist externo deliberadamente mais estreito que qualquer allowlist interno de agente (§4.1).

### 3.6 Isolation (`prove:tenant-isolation`)

Mesma disciplina do Spike 5 (ADR 0005 §3.9, "nunca confiar em `organizationId` vindo do input do modelo/cliente"), agora provada atravessando a fronteira MCP real: `ctx.organizationId` só existe a partir do `AuthInfo` verificado pela SDK (§3.2), nunca de um campo do `input` JSON-RPC. Três planos provados numa única run real:
1. org-acme e org-globex, cada um com sua API key, listam só as próprias oportunidades (2 vs. 1).
2. org-acme pedindo explicitamente `opp-9` (pertence só a org-globex) recebe o mesmo erro escopado que a tool nativa já dava no Spike 5 (`"Oportunidade opp-9 não encontrada no tenant org-acme"`) - sem vazamento, sem exceção não tratada.
3. Uma API key nunca emitida é rejeitada com 401 antes de qualquer tool rodar (§3.2).

### 3.7 Audit (`prove:audit-trail`, `src/server/auditLog.ts`)

JSONL append-only real, uma linha por tentativa de chamada (sucesso, erro de negócio, rejeição de auth) - `tool_ok`/`tool_error`/`auth_rejected`, cada uma escopada por `organizationId` quando aplicável. Reaproveita `sanitizeObjectForLog` do Spike 5 (mesma função, mesmo comportamento já provado no ADR 0005 §3.12) - confirmado por teste dedicado (`test/auditLog.test.ts`) e pela prova real (`prove:audit-trail` lê o arquivo de volta do disco e falha se qualquer uma das duas API keys seed aparecer em texto puro no log).

### 3.8 Versioning (`prove:versioning`)

Três planos independentes, todos provados com protocolo real (não convenção documentada só em texto):
1. **Path de transporte** - `/mcp/v1` (permite introduzir `/mcp/v2` no futuro sem quebrar cliente existente).
2. **Protocolo MCP em si** - negociação real no handshake `initialize`. Pedindo uma versão histórica suportada (`2025-06-18`), o servidor negocia de volta exatamente essa versão. Pedindo uma versão inexistente (`1999-01-01`), o servidor cai para `LATEST_PROTOCOL_VERSION` (`2025-11-25`). **Achado real, não assumido do doc06:** lendo `server/index.ts` da própria SDK, a negociação no `initialize` nunca rejeita a request com um erro de protocolo por versão não suportada - ela sempre responde com uma versão válida (a pedida, se suportada, senão a mais recente) e é o **cliente** quem decide recusar a conexão se a versão devolvida não estiver na lista que ele mesmo suporta (`client/index.ts`, `Client.connect`). Ou seja: o servidor nunca falha sozinho por versão desconhecida; a defesa fica no cliente. Relevante para o Gate F: um cliente MCP mal implementado (que aceite qualquer `protocolVersion` sem checar) não teria proteção nenhuma vinda do lado do servidor.
3. **Contrato por tool** - cada tool carrega sua própria versão (`title`, ex. `"getOpportunity (mcp-tool-v1.0.0)"`), independente da versão do servidor e do protocolo - visível de verdade em `tools/list`, não só documentada.

## 4. Decisão

**Adotar a arquitetura provada neste spike**, com os seguintes pontos fechados como contrato para o Gate F:

1. **MCP nunca substitui as tools internas nativas e tipadas do Spike 5** - confirmado na prática nas duas direções: expondo, o servidor MCP é um adapter fino que delega para o mesmo `tool.execute()`; consumindo, a tool de origem MCP vira só mais um `ToolDefinition` no mesmo `ToolRegistry`, chamada pelo mesmo `AgentRuntime.run()` sem nenhuma ramificação especial (§3.4). Reafirma ADR 0005 §4.4/§6, não reabre.
2. **O allowlist exposto via MCP é deliberadamente mais estreito que qualquer allowlist interno de agente** - tools de alto risco (`sendEmailToCustomerTool`, `deleteAllOpportunitiesTool`) e de semântica só-interna (`requestHandoffToHumanTool`) nunca são candidatas a exposição externa, mesmo com aprovação humana no loop. Qualquer tool nova que um parceiro externo precisar chamar exige uma decisão explícita de adicioná-la ao allowlist do servidor MCP, nunca "herdar" automaticamente do allowlist de um agente interno.
3. **Auth na fronteira MCP usa o middleware oficial da SDK (`requireBearerAuth`) com um `OAuthTokenVerifier` próprio** - a implementação de API key estática deste spike é o protótipo; a interface (`verifyAccessToken(token): Promise<AuthInfo>`) é o contrato real que sobrevive à troca por um Authorization Server OAuth completo no Gate F, sem mudar nada do resto do servidor.
4. **`organizationId`/`userId` só entram no `TenantContext` a partir do `AuthInfo` verificado** (`AuthInfo.extra`), nunca de nenhum campo do `input` JSON-RPC - mesma disciplina do `ctx.organizationId` das tools nativas (ADR 0005 §4.4), agora estendida pela fronteira de rede.
5. **Toda chamada de tool na fronteira MCP gera uma linha de audit real** (`tool_ok`/`tool_error`/`auth_rejected`), sanitizada com o mesmo `sanitizeObjectForLog` do Spike 5 - um único mecanismo de sanitização de log para todo o CMCRM, não um por spike.
6. **Versionar em três planos independentes** (path de transporte, protocolo MCP negociado, contrato por tool) - nenhum dos três é substituto dos outros; uma mudança breaking numa tool não exige subir `/mcp/v2`.
7. **`@modelcontextprotocol/sdk@1.30.0`** (não uma v2 hipotética) - reconfirmar a versão estável antes do Gate F, mesma disciplina do doc06 §11.4 e do achado do Spike 5 com a Vercel AI SDK.
8. **Consumir um servidor MCP externo é uma integração como outra qualquer, adaptada para `ToolDefinition`** - `src/adapters/externalMcpToolSource.ts` é o padrão de referência: qualquer integração futura de terceiro via MCP (ex. um marketplace de extensões) implementa o mesmo adapter, nunca ganha um caminho de execução especial dentro do `AgentRuntime`.

## 5. Consequências

- O Gate F ganha um contrato claro para a fronteira externa: parceiros/integrações/automação autorizada conectam via MCP em `/mcp/v1` com uma API key emitida pelo CMCRM; nenhum terceiro nunca recebe acesso às tools internas de alto risco.
- `tenantAuth.ts` (API key estática em memória) é um protótipo file/memory-backed - vira tabela Postgres real no Gate F (hash da chave, escopo, expiração, revogação, `organization_id`, mesma fronteira RLS do Spike 2/ADR 0002), não um arquivo local nem um `Record` em memória.
- O achado real de §3.8 (servidor nunca rejeita sozinho uma `protocolVersion` desconhecida) precisa virar um item de checklist de segurança para qualquer cliente MCP externo que o próprio CMCRM vier a implementar no futuro (proteção fica no cliente, não pode ser assumida do lado do servidor de terceiro).
- `enableJsonResponse: true` (§3.3) significa que o servidor deste protótipo não emite notificações assíncronas nem suporta resumability via `Last-Event-ID` - se o Gate F precisar de notificação servidor→cliente MCP (não exigido pelos critérios deste spike), a decisão precisa ser revisitada com o modo SSE completo + `EventStore` real (o exemplo oficial da SDK já mostra o padrão, `InMemoryEventStore`).
- `src/adapters/externalMcpToolSource.ts` deliberadamente não repassa nenhum dado de tenant do CMCRM para o servidor MCP externo - correto para a tool de demonstração deste spike (sem input de tenant), mas qualquer integração real futura que precise mandar dado do CMCRM para fora exige uma política explícita por integração (registrado em §7, não uma lacuna silenciosa).

## 6. Alternativas descartadas

- **MCP para as tools internas do próprio CMCRM** - já descartado no doc06 §11.3/§11.4 e no ADR 0005; este spike só confirma de novo, na direção contrária (tools nativas continuam sendo chamadas por `AgentRuntime` sem round-trip de rede, mesmo quando uma tool "irmã" no mesmo registry é MCP por baixo).
- **Herdar automaticamente o allowlist de um agente interno para o servidor MCP externo** - descartado (§4.2): a fronteira externa exige uma lista própria e deliberadamente mais restrita, nunca um espelho do que já é seguro internamente.
- **Implementar verificação de Bearer token à mão** (parsear header, comparar string) em vez do middleware oficial `requireBearerAuth` - descartado: usar o mecanismo real da SDK garante compatibilidade com o resto do protocolo (`WWW-Authenticate`, formato de erro OAuth) sem reinventar, e troca de API key estática para OAuth completo no Gate F vira só trocar o `verifier`, não reescrever o middleware.
- **Deixar `enableJsonResponse` desligado (modo SSE completo) para este spike** - descartado por escopo: nenhum critério do doc06 §22 pede notificação assíncrona; JSON puro simplificou os 7 scripts de prova sem perder nenhuma evidência exigida. Revisitar se o Gate F precisar de push do servidor.
- **Rejeitar no servidor qualquer `protocolVersion` não reconhecida no `initialize`** - não é o comportamento da SDK (§3.8) e não foi reimplementado por conta própria; a decisão foi documentar o comportamento real (negociação com fallback) em vez de mascará-lo com uma checagem adicional fora do padrão da SDK.

## 7. Trabalho futuro (não deste spike, registrado para não ser perdido)

1. Migrar `tenantAuth.ts` de API key estática em memória para tabela Postgres real (Spike 2, RLS por `organization_id`), com hash, expiração, rotação e revogação de verdade.
2. Avaliar Authorization Server OAuth completo (em vez de API key estática) quando existir demanda real de parceiro/marketplace que exija esse fluxo - o middleware (`requireBearerAuth`) já suporta, só trocar o `verifier`.
3. Definir uma política explícita, por integração, de quais dados de tenant do CMCRM podem cruzar para um servidor MCP externo consumido (o adapter deste spike não repassa nenhum, mas isso foi uma escolha da tool de demonstração, não uma trava estrutural do adapter).
4. Revisitar modo SSE completo + `EventStore` real (resumability, notificações servidor→cliente) se algum caso de uso do Gate F precisar de push assíncrono via MCP.
5. Rate limiting / quotas por API key MCP - não testado neste spike, relevante antes de abrir a fronteira para parceiros reais.
6. Reconfirmar a versão do `@modelcontextprotocol/sdk` antes do Gate F (mesma disciplina do doc06 §11.4) - `1.30.0` é a versão estável na data deste ADR, não uma trava permanente.
7. Resources/Prompts do protocolo MCP (só Tools foi exigido pelo doc06 §22 e provado aqui) - avaliar se algum caso de uso do Gate F precisa dessas primitivas.

## 8. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 05/08/2026 | Primeira versão. SDK estável reconfirmada (`@modelcontextprotocol/sdk@1.30.0`, sem v2 publicada). Servidor MCP do CMCRM real (`/mcp/v1`, Streamable HTTP, auth via `requireBearerAuth` oficial da SDK) expondo um allowlist de 3 tools nativas do Spike 5, deliberadamente mais estreito que qualquer allowlist interno. Cliente MCP externo real fazendo tool discovery e tool call reais. Isolamento de tenant provado atravessando a fronteira de rede (listagem escopada, tentativa cross-tenant bloqueada, API key desconhecida rejeitada com 401). Audit trail real (JSONL, sanitizado, sem segredo em texto puro). Versionamento provado em 3 planos (path, protocolo negociado - com achado real sobre fallback de versão -, contrato por tool). Direção inversa provada: servidor MCP de terceiro simulado, adaptado para `ToolDefinition` do Spike 5, registrado no mesmo `ToolRegistry` ao lado de tool nativa, e executado com chamada REAL à Anthropic através do `AgentRuntime` do Spike 5 sem nenhuma alteração de código - prova mais forte de que MCP convive com as tools nativas sem substituí-las. 5/5 testes unitários passando. |
