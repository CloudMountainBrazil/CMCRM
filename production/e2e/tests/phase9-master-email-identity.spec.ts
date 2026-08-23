import "dotenv/config";
import { test, expect, type Page } from "@playwright/test";
import { entrarComCredencial, irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Fase 9 do plano de produção (doc 14 §8.2, decisão D32) — e-mail mestre por tenant.
 *
 * Prova, de ponta a ponta e sem mock:
 *  1. O admin fundador de um tenant novo já nasce e-mail mestre, visível na Administração.
 *  2. `POST /users/:id/master` é idempotente sobre quem já é mestre, e recusa (400) um alvo
 *     que não é `org_admin` — a validação real do endpoint, não decoração de UI.
 *  3. O único administrador continua travado por `assertNotSelf` (Fase 1, já provada em
 *     outra spec) — como hoje `org_admin` só existe no bootstrap (sem endpoint de promoção),
 *     essa é a proteção real que impede um tenant de ficar sem e-mail mestre; ver o
 *     relatório de fechamento da fase para o porquê de NÃO existir uma guarda dedicada.
 *  4. A regra de exclusividade de conta operacional por tenant (o mesmo e-mail não pode
 *     virar duas contas em duas organizações do mesmo realm) CONTINUA valendo — inclusive
 *     para o e-mail mestre, que não ganhou nenhuma exceção. Convidar o e-mail mestre de um
 *     tenant como membro de outro tenant continua recusado com 409.
 */
const stamp = Date.now();
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

const adminEmailA = `admin@fase9-doc14-a-${stamp}.test`;
const adminNameA = `Admin Fase9 A ${stamp}`;
const adminPasswordA = "SenhaForte123!";
const orgNameA = `Fase9 Doc14 A ${stamp}`;

const adminEmailB = `admin@fase9-doc14-b-${stamp}.test`;
const adminNameB = `Admin Fase9 B ${stamp}`;
const adminPasswordB = "SenhaForte123!";
const orgNameB = `Fase9 Doc14 B ${stamp}`;

const memberEmail = `membro+${stamp}@fase9-doc14.test`;

/**
 * Etapa 2 da integração do doc 14 — passou a usar os helpers compartilhados.
 *
 * A versão anterior era o padrão identity-first: preencher `#username`, clicar, preencher
 * `#password`, clicar. O realm não serve mais duas telas — `login.ftl` traz os dois campos no
 * MESMO formulário, então o primeiro clique **submetia com a senha vazia** e colhia uma falha de
 * autenticação real antes de a segunda tentativa passar. Funcionava, e custava uma falha de login
 * por execução num realm com `bruteForceProtected: true` e `failureFactor: 30`.
 *
 * Estes dois specs chegaram com esse padrão na etapa 1 porque a fase que os escreveu é anterior à
 * correção. `entrarComCredencial` submete uma vez só.
 */
async function loginReal(page: Page, email: string, password: string) {
  await irParaLoginDoKeycloak(page);
  await entrarComCredencial(page, email, password);
  await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });
}

async function readAccessToken(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(token).toBeTruthy();
  return token as string;
}

async function logout(page: Page) {
  await page.getByRole("button", { name: "Menu do usuário" }).click();
  await page.getByRole("menuitem", { name: "Sair" }).click();
  await page.waitForURL(/\/login$/);
}

async function bootstrap(
  request: import("@playwright/test").APIRequestContext,
  email: string,
  name: string,
  password: string,
  orgName: string,
) {
  const res = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: name, email, senha: password },
      organization: {
        nomeExibicao: orgName,
        razaoSocial: `${orgName} Ltda`,
        cnpj: "11.222.333/0001-44",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Base" }],
    },
  });
  expect(res.ok()).toBeTruthy();
}

