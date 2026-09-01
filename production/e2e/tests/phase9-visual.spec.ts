import "dotenv/config";
import { test, expect } from "@playwright/test";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * Captura da tela de Usuários com o e-mail mestre (Fase 9, doc 14 §6.2 passo 1). Não é teste
 * de comportamento — insumo repetível para a crítica visual (o comportamento já está provado
 * em `phase9-master-email-identity.spec.ts`).
 */
const stamp = Date.now();
const adminEmail = `admin@fase9-visual-${stamp}.test`;
const adminName = `Admin Fase9 Visual ${stamp}`;
const adminPassword = "SenhaForte123!";
const orgDisplayName = `Fase9 Visual ${stamp}`;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
const outputDir = process.env.SCREENSHOT_DIR ?? "/tmp/cmcrm-fase9-screens";

const BREAKPOINTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "tablet-834", width: 834, height: 1112 },
  { name: "mobile-390", width: 390, height: 844 },
];

test("captura a tela de Usuários com o e-mail mestre em 3 breakpoints", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);

  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: adminName, email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "77.888.999/0001-00",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Base" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  /**
   * Etapa 2 da integração do doc 14 — helpers compartilhados no lugar do padrão identity-first.
   * A tela de entrada serve e-mail e senha no MESMO formulário, então preencher e clicar duas
   * vezes submetia a primeira com a senha vazia e colhia uma falha de autenticação real.
   * `entrarComCredencial` submete uma vez só — hoje contra o `LoginRateLimitGuard` do próprio
   * produto, que conta 10 tentativas por e-mail por minuto.
   */
  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, adminPassword);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });

  // Um segundo usuário comum, para o badge do e-mail mestre aparecer ao lado de quem NÃO o tem.
  await page.goto("/app/admin/users");
  await page.getByRole("button", { name: "Convidar usuário" }).click();
  await page.locator("#invite-name").fill("Vendedora Sem Mestre");
  await page.locator("#invite-email").fill(`vendedora+${stamp}@fase9-visual.test`);
  await page.locator("#invite-perfil").click();
  await page.getByRole("option", { name: "Executivo Comercial", exact: true }).click();
  await page.getByRole("button", { name: "Convidar", exact: true }).click();
  await page.getByRole("button", { name: "Concluir" }).click();

  const linhaAdmin = page.getByRole("row", { name: new RegExp(adminName) });
  await expect(linhaAdmin.getByText("E-mail mestre")).toBeVisible();

  for (const breakpoint of BREAKPOINTS) {
    await page.setViewportSize({ width: breakpoint.width, height: breakpoint.height });
    await page.goto("/app/admin/users");
    await expect(page.getByRole("tab", { name: "Usuários" })).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({
      path: `${outputDir}/usuarios-email-mestre-${breakpoint.name}.png`,
      fullPage: true,
    });
  }
});
