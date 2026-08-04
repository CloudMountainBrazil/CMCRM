import { afterAll, describe, expect, it } from "vitest";
import { passwordGrant, type TokenResponse } from "../src/oidc-client.js";
import { tenantContextFromAccessToken, createAppDb, withTenant } from "../src/tenant-bridge.js";
import { ACME_ORG_ID, CAFE_ORG_ID, oidcCfg, requireEnv, testUser, testUserTotp } from "./setup.js";

/**
 * A prova central deste spike (doc 06 §22, critério "organização"; doc 09 §3 amarra
 * Keycloak à RLS do Spike 2): o `organization_id` usado por `withTenant()` nunca é escrito
 * no teste — vem exclusivamente de decodificar e VALIDAR (assinatura RS256 contra o JWKS
 * real) um access token OIDC emitido pelo Keycloak para o usuário `admin@acme.test`.
 */
const appDb = createAppDb(requireEnv("APP_DATABASE_URL"));

afterAll(async () => {
  await appDb.destroy();
});

describe("Token real → withTenant()/RLS do Spike 2 (fronteira de tenant de ponta a ponta)", () => {
  it("claim org_id do token bate exatamente com organizations.id do tenant acme no Postgres", async () => {
    const { body } = await passwordGrant(oidcCfg, testUser.username, testUser.password, testUserTotp());
    const { access_token } = body as TokenResponse;

    const context = await tenantContextFromAccessToken(oidcCfg.baseUrl, oidcCfg.realm, "account", access_token);
    expect(context.organizationId).toBe(ACME_ORG_ID);
  });

  it("withTenant() com o org_id do token só enxerga empresas do tenant acme, nunca de cafe-bom-dia", async () => {
    const { body } = await passwordGrant(oidcCfg, testUser.username, testUser.password, testUserTotp());
    const { access_token } = body as TokenResponse;
    const context = await tenantContextFromAccessToken(oidcCfg.baseUrl, oidcCfg.realm, "account", access_token);

    const companies = await withTenant(appDb, context, (trx) => trx.selectFrom("companies").select(["organization_id", "name"]).execute());

    expect(companies.length).toBeGreaterThan(0);
    for (const company of companies) {
      expect(company.organization_id).toBe(ACME_ORG_ID);
      expect(company.organization_id).not.toBe(CAFE_ORG_ID);
    }
    expect(companies.some((c) => c.name.includes("Robótica"))).toBe(true);
    expect(companies.some((c) => c.name.includes("Café Bom Dia"))).toBe(false);
  });

  it("um token forjado (assinatura inválida) nunca chega a abrir contexto de tenant nenhum", async () => {
    const { body } = await passwordGrant(oidcCfg, testUser.username, testUser.password, testUserTotp());
    const { access_token } = body as TokenResponse;
    const [header, payload] = access_token.split(".");
    const forged = `${header}.${payload}.assinatura-forjada`;

    await expect(tenantContextFromAccessToken(oidcCfg.baseUrl, oidcCfg.realm, "account", forged)).rejects.toThrow();
  });
});