test("e-mail mestre nasce com o fundador do tenant, é visível na Administração, e a exclusividade de conta operacional entre tenants continua provada", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);

  await bootstrap(request, adminEmailA, adminNameA, adminPasswordA, orgNameA);
  await bootstrap(request, adminEmailB, adminNameB, adminPasswordB, orgNameB);

  // --- 1. Org A: o admin fundador já nasce e-mail mestre, visível na Administração --------
  await loginReal(page, adminEmailA, adminPasswordA);
  const tokenAdminA = await readAccessToken(page);

  await page.goto("/app/admin/users");
  const linhaAdminA = page.getByRole("row", { name: new RegExp(adminNameA) });
  await expect(linhaAdminA.getByText("E-mail mestre")).toBeVisible();

  const listaA = await request.get(`${apiBase}/users`, {
    headers: { Authorization: `Bearer ${tokenAdminA}` },
  });
  expect(listaA.ok()).toBeTruthy();
  const usersA = (await listaA.json()) as Array<{
    id: string;
    email: string;
    role: string;
    isMasterEmail: boolean;
  }>;
  const adminARow = usersA.find((u) => u.email === adminEmailA);
  expect(adminARow?.role).toBe("org_admin");
  expect(adminARow?.isMasterEmail).toBe(true);

  // --- 2. Idempotente: chamar de novo com quem já é mestre não muda nada ------------------
  const idempotente = await request.post(`${apiBase}/users/${adminARow!.id}/master`, {
    headers: { Authorization: `Bearer ${tokenAdminA}` },
    data: {},
  });
  expect(idempotente.ok()).toBeTruthy();
  expect((await idempotente.json()).isMasterEmail).toBe(true);

  // --- 3. Convida um membro comum (perfil Visualizador, NÃO org_admin) em Org A -----------
  await page.getByRole("button", { name: "Convidar usuário" }).click();
  await page.locator("#invite-name").fill("Membro Fase9");
  await page.locator("#invite-email").fill(memberEmail);
  await page.locator("#invite-perfil").click();
  await page.getByRole("option", { name: "Visualizador", exact: true }).click();
  await page.getByRole("button", { name: "Convidar", exact: true }).click();
  await expect(page.locator("code")).toBeVisible();
  await page.getByRole("button", { name: "Concluir" }).click();

  const listaA2 = await request.get(`${apiBase}/users`, {
    headers: { Authorization: `Bearer ${tokenAdminA}` },
  });
  const usersA2 = (await listaA2.json()) as Array<{ id: string; email: string; role: string }>;
  const membro = usersA2.find((u) => u.email === memberEmail);
  expect(membro?.role).toBe("member");

  // --- 4. setMasterEmail RECUSA um alvo que não é org_admin (400 real, não decoração) -----
  const recusado = await request.post(`${apiBase}/users/${membro!.id}/master`, {
    headers: { Authorization: `Bearer ${tokenAdminA}` },
    data: {},
  });
  expect(recusado.status()).toBe(400);
  const corpoRecusado = (await recusado.json()) as { message: string };
  expect(corpoRecusado.message).toContain("Administrador da Organização");

  // --- 5. O único administrador não consegue se autodesligar (Fase 1, assertNotSelf) — é a
  // proteção real que impede o tenant de ficar sem e-mail mestre hoje (não existe endpoint
  // de promoção a org_admin para um segundo candidato assumir antes). -----------------------
  const autoDesligamento = await request.post(`${apiBase}/users/${adminARow!.id}/deactivate`, {
    headers: { Authorization: `Bearer ${tokenAdminA}` },
    data: {},
  });
  expect(autoDesligamento.status()).toBe(400);

  // --- 6. Org B também nasce com seu próprio e-mail mestre, independente do de A ----------
  await logout(page);
  await loginReal(page, adminEmailB, adminPasswordB);
  const tokenAdminB = await readAccessToken(page);

  await page.goto("/app/admin/users");
  const linhaAdminB = page.getByRole("row", { name: new RegExp(adminNameB) });
  await expect(linhaAdminB.getByText("E-mail mestre")).toBeVisible();

  // --- 7. Exclusividade cross-tenant NÃO regrediu: convidar o e-mail mestre de A como
  // membro de B continua recusado com 409 — o e-mail mestre não ganhou nenhuma exceção à
  // regra "1 e-mail = 1 conta por realm". ---------------------------------------------------
  const conflito = await request.post(`${apiBase}/users/invite`, {
    headers: { Authorization: `Bearer ${tokenAdminB}` },
    data: {
      name: "Tentativa Cross Tenant",
      email: adminEmailA,
      permissionProfileSlug: "visualizador",
    },
  });
  expect(conflito.status()).toBe(409);
  const corpoConflito = (await conflito.json()) as { message: string };
  expect(corpoConflito.message).toContain("já pertence a outra organização");
});
