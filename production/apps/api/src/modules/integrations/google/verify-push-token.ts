import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey, type JWTPayload } from "jose";

const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUER = "https://accounts.google.com";

let cachedRemoteJwks: JWTVerifyGetKey | undefined;
function defaultGoogleJwks(): JWTVerifyGetKey {
  cachedRemoteJwks ??= createRemoteJWKSet(new URL(GOOGLE_CERTS_URL));
  return cachedRemoteJwks;
}

export interface PushTokenVerificationResult {
  valid: boolean;
  reason?: string;
  payload?: JWTPayload;
}

/**
 * Portado de `spike-08-google-workspace/src/pubsub/verifyPushToken.ts` (ADR 0008 §4.3). O
 * Gmail não entrega a notificação diretamente — publica no tópico Pub/Sub (`users.watch`), e
 * uma assinatura push do Pub/Sub entrega ao nosso endpoint HTTPS via POST, com um token OIDC
 * assinado pelo Google no header `Authorization: Bearer <jwt>`. Verificado contra a chave
 * pública REAL do Google (JWKS) — `jwks` é injetável para permitir testar com uma chave
 * sintética sem precisar da infraestrutura real do Google (achado do próprio spike: `jose`,
 * já dependência de `apps/api` desde a Fase 0, cobre isso sem SDK adicional).
 */
export async function verifyGooglePushToken(
  authorizationHeader: string | undefined,
  options: { expectedAudience: string; jwks?: JWTVerifyGetKey; issuer?: string },
): Promise<PushTokenVerificationResult> {
  if (!authorizationHeader?.startsWith("Bearer ")) {
    return { valid: false, reason: "Header Authorization ausente ou sem prefixo Bearer." };
  }
  const token = authorizationHeader.slice("Bearer ".length);
  try {
    const { payload } = await jwtVerify(token, options.jwks ?? defaultGoogleJwks(), {
      issuer: options.issuer ?? GOOGLE_ISSUER,
      audience: options.expectedAudience,
    });
    return { valid: true, payload };
  } catch (error) {
    return {
      valid: false,
      reason: error instanceof Error ? error.message : "Falha na verificação do token.",
    };
  }
}
