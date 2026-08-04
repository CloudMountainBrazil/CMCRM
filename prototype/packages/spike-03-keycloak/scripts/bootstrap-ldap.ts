import "dotenv/config";
import { execFileSync } from "node:child_process";
import { AdminClient, getAdminToken } from "../src/keycloak-admin.js";

const LDAP_CONTAINER = "cmcrm-spike03-openldap";
const BASE_DN = "dc=cmcrm-spike03,dc=local";
const PEOPLE_OU = `ou=people,${BASE_DN}`;
const TEST_USER_DN = `uid=ldap-test,${PEOPLE_OU}`;

/**
 * Federação LDAP real (doc 06 §22, critério "LDAP"): usuário criado num OpenLDAP de
 * verdade (`docker exec ... ldapadd`, mesmo binário que um AD/LDAP corporativo real
 * ofereceria via `ldapmodify`), Keycloak configurado como User Storage Provider apontando
 * para ele (`editMode READ_ONLY` — Keycloak nunca guarda a senha, delega ao bind LDAP em
 * cada login, que é o modelo correto para não duplicar a fonte de verdade de identidade).
 *
 * Dois achados reais deste spike, os dois só aparecem em runtime, nunca no retorno da
 * própria chamada de criação do componente (ver ADR):
 *
 * 1. `parentId` do componente precisa ser o `id` interno do realm (UUID gerado pelo
 *    Keycloak), não o `realm` (nome). A Admin REST *aceita* e até lista de volta um
 *    componente criado com `parentId=<nome>` sem erro — mas o provider fica órfão: nunca é
 *    consultado no login nem no sync (falha silenciosa, sem log nenhum, nem em DEBUG).
 * 2. `userObjectClasses` com mais de uma classe (`inetOrgPerson, organizationalPerson`)
 *    gera um filtro LDAP que exige as DUAS classes literalmente presentes na entrada — a
 *    hierarquia de objectClass do LDAP não é implícita no schema do OpenLDAP por padrão;
 *    o LDIF deste script já lista a cadeia completa (`top`, `person`,
 *    `organizationalPerson`, `inetOrgPerson`) por isso.
 */
async function main() {
  const ldapAdminPassword = requireEnv("LDAP_ADMIN_PASSWORD");
  const ldapTestPassword = requireEnv("KEYCLOAK_LDAP_TEST_USER_PASSWORD");

  const ldif = [
    `dn: ${PEOPLE_OU}`,
    "objectClass: organizationalUnit",
    "ou: people",
    "",
    `dn: ${TEST_USER_DN}`,
    "objectClass: top",
    "objectClass: person",
    "objectClass: organizationalPerson",
    "objectClass: inetOrgPerson",
    "uid: ldap-test",
    "cn: LDAP Test User",
    "sn: Test",
    "mail: ldap-test@cmcrm-spike03.local",
    `userPassword: ${ldapTestPassword}`,
    "",
  ].join("\n");

  try {
    execFileSync(
      "docker",
      ["exec", "-i", LDAP_CONTAINER, "ldapadd", "-x", "-D", `cn=admin,${BASE_DN}`, "-w", ldapAdminPassword, "-H", "ldap://localhost"],
      { input: ldif, stdio: ["pipe", "pipe", "pipe"] },
    );
    console.log("entradas LDAP (ou=people, uid=ldap-test) criadas");
  } catch (error) {
    const stderr = (error as { stderr?: Buffer }).stderr?.toString() ?? "";
    if (stderr.includes("Already exists")) {
      console.log("entradas LDAP já existiam, ok");
    } else {
      throw error;
    }
  }

  const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
  const realm = requireEnv("KEYCLOAK_REALM");
  const token = await getAdminToken({
    baseUrl,
    adminUsername: requireEnv("KEYCLOAK_ADMIN_USER"),
    adminPassword: requireEnv("KEYCLOAK_ADMIN_PASSWORD"),
  });
  const admin = new AdminClient(baseUrl, token);

  const { json: realmRep } = await admin.request<{ id: string }>("GET", `/admin/realms/${realm}`);
  const realmId = realmRep?.id;
  if (!realmId) throw new Error(`não foi possível obter o id interno do realm ${realm}`);

  const componentsPath = `/admin/realms/${realm}/components?parent=${realmId}&type=org.keycloak.storage.UserStorageProvider`;
  const { json: components } = await admin.request<Array<{ id: string; name: string }>>("GET", componentsPath);
  let componentId = components?.find((c) => c.name === "cmcrm-openldap")?.id;

  if (!componentId) {
    await admin.request("POST", `/admin/realms/${realm}/components`, {
      name: "cmcrm-openldap",
      providerId: "ldap",
      providerType: "org.keycloak.storage.UserStorageProvider",
      parentId: realmId,
      config: {
        enabled: ["true"],
        editMode: ["READ_ONLY"],
        syncRegistrations: ["false"],
        vendor: ["other"],
        usernameLDAPAttribute: ["uid"],
        rdnLDAPAttribute: ["uid"],
        uuidLDAPAttribute: ["entryUUID"],
        userObjectClasses: ["inetOrgPerson, organizationalPerson"],
        connectionUrl: ["ldap://openldap:389"],
        usersDn: [PEOPLE_OU],
        authType: ["simple"],
        bindDn: [`cn=admin,${BASE_DN}`],
        bindCredential: [ldapAdminPassword],
        searchScope: ["1"],
        pagination: ["true"],
        importEnabled: ["true"],
      },
    });
    const { json: refreshed } = await admin.request<Array<{ id: string; name: string }>>("GET", componentsPath);
    componentId = refreshed?.find((c) => c.name === "cmcrm-openldap")?.id;
    console.log("componente de federação LDAP criado");
  } else {
    console.log("componente de federação LDAP já existia");
  }
  if (!componentId) throw new Error("não foi possível determinar o id do componente LDAP");

  const sync = await admin.request("POST", `/admin/realms/${realm}/user-storage/${componentId}/sync?action=triggerFullSync`);
  console.log("sync completo disparado:", sync.json);

  const found = await admin.findUserId(realm, "ldap-test");
  console.log(found ? "usuário ldap-test sincronizado do LDAP para o Keycloak: ok" : "ATENÇÃO: usuário ldap-test não apareceu após sync");
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`variável de ambiente ${name} ausente`);
  return value;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
