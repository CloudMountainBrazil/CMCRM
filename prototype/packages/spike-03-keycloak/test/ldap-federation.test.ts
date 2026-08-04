import { describe, expect, it } from "vitest";
import { passwordGrant } from "../src/oidc-client.js";
import { baseUrl, realm, requireEnv } from "./setup.js";

/**
 * doc 06 §22, critério "LDAP" — federação real: usuário existe só no OpenLDAP
 * (`docker-compose.yml`, container `cmcrm-spike03-openldap`), Keycloak configurado como
 * User Storage Provider `READ_ONLY` (`scripts/bootstrap-ldap.ts`). O login abaixo só passa
 * se o Keycloak de fato fizer bind contra o LDAP em tempo real — não há senha nenhuma
 * armazenada no Keycloak para este usuário.
 */
describe("Federação LDAP (doc 06 §22, critério 'LDAP')", () => {
  it("autentica um usuário cuja única fonte de credencial é o OpenLDAP (bind delegado, READ_ONLY)", async () => {
    const cfg = {
      baseUrl,
      realm,
      clientId: "cmcrm-app",
      clientSecret: requireEnv("KEYCLOAK_APP_CLIENT_SECRET"),
    };
    const { status, body } = await passwordGrant(cfg, "ldap-test", requireEnv("KEYCLOAK_LDAP_TEST_USER_PASSWORD"), undefined, "openid");
    expect(status).toBe(200);
    expect((body as { token_type: string }).token_type).toBe("Bearer");
  });

  it("rejeita senha errada para o mesmo usuário federado (prova que a validação é real, não um bypass)", async () => {
    const cfg = {
      baseUrl,
      realm,
      clientId: "cmcrm-app",
      clientSecret: requireEnv("KEYCLOAK_APP_CLIENT_SECRET"),
    };
    const { status } = await passwordGrant(cfg, "ldap-test", "senha-definitivamente-errada", undefined, "openid");
    expect(status).toBe(401);
  });
});
