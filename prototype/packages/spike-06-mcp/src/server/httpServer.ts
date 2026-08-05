import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { createCmcrmMcpServer } from "./cmcrmMcpServer.js";
import { createTenantTokenVerifier } from "./tenantAuth.js";
import { appendAuditEntry } from "./auditLog.js";

// Servidor MCP do CMCRM sobre Streamable HTTP real (doc06 §22 "Streamable HTTP") - montado em
// `/mcp/v1` (não `/mcp`, ver ADR §"versioning": versão de transporte junto do path, para poder
// introduzir `/mcp/v2` no futuro sem quebrar clientes existentes em `/mcp/v1`).
export const CMCRM_MCP_PATH = "/mcp/v1";

export interface CmcrmMcpHttpServerHandle {
  port: number;
  url: string;
  close: () => Promise<void>;
}

export async function startCmcrmMcpHttpServer(port: number): Promise<CmcrmMcpHttpServerHandle> {
  const app = createMcpExpressApp();

  // Toda request na fronteira MCP passa por `requireBearerAuth` (middleware real da SDK) ANTES
  // de qualquer coisa de protocolo MCP acontecer - uma API key inválida nunca chega perto do
  // JSON-RPC/transport (doc06 §22 "auth" + "isolation": a rejeição acontece na camada HTTP, não
  // dentro de uma tool call).
  const authMiddleware = requireBearerAuth({ verifier: createTenantTokenVerifier(), requiredScopes: ["mcp:tools"] });

  const transports: Record<string, StreamableHTTPServerTransport> = {};

  const auditAuthRejection = (req: Request) => {
    appendAuditEntry({
      ts: new Date().toISOString(),
      requestId: randomUUID(),
      organizationId: null,
      actorClientId: null,
      toolName: null,
      outcome: "auth_rejected",
      detail: { path: req.path, method: req.method, hasAuthHeader: Boolean(req.headers.authorization) },
    });
  };

  const authMiddlewareWithAudit = (req: Request, res: Response, next: () => void) => {
    const originalStatus = res.status.bind(res);
    res.status = ((code: number) => {
      if (code === 401 || code === 403) auditAuthRejection(req);
      return originalStatus(code);
    }) as typeof res.status;
    authMiddleware(req, res, next);
  };

  const postHandler = async (req: Request, res: Response) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    try {
      let transport: StreamableHTTPServerTransport;
      if (sessionId && transports[sessionId]) {
        transport = transports[sessionId];
      } else if (!sessionId && isInitializeRequest(req.body)) {
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          // Modo JSON-only (doc table "JSON response mode" da própria SDK) - simplifica os
          // scripts prove:* (respostas via `res.json()` comum, sem parser de SSE), às custas de
          // notificações servidor->cliente fora do escopo dos critérios deste spike.
          enableJsonResponse: true,
          onsessioninitialized: (sid) => {
            transports[sid] = transport;
          },
        });
        transport.onclose = () => {
          const sid = transport.sessionId;
          if (sid && transports[sid]) delete transports[sid];
        };
        const server = createCmcrmMcpServer();
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      } else {
        res.status(400).json({ jsonrpc: "2.0", error: { code: -32000, message: "Bad Request: No valid session ID provided" }, id: null });
        return;
      }
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  };

  const getHandler = async (req: Request, res: Response) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (!sessionId || !transports[sessionId]) {
      res.status(400).send("Invalid or missing session ID");
      return;
    }
    await transports[sessionId].handleRequest(req, res);
  };

  const deleteHandler = async (req: Request, res: Response) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (!sessionId || !transports[sessionId]) {
      res.status(400).send("Invalid or missing session ID");
      return;
    }
    await transports[sessionId].handleRequest(req, res);
  };

  app.post(CMCRM_MCP_PATH, authMiddlewareWithAudit, postHandler);
  app.get(CMCRM_MCP_PATH, authMiddlewareWithAudit, getHandler);
  app.delete(CMCRM_MCP_PATH, authMiddlewareWithAudit, deleteHandler);

  const httpServer = await new Promise<import("node:http").Server>((resolve) => {
    const s = app.listen(port, "127.0.0.1", () => resolve(s));
  });

  return {
    port,
    url: `http://127.0.0.1:${port}${CMCRM_MCP_PATH}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        for (const sid of Object.keys(transports)) delete transports[sid];
        httpServer.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
