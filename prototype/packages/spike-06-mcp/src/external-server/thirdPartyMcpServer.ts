import { randomUUID } from "node:crypto";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";

// Simula um servidor MCP de TERCEIRO, deliberadamente FORA do CMCRM (nunca importa nada de
// `spike-05-ai-runtime` nem de `../server/*`) - só existe para provar a direção "CMCRM consome
// um servidor MCP externo" (doc06 §11.4 "integrações"). Tenant/API key própria, sem nenhuma
// relação com `tenantAuth.ts` do CMCRM - reforça que é uma fronteira de confiança diferente.
export const THIRD_PARTY_API_KEY = "thirdparty_demo_key_fx_provider_9d2e";

const exchangeRateVerifier: OAuthTokenVerifier = {
  async verifyAccessToken(token: string) {
    if (token !== THIRD_PARTY_API_KEY) throw new InvalidTokenError("Credencial inválida para o provedor de câmbio (terceiro).");
    return { token, clientId: "cmcrm-as-mcp-client", scopes: ["fx:read"], expiresAt: Math.floor(Date.now() / 1000) + 3600 };
  },
};

function buildServer(): McpServer {
  const server = new McpServer({ name: "acme-fx-rates-mcp-server", version: "2.3.0" });
  server.registerTool(
    "getUsdBrlExchangeRate",
    {
      title: "getUsdBrlExchangeRate (fx-provider-tool-v2.3.0)",
      description: "Consulta a cotação atual USD/BRL num provedor de câmbio de terceiro (ferramenta fora do CMCRM).",
      inputSchema: {},
    },
    async () => {
      // Valor determinístico (protótipo, sem chamar internet) - o ponto do spike é provar o
      // MECANISMO de consumo de MCP externo, não a qualidade do dado de câmbio.
      const rate = { pair: "USD/BRL", rate: 5.42, asOf: new Date().toISOString(), source: "acme-fx-rates (terceiro, fora do CMCRM)" };
      return { content: [{ type: "text" as const, text: JSON.stringify(rate) }], structuredContent: rate };
    },
  );
  return server;
}

export interface ThirdPartyMcpServerHandle {
  url: string;
  close: () => Promise<void>;
}

export async function startThirdPartyMcpServer(port: number): Promise<ThirdPartyMcpServerHandle> {
  const app = createMcpExpressApp();
  const authMiddleware = requireBearerAuth({ verifier: exchangeRateVerifier, requiredScopes: ["fx:read"] });
  const transports: Record<string, StreamableHTTPServerTransport> = {};

  const postHandler = async (req: import("express").Request, res: import("express").Response) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    try {
      let transport: StreamableHTTPServerTransport;
      if (sessionId && transports[sessionId]) {
        transport = transports[sessionId];
      } else if (!sessionId && isInitializeRequest(req.body)) {
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          enableJsonResponse: true,
          onsessioninitialized: (sid) => {
            transports[sid] = transport;
          },
        });
        transport.onclose = () => {
          const sid = transport.sessionId;
          if (sid && transports[sid]) delete transports[sid];
        };
        await buildServer().connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      } else {
        res.status(400).json({ jsonrpc: "2.0", error: { code: -32000, message: "Bad Request" }, id: null });
        return;
      }
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
    }
  };

  app.post("/mcp", authMiddleware, postHandler);

  const httpServer = await new Promise<import("node:http").Server>((resolve) => {
    const s = app.listen(port, "127.0.0.1", () => resolve(s));
  });

  return {
    url: `http://127.0.0.1:${port}/mcp`,
    close: () => new Promise<void>((resolve, reject) => httpServer.close((err) => (err ? reject(err) : resolve()))),
  };
}
