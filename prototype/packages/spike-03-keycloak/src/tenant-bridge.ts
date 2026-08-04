import { createDb, createPool } from "spike-02-db/src/db.js";
import { withTenant, type TenantContext } from "spike-02-db/src/tenant-context.js";
import type { Database } from "spike-02-db/src/types.js";
import type { Kysely } from "kysely";
import { createTokenVerifier, extractOrganizationId, type CmcrmTokenClaims } from "./jwt-verify.js";

/**
 * O ponto inteiro deste spike (doc 09 §3, critério "organização" do Spike 04/doc 06 §22):
 * o `organization_id` que abre o contexto de tenant do Spike 2 nunca é lido de uma
 * variável fixa no código nem de um parâmetro de URL — vem exclusivamente de um claim de
 * um access token OIDC real, com assinatura verificada contra o JWKS do Keycloak. Um
 * client malicioso não pode se passar por outro tenant só trocando um parâmetro: teria
 * que forjar a assinatura RS256 do Keycloak.
 */
export async function tenantContextFromAccessToken(
  baseUrl: string,
  realm: string,
  audience: string,
  accessToken: string,
): Promise<TenantContext> {
  const verify = createTokenVerifier(baseUrl, realm, audience);
  const claims: CmcrmTokenClaims = await verify(accessToken);
  const organizationId = extractOrganizationId(claims);
  return { organizationId, userId: claims.sub };
}

export function createAppDb(appDatabaseUrl: string): Kysely<Database> {
  return createDb(createPool(appDatabaseUrl, 5));
}

export { withTenant };
