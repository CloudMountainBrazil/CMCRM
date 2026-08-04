import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

export interface CmcrmTokenClaims extends JWTPayload {
  org_id?: string[];
  organization?: string[];
  preferred_username?: string;
}

/**
 * Validação real de assinatura via JWKS do realm (`jose`, RFC 7517/7519 completos — não é
 * um decode sem verificar). `createRemoteJWKSet` cacheia as chaves e resolve `kid` do
 * header automaticamente, incluindo rotação de chave do Keycloak sem reconfiguração manual.
 */
export function createTokenVerifier(baseUrl: string, realm: string, expectedAudience: string) {
  const jwks = createRemoteJWKSet(new URL(`${baseUrl}/realms/${realm}/protocol/openid-connect/certs`));
  const issuer = `${baseUrl}/realms/${realm}`;

  return async function verify(accessToken: string): Promise<CmcrmTokenClaims> {
    const { payload } = await jwtVerify(accessToken, jwks, { issuer, audience: expectedAudience });
    return payload as CmcrmTokenClaims;
  };
}

/**
 * doc 06 §7.6: `organization_id` nunca pode vir de um valor confiado sem prova — aqui a
 * prova é a assinatura RS256 do token verificada contra o JWKS real do Keycloak. Só depois
 * disso o claim de organização (mapper `oidc-organization-membership-mapper`, ver ADR)
 * pode alimentar o contexto de tenant do Spike 2. `org_id`/`organization` chegam como
 * array (um Keycloak Organization alias por vínculo de membership) — este spike modela
 * 1 usuário = 1 organização, então extrai o primeiro elemento e falha se ausente ou múltiplo,
 * ao invés de adivinhar qual usar.
 */
export function extractOrganizationId(claims: CmcrmTokenClaims): string {
  const values = claims.org_id;
  if (!values || values.length === 0) {
    throw new Error("token não contém claim org_id — usuário sem organização Keycloak vinculada");
  }
  if (values.length > 1) {
    throw new Error(`token com múltiplas organizações (${values.join(", ")}) — CMCRM ainda não modela multi-org por usuário`);
  }
  return values[0]!;
}
