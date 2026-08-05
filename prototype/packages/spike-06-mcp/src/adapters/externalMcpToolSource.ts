import { z } from "zod";
import type { ToolDefinition, ToolRiskLevel, TenantContext } from "spike-05-ai-runtime/src/ports.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

// Direção B da fronteira (doc06 §11.4): o CMCRM CONSOME um servidor MCP de terceiro. Este
// adapter é o mecanismo concreto que responde "como isso convive com as tools nativas do
// Spike 5 sem substituí-las" - ele produz um `ToolDefinition` (a MESMA interface de
// `spike-05-ai-runtime/src/ports.ts`) cujo `execute` é uma chamada MCP real por baixo, então
// `ToolRegistry.register()`/`AgentRuntime` nunca precisam saber que uma tool específica cruza
// uma fronteira MCP - allowlist, risco, aprovação e tenant scoping continuam sendo aplicados
// pelo AgentRuntime interno exatamente como para qualquer tool nativa (ver
// prove-agent-uses-external-mcp-tool.ts).
export interface ExternalMcpToolSourceOptions {
  serverUrl: string;
  apiKey: string;
  remoteToolName: string;
  localToolName?: string;
  riskLevel?: ToolRiskLevel;
  requiresApproval?: boolean;
}

export async function createExternalMcpToolSource(opts: ExternalMcpToolSourceOptions): Promise<ToolDefinition<Record<string, unknown>, unknown>> {
  const client = new Client({ name: "cmcrm-as-mcp-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(opts.serverUrl), {
    requestInit: { headers: { Authorization: `Bearer ${opts.apiKey}` } },
  });
  await client.connect(transport);

  const remoteTools = await client.listTools();
  const remoteTool = remoteTools.tools.find((t) => t.name === opts.remoteToolName);
  if (!remoteTool) {
    throw new Error(`Tool remota "${opts.remoteToolName}" não encontrada no servidor MCP externo (${opts.serverUrl}).`);
  }

  return {
    name: opts.localToolName ?? remoteTool.name,
    description: `[origem: servidor MCP externo ${opts.serverUrl}] ${remoteTool.description ?? ""}`,
    // Schema de input aceito como está (fica permissivo aqui de propósito - o schema real vem do
    // `tools/list` do servidor remoto, já validado do lado dele; validar duas vezes o mesmo
    // contrato de terceiro não é o ponto deste spike).
    inputSchema: z.record(z.string(), z.unknown()),
    riskLevel: opts.riskLevel ?? "medium",
    requiresApproval: opts.requiresApproval ?? false,
    async execute(input: Record<string, unknown>, _ctx: TenantContext) {
      // Nenhum dado de tenant do CMCRM é enviado ao terceiro - `ctx` existe na assinatura só
      // para cumprir o contrato de `ToolDefinition`, mas este adapter deliberadamente NUNCA
      // repassa `organizationId`/`userId` no `input` remoto (a tool de terceiro deste spike não
      // pede nenhum dado de tenant; um adapter real de produção precisaria de uma política
      // explícita por integração sobre o que pode cruzar essa fronteira para fora - registrado
      // como trabalho futuro no ADR).
      const result = (await client.callTool({ name: opts.remoteToolName, arguments: input })) as {
        isError?: boolean;
        content?: Array<{ type: string; text?: string }>;
        structuredContent?: unknown;
      };
      if (result.isError) {
        const text = result.content?.find((c) => c.type === "text")?.text ?? "Erro na tool remota.";
        throw new Error(`Tool MCP externa "${opts.remoteToolName}" retornou erro: ${text}`);
      }
      return result.structuredContent ?? result.content;
    },
  };
}
