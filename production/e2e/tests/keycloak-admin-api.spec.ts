import { test, expect, type APIRequestContext } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Doc 18 Fase 3, item 5 (Alto §4.1 #7) — "pelo menos 1 caminho de chamada direta à Admin API
 * do Keycloak". `mfa-totp.spec.ts` já faz uma chamada real (PUT requiredActions) como PARTE
 * do fluxo de MFA; este spec é dedicado só à Admin API em si — sem depender do browser, prova
 * um ciclo real GET → PUT → GET contra a Admin REST API, no usuário criado pelo bootstrap real
 * desta organização descartável (nunca uma organização/usuário de cliente real).
 */

const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
const kcBase = process.env.KEYCLOAK_BASE_URL ?? "http://127.0.0.1:8280";
const realm = process.env.KEYCLOAK_REALM ?? "cmcrm";
const stamp = Date.now();

async function getKeycloakAdminToken(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${kcBase}/realms/master/protocol/openid-connect/token`, {
    form: {
      grant_type: "password",
      client_id: "admin-cli",
      username: process.env.KEYCLOAK_ADMIN_USER ?? "",
      password: process.env.KEYCLOAK_ADMIN_PASSWORD ?? "",
    },
  });
  expect(res.ok(), `falha ao obter admin token do Keycloak: ${res.status()} ${await res.text()}`).toBe(true);
  return ((await res.json()) as { access_token: string }).access_token;
}

test("Admin API real do Keycloak: GET → PUT → GET num usuário criado pelo bootstrap (doc 18 Fase 3, item 5)", async ({
  request,
}) => {
  const email = `admin@kc-admin-api-${stamp}.test`;
  const bootstrapRes = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin API E2E", email, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: `Admin API E2E ${stamp}`,
        razaoSocial: "Admin API E2E Testes LTDA",
        cnpj: "11222333000181",
        pais: "BR",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Admin API" }],
    },
  });
  expect(bootstrapRes.ok(), `bootstrap falhou: ${bootstrapRes.status()} ${await bootstrapRes.text()}`).toBe(true);

  const adminToken = await getKeycloakAdminToken(request);

  // GET real: localizar o usuário pelo e-mail.
  const getRes = await request.get(`${kcBase}/admin/realms/${realm}/users`, {
    params: { email, exact: "true" },
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  expect(getRes.ok()).toBe(true);
  const users = (await getRes.json()) as Array<{ id: string; email: string; enabled: boolean; firstName?: string }>;
  expect(users).toHaveLength(1);
  const user = users[0]!;
  expect(user.email).toBe(email);
  expect(user.enabled).toBe(true);
  expect(user.firstName, "nomeCompleto do bootstrap deveria ter virado firstName real no Keycloak").toBeTruthy();

  // PUT real: muda um atributo real (nunca destrutivo — só o rótulo do usuário de teste).
  const newFirstName = `${user.firstName} Editado Via Admin Api`;
  const putRes = await request.put(`${kcBase}/admin/realms/${realm}/users/${user.id}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: { firstName: newFirstName },
  });
  expect(putRes.status(), await putRes.text()).toBe(204);

  // GET real de novo: confirma que o PUT realmente persistiu (não confia no 204 sozinho).
  const getAfterRes = await request.get(`${kcBase}/admin/realms/${realm}/users/${user.id}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  expect(getAfterRes.ok()).toBe(true);
  const userAfter = (await getAfterRes.json()) as { firstName: string };
  expect(userAfter.firstName).toBe(newFirstName);
});
