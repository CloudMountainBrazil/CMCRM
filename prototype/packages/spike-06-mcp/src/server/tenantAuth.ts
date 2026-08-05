import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { TenantContext } from "spike-05-ai-runtime/src/ports.js";

// API keys estáticas por tenant, seed do protótipo (doc06 §22 Spike09 "auth") - representam o
// que no Gate F vira uma tabela Postgres real (hash da chave, escopo, expiração, revogação,
// escopada por organization_id, mesma fronteira RLS do Spike 2/ADR 0002). Aqui só precisam ser
// estáveis entre o processo do servidor e os processos dos scripts prove:* (cada um roda
// isolado, sem IPC) - nunca são segredo real, são fixtures deste spike.
interface SeededApiKey {
  organizationId: string;
  userId: string;
  label: string;
}

export const SEED_API_KEYS: Record<string, SeededApiKey> = {
  cmcrm_mcp_live_acme_4f8b2c9d3a: { organizationId: "org-acme", userId: "user-a", label: "Parceiro externo - Acme" },
  cmcrm_mcp_live_globex_7a1e6f3b9c: { organizationId: "org-globex", userId: "user-b", label: "Parceiro externo - Globex" },
};

// Adapter fino sobre `OAuthTokenVerifier` (interface real da SDK, `server/auth/provider.js`) -
// usado com o middleware oficial `requireBearerAuth` (mesmo mecanismo do exemplo oficial da SDK
// para o caso OAuth), não uma checagem de header feita à mão. `AuthInfo.extra` é o campo
// documentado pela própria SDK para dado adicional preso ao token - é o único lugar de onde a
// tool handler (ver cmcrmMcpServer.ts) lê `organizationId`: nunca do input que o cliente MCP
// manda, mesma disciplina de `ctx.organizationId` das tools nativas do Spike 5
// (src/tools/crm-tools.ts).
export function createTenantTokenVerifier(): OAuthTokenVerifier {
  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      const seeded = SEED_API_KEYS[token];
      if (!seeded) {
        throw new InvalidTokenError("API key MCP desconhecida ou revogada.");
      }
      return {
        token,
        clientId: seeded.label,
        scopes: ["mcp:tools"],
        // Protótipo: expiração fixa e distante. No Gate F, expiração real por chave, com
        // rotação/revogação - fora do escopo deste spike (o critério "auth" pede prova do
        // mecanismo de verificação real via a SDK, não o ciclo de vida completo de credencial).
        expiresAt: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365,
        extra: { organizationId: seeded.organizationId, userId: seeded.userId },
      };
    },
  };
}

export function tenantContextFromAuthInfo(authInfo: AuthInfo | undefined): TenantContext {
  const organizationId = authInfo?.extra?.organizationId;
  const userId = authInfo?.extra?.userId;
  if (typeof organizationId !== "string" || typeof userId !== "string") {
    // Nunca deveria acontecer atrás do middleware `requireBearerAuth` (que já rejeita a request
    // com 401 antes de chegar aqui) - defesa em profundidade, não o mecanismo de auth em si.
    throw new Error("Tool MCP chamada sem TenantContext resolvido - auth não deveria ter deixado passar.");
  }
  return { organizationId, userId };
}
