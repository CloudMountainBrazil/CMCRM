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
 * Doc 06 §22 "Pub/Sub (canal de notificação do Gmail)". O Gmail não entrega a notificação
 * diretamente — publica no tópico Pub/Sub (`watchMailbox`), e uma assinatura push do Pub/Sub
 * entrega para o nosso endpoint HTTPS via POST, com um token OIDC assinado pelo Google no header
 * `Authorization: Bearer <jwt>` (configuração recomendada pelo próprio Google para assinaturas
 * push, em vez de confiar só na origem da requisição). Verificado contra a chave pública real do
 * Google (JWKS), igual a qualquer verificação OIDC — `jwks` é injetável para permitir testar a
 * função com uma chave sintética (mesmo espírito do teste de HMAC do Spike 7 com um secret
 * sintético: não precisa da infraestrutura real do Google para provar que a verificação
 * criptográfica está correta).
 */
export async function verifyPushToken(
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
    return { valid: false, reason: error instanceof Error ? error.message : "Falha na verificação do token." };
  }
}
