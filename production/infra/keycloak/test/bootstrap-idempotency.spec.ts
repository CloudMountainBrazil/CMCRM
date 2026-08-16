import "dotenv/config";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AdminClient, getAdminToken } from "../src/keycloak-admin.js";

/**
 * Fase 3 do doc 18 (item 4): `infra/keycloak` nunca teve teste automatizado — é o pacote que
 * provisiona realm/client/organization/usuário de Keycloak de **produção**
 * (`scripts/bootstrap-realm.ts`). Este spec roda o script REAL via subprocesso (mesmo
 * binário/entrada que produção usa, não uma reimplementação) DUAS VEZES seguidas contra um
 * realm de TESTE isolado e prova, contra a Admin REST API real (sem mock), que a 2ª execução
 * não duplica nada — confirma que o padrão "get-then-create" de `AdminClient` (`ensureRealm`/
 * `ensureClient`/`ensureOrganization`/`ensureUser`, `src/keycloak-admin.ts`) funciona de fato.
 *
 * Isolamento: o `docker-compose.yml` deste pacote define só UMA instância de Keycloak
 * (nomeada como produção, já rodando em cmcrm-dev-01) — não há uma segunda instância
 * "efêmera" para subir. O isolamento aqui vem de um REALM próprio e descartável
 * (`cmcrm-idempotency-test-<random>`), nunca o realm/organização real (`cmcrm`/
 * `DEV_ORG_ID` do `.env`). O realm de teste é removido antes (defensivo, caso uma execução
 * anterior tenha falhado no meio) e depois do teste.
 *
 * Autenticação: usa `KEYCLOAK_ADMIN_USER`/`KEYCLOAK_ADMIN_PASSWORD` (grant_type=password
 * contra `admin-cli` no realm `master`, super-admin real do servidor) — o MESMO caminho que
 * `bootstrap-realm.ts` sempre usou. Isso é deliberadamente DIFERENTE do client de service
 * account `cmcrm-api-service` que `apps/api` usa para `POST /organizations/bootstrap`
 * (achado da Fase 2.5, §2 Fase 3 do doc 18: aquele client está com "Account is not fully set
 * up", 400 invalid_grant, neste host). Se este teste também falhar com invalid_grant, é sinal
 * de que o problema é mais amplo que o client `cmcrm-api-service` — ver relatório da fase.
 */

const testDir = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(testDir, "..");
const tsxBin = path.join(packageRoot, "node_modules/.bin/tsx");

const testRealm = `cmcrm-idempotency-test-${randomUUID().slice(0, 8)}`;
const testOrgAlias = randomUUID();
const testUserEmail = `admin@${testRealm}.invalid`;
const testUserPassword = randomUUID();

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `variável de ambiente ${name} ausente — copie infra/keycloak/.env.example para .env antes de rodar este teste`,
    );
  }
  return value;
}

const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
const adminUsername = requireEnv("KEYCLOAK_ADMIN_USER");
const adminPassword = requireEnv("KEYCLOAK_ADMIN_PASSWORD");

let admin: AdminClient;

/** Token novo a cada teste — evita falso-negativo por expiração do access token do master. */
async function freshAdminClient(): Promise<AdminClient> {
  const token = await getAdminToken({ baseUrl, adminUsername, adminPassword });
  return new AdminClient(baseUrl, token);
}

async function deleteTestRealmIfExists(client: AdminClient): Promise<void> {
  await client.request("DELETE", `/admin/realms/${testRealm}`);
}

function runBootstrapOnce() {
  return spawnSync(tsxBin, ["scripts/bootstrap-realm.ts"], {
    cwd: packageRoot,
    env: {
      ...process.env,
      KEYCLOAK_BASE_URL: baseUrl,
      KEYCLOAK_ADMIN_USER: adminUsername,
      KEYCLOAK_ADMIN_PASSWORD: adminPassword,
      // Realm/org/usuário de TESTE dedicados — nunca o `cmcrm`/DEV_ORG_ID real do .env.
      KEYCLOAK_REALM: testRealm,
      WEB_ORIGIN: "http://localhost:5173",
      DEV_ORG_ID: testOrgAlias,
      DEV_ORG_NAME: "CMCRM Idempotency Test",
      DEV_ORG_DOMAIN: `${testRealm}.invalid`,
      DEV_USER_EMAIL: testUserEmail,
      DEV_USER_PASSWORD: testUserPassword,
    },
    encoding: "utf-8",
    timeout: 30000,
  });
}

beforeAll(async () => {
  admin = await freshAdminClient();
  await deleteTestRealmIfExists(admin);
});

afterAll(async () => {
  const client = await freshAdminClient();
  await deleteTestRealmIfExists(client);
});

beforeEach(async () => {
  admin = await freshAdminClient();
});

describe("bootstrap-realm.ts — idempotência real (Fase 3, doc 18, item 4)", () => {
  it("rodar o script real duas vezes seguidas termina com sucesso nas duas execuções", () => {
    const first = runBootstrapOnce();
    expect(first.status, `1ª execução falhou (status ${first.status}):\n${first.stderr}\n${first.stdout}`).toBe(0);

    const second = runBootstrapOnce();
    expect(second.status, `2ª execução falhou (status ${second.status}):\n${second.stderr}\n${second.stdout}`).toBe(0);
  });

  it("client 'cmcrm-web' existe exatamente 1 vez, com os 2 protocol mappers sem duplicar", async () => {
    const { json: clients } = await admin.request<Array<{ id: string; clientId: string }>>(
      "GET",
      `/admin/realms/${testRealm}/clients?clientId=cmcrm-web`,
    );
    expect(clients).toHaveLength(1);
    const clientInternalId = clients![0]!.id;

    const { json: mappers } = await admin.request<Array<{ name: string }>>(
      "GET",
      `/admin/realms/${testRealm}/clients/${clientInternalId}/protocol-mappers/models`,
    );
    expect(mappers!.filter((m) => m.name === "cmcrm-org-id")).toHaveLength(1);
    expect(mappers!.filter((m) => m.name === "cmcrm-web-audience")).toHaveLength(1);
  });

  it("organization de teste (alias=DEV_ORG_ID) existe exatamente 1 vez", async () => {
    const { json: allOrgs } = await admin.request<Array<{ alias: string }>>(
      "GET",
      `/admin/realms/${testRealm}/organizations?first=0&max=100`,
    );
    const matches = allOrgs!.filter((o) => o.alias === testOrgAlias);
    expect(matches).toHaveLength(1);
  });

  it("usuário admin de teste existe exatamente 1 vez e é membro único da organization", async () => {
    const { json: users } = await admin.request<Array<{ id: string; username: string }>>(
      "GET",
      `/admin/realms/${testRealm}/users?username=${encodeURIComponent(testUserEmail)}&exact=true`,
    );
    expect(users).toHaveLength(1);
    const userId = users![0]!.id;

    const found = await admin.findOrganizationByAlias(testRealm, testOrgAlias);
    expect(found).not.toBeNull();

    const { json: members } = await admin.request<Array<{ id: string }>>(
      "GET",
      `/admin/realms/${testRealm}/organizations/${found!.id}/members`,
    );
    expect(members).toHaveLength(1);
    expect(members![0]!.id).toBe(userId);
  });
});
