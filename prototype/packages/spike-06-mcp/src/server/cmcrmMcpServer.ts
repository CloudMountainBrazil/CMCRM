import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolDefinition } from "spike-05-ai-runtime/src/ports.js";
import { getOpportunityTool, listOpportunitiesTool, createFollowUpTaskTool } from "spike-05-ai-runtime/src/tools/crm-tools.js";
import { tenantContextFromAuthInfo } from "./tenantAuth.js";
import { appendAuditEntry } from "./auditLog.js";

export const CMCRM_MCP_SERVER_VERSION = "1.0.0";

// Fronteira externa (doc06 §11.4) é deliberadamente MAIS ESTREITA que o allowlist interno de
// qualquer um dos 7 agentes do Spike 5: `sendEmailToCustomerTool`/`deleteAllOpportunitiesTool`
// (alto risco, exigem aprovação humana no loop do AgentRuntime) e `requestHandoffToHumanTool`
// (semântica só faz sentido dentro de um run de agente interno) nunca são expostos a um cliente
// MCP externo, mesmo que um parceiro autorizado peça. Isso é uma decisão de arquitetura, não uma
// lacuna - "automação autorizada" (doc06 §11.4) ainda assim fica limitada ao que um humano do
// tenant já decidiu ser seguro para fora.
const EXTERNAL_TOOL_ALLOWLIST: ToolDefinition<any, any>[] = [getOpportunityTool, listOpportunitiesTool, createFollowUpTaskTool];

// Versão do CONTRATO de cada tool exposta via MCP - independente da versão do servidor e
// independente de qualquer versionamento futuro da tool nativa em si (doc06 §22 "versioning").
// Visível de verdade no `tools/list` (campo `title`), não só documentado.
const MCP_TOOL_CONTRACT_VERSIONS: Record<string, string> = {
  getOpportunity: "1.0.0",
  listOpportunities: "1.0.0",
  createFollowUpTask: "1.0.0",
};

function registerNativeToolOnMcpServer(server: McpServer, tool: ToolDefinition<any, any>): void {
  const shape = (tool.inputSchema as z.ZodObject<z.ZodRawShape>).shape;
  const contractVersion = MCP_TOOL_CONTRACT_VERSIONS[tool.name] ?? "0.0.0";

  server.registerTool(
    tool.name,
    {
      title: `${tool.name} (mcp-tool-v${contractVersion})`,
      description: tool.description,
      inputSchema: shape,
    },
    async (input, extra) => {
      const requestId = randomUUID();

      // O ÚNICO lugar de onde `organizationId` vem é o token verificado (ver tenantAuth.ts) -
      // nunca de `input`, mesma disciplina de `ctx.organizationId` das tools nativas
      // (spike-05-ai-runtime/src/tools/crm-tools.ts) - é isso que faz o isolamento de tenant
      // valer também através da fronteira MCP, não só dentro do AgentRuntime interno.
      let ctx;
      try {
        ctx = tenantContextFromAuthInfo(extra.authInfo);
      } catch (err) {
        appendAuditEntry({
          ts: new Date().toISOString(),
          requestId,
          organizationId: null,
          actorClientId: extra.authInfo?.clientId ?? null,
          toolName: tool.name,
          outcome: "auth_rejected",
          detail: { error: err instanceof Error ? err.message : String(err) },
        });
        throw err;
      }

      try {
        // Delega para EXATAMENTE o mesmo `execute` que o AgentRuntime interno chama (Spike 5) -
        // MCP aqui é só um adapter de transporte fino em cima da tool nativa, não uma
        // reimplementação paralela (doc06 §11.3/§11.4).
        const result = await tool.execute(input, ctx);
        appendAuditEntry({
          ts: new Date().toISOString(),
          requestId,
          organizationId: ctx.organizationId,
          actorClientId: extra.authInfo?.clientId ?? null,
          toolName: tool.name,
          outcome: "tool_ok",
          detail: { input, result },
        });
        const structuredContent = Array.isArray(result) ? { items: result } : (result as Record<string, unknown>);
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
          structuredContent,
        };
      } catch (err) {
        appendAuditEntry({
          ts: new Date().toISOString(),
          requestId,
          organizationId: ctx.organizationId,
          actorClientId: extra.authInfo?.clientId ?? null,
          toolName: tool.name,
          outcome: "tool_error",
          detail: { input, error: err instanceof Error ? err.message : String(err) },
        });
        return {
          content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
          isError: true,
        };
      }
    },
  );
}

export function createCmcrmMcpServer(): McpServer {
  const server = new McpServer({ name: "cmcrm-mcp-server", version: CMCRM_MCP_SERVER_VERSION });
  for (const tool of EXTERNAL_TOOL_ALLOWLIST) {
    registerNativeToolOnMcpServer(server, tool);
  }
  return server;
}
