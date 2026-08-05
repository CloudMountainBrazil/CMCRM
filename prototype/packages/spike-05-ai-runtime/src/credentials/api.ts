import express, { type Request, type Response, type NextFunction, type Router } from "express";
import { z } from "zod";
import { saveCredential, getCredential, listCredentials, deleteCredential, type BuiltInProvider } from "./store.js";
import { sanitizeObjectForLog } from "../security/sanitize.js";

// "Painel de controle" onde a IA/BYO Key é configurada (doc06 §22 Spike08, critério "BYO") -
// backend real por trás do mockup já existente em design/administracao-setup-v1.html. Neste
// spike roda standalone (scripts/serve-credentials-api.ts); no Gate F estas rotas entram no
// mesmo NestJS/Fastify do resto do backend, sob o mesmo middleware de auth.
//
// IMPORTANTE (documentado, não escondido): `X-Organization-Id` aqui é um estabelecimento direto
// de tenant só para este protótipo isolado rodar sem depender do Keycloak (Spike 3) de pé. No
// Gate F esse valor NUNCA vem de um header cru - vem de `req.auth.organizationId`, already
// extraído e verificado pelo mesmo par jwt-verify.ts + tenant-bridge.ts provado no Spike 3
// (prototype/packages/spike-03-keycloak/src/tenant-bridge.ts) - a mesma fronteira de tenant que o
// RLS do Spike 2 aplica no banco. Aceitar um header não verificado é aceitável SÓ porque este
// endpoint nunca é exposto fora do host de desenvolvimento deste spike.

const PROVIDER_SCHEMA = z.enum(["openai", "anthropic", "google"]);
const SAVE_BODY_SCHEMA = z.object({ apiKey: z.string().min(8) });

function requireTenant(req: Request, res: Response, next: NextFunction) {
  const organizationId = req.header("X-Organization-Id");
  if (!organizationId) {
    return res.status(401).json({ success: false, message: "X-Organization-Id ausente (em produção viria do claim `org_id` do token OIDC verificado, Spike 3)." });
  }
  (req as any).organizationId = organizationId;
  next();
}

export function createCredentialsRouter(): Router {
  const router = express.Router();
  router.use(express.json());
  router.use(requireTenant);

  router.get("/api/ai/credentials", (req: Request, res: Response) => {
    const organizationId = (req as any).organizationId as string;
    const summaries = listCredentials(organizationId);
    console.log("[credentials-api] list", sanitizeObjectForLog({ organizationId, count: summaries.length }));
    res.json({ success: true, credentials: summaries });
  });

  router.put("/api/ai/credentials/:provider", (req: Request, res: Response) => {
    const organizationId = (req as any).organizationId as string;
    const providerParse = PROVIDER_SCHEMA.safeParse(req.params.provider);
    if (!providerParse.success) {
      return res.status(400).json({ success: false, message: `Provider inválido. Use um de: ${PROVIDER_SCHEMA.options.join(", ")}.` });
    }
    const bodyParse = SAVE_BODY_SCHEMA.safeParse(req.body);
    if (!bodyParse.success) {
      return res.status(400).json({ success: false, message: "Campo apiKey obrigatório (mínimo 8 caracteres)." });
    }
    const provider = providerParse.data as BuiltInProvider;
    saveCredential(organizationId, provider, bodyParse.data.apiKey);
    console.log("[credentials-api] saved", sanitizeObjectForLog({ organizationId, provider, apiKey: bodyParse.data.apiKey }));
    res.json({ success: true, provider, message: "Credencial BYO salva (cifrada em repouso)." });
  });

  router.delete("/api/ai/credentials/:provider", (req: Request, res: Response) => {
    const organizationId = (req as any).organizationId as string;
    const providerParse = PROVIDER_SCHEMA.safeParse(req.params.provider);
    if (!providerParse.success) {
      return res.status(400).json({ success: false, message: `Provider inválido. Use um de: ${PROVIDER_SCHEMA.options.join(", ")}.` });
    }
    const removed = deleteCredential(organizationId, providerParse.data as BuiltInProvider);
    res.json({ success: true, removed });
  });

  return router;
}

// Usado pelo resolver de providers (src/providers/resolve.ts) - não passa pelo HTTP, lê o store
// direto no mesmo processo (o painel HTTP é a interface de configuração, não o único caminho de
// leitura).
export function getByoCredential(organizationId: string, provider: BuiltInProvider): string | undefined {
  return getCredential(organizationId, provider);
}
