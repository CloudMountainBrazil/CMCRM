import { describe, expect, it } from "vitest";
import { endSession, introspect, passwordGrant, refreshGrant, revokeToken, type TokenResponse } from "../src/oidc-client.js";
import { oidcCfg, testUser, testUserTotp } from "./setup.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("Ciclo de vida do token (doc 06 §22, critérios 'token' e 'logout')", () => {
  it("access token expira de verdade — introspection deixa de reportar active após o lifespan do client (6s, override em bootstrap-realm.ts)", async () => {
    const { body } = await passwordGrant(oidcCfg, testUser.username, testUser.password, testUserTotp());
    const { access_token, expires_in } = body as TokenResponse;
    expect(expires_in).toBeLessThanOrEqual(10);

    const beforeExpiry = await introspect(oidcCfg, access_token);
    expect(beforeExpiry.active).toBe(true);

    await sleep((expires_in + 2) * 1000);

    const afterExpiry = await introspect(oidcCfg, access_token);
    expect(afterExpiry.active).toBe(false);
  }, 20_000);

  it("logout (RP-initiated, end-session) invalida o refresh token — refresh subsequente falha", async () => {
    const { body } = await passwordGrant(oidcCfg, testUser.username, testUser.password, testUserTotp());
    const { refresh_token } = body as TokenResponse;
    expect(refresh_token).toBeTruthy();

    const beforeLogout = await refreshGrant(oidcCfg, refresh_token!);
    expect(beforeLogout.status).toBe(200);
    const rotatedRefreshToken = (beforeLogout.body as TokenResponse).refresh_token!;

    const logoutStatus = await endSession(oidcCfg, rotatedRefreshToken);
    expect([200, 204]).toContain(logoutStatus);

    const afterLogout = await refreshGrant(oidcCfg, rotatedRefreshToken);
    expect(afterLogout.status).toBe(400);
  });

  it("revogação explícita (/revoke, RFC 7009) do refresh token também invalida a sessão", async () => {
    const { body } = await passwordGrant(oidcCfg, testUser.username, testUser.password, testUserTotp());
    const { refresh_token } = body as TokenResponse;

    const revokeStatus = await revokeToken(oidcCfg, refresh_token!, "refresh_token");
    expect(revokeStatus).toBe(200);

    const afterRevoke = await refreshGrant(oidcCfg, refresh_token!);
    expect(afterRevoke.status).toBe(400);
  });
});
