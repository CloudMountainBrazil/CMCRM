import { Injectable } from "@nestjs/common";
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";

export interface CmcrmTokenClaims extends JWTPayload {
  org_id?: string[];
  preferred_username?: string;
  email?: string;
}

/**
 * Verificação real de assinatura via JWKS do realm Keycloak — mesmo mecanismo provado no
 * Gate E, Spike 3 (ADR 0004 §3.1.1/§3.2), copiado tal qual (doc 10 §2 item 5), não
 * reinventado. `createRemoteJWKSet` cacheia as chaves e resolve `kid` automaticamente,
 * inclusive rotação de chave do Keycloak sem reconfiguração manual.
 */
@Injectable()
export class KeycloakJwtService {
  private readonly jwks: JWTVerifyGetKey;
  private readonly issuer: string;
  private readonly audience: string;

  constructor() {
    const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
    const realm = requireEnv("KEYCLOAK_REALM");
    this.audience = requireEnv("KEYCLOAK_AUDIENCE");
    this.issuer = `${baseUrl}/realms/${realm}`;
    this.jwks = createRemoteJWKSet(new URL(`${this.issuer}/protocol/openid-connect/certs`));
  }

  async verify(accessToken: string): Promise<CmcrmTokenClaims> {
    const { payload } = await jwtVerify(accessToken, this.jwks, { issuer: this.issuer, audience: this.audience });
    return payload as CmcrmTokenClaims;
  }

  /**
   * doc 06 §7.6: `organization_id` nunca vem de um valor confiado sem prova — a prova é a
   * assinatura RS256 verificada acima. `org_id` chega como array (um alias de Keycloak
   * Organization por vínculo de membership, ADR 0004 §3.1); CMCRM ainda não modela
   * multi-org por usuário, então exige exatamente um elemento.
   */
  extractOrganizationId(claims: CmcrmTokenClaims): string {
    const values = claims.org_id;
    if (!values || values.length === 0) {
      throw new Error("token não contém claim org_id — usuário sem organização Keycloak vinculada");
    }
    if (values.length > 1) {
      throw new Error(`token com múltiplas organizações (${values.join(", ")}) — CMCRM ainda não modela multi-org por usuário`);
    }
    return values[0]!;
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`variável de ambiente ${name} ausente — ver .env.example`);
  return value;
}
