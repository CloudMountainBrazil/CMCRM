import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin, trocarSenhaObrigatoria } from "./helpers/login.js";

/**
 * Captura das telas novas/alteradas da Fase 1 (doc 14 §6.2 passo 1: "screenshots em múltiplos
 * breakpoints com crítica visual de verdade"). Não é um teste de comportamento — é o insumo
 * repetível da revisão visual, com dado real numa organização recém-criada.
 *
 * Saída em `SCREENSHOT_DIR` (padrão `/tmp/cmcrm-fase1-screens`), fora do repositório: imagem
 * de revisão não é artefato versionado.
 */
const stamp = Date.now();
const adminEmail = `admin@fase1-visual-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase1 Visual ${stamp}`;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
const outputDir = process.env.SCREENSHOT_DIR ?? "/tmp/cmcrm-fase1-screens";

const BREAKPOINTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "tablet-834", width: 834, height: 1112 },
  { name: "mobile-390", width: 390, height: 844 },
];

test("captura as telas da Fase 1 em 3 breakpoints", async ({ page, request }) => {
  test.setTimeout(180_000);

  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase1 Visual", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "33.444.555/0001-66",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Comercial" }, { nome: "Equipe Pré-vendas" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, adminPassword);
  // A senha do assistente nasce provisória (19/09): o primeiro acesso troca.
  await trocarSenhaObrigatoria(page, adminPassword, "NovaSenha456!");
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });

  // Um usuário desativado e um perfil novo, para as telas mostrarem os estados reais da fase.
  await page.goto("/app/admin/users");
  await page.getByRole("button", { name: "Convidar usuário" }).click();
  await page.locator("#invite-name").fill("Vendedora Desligada");
  await page.locator("#invite-email").fill(`desligada+${stamp}@fase1-visual.test`);
  await page.locator("#invite-perfil").click();
  await page.getByRole("option", { name: "Executivo Comercial", exact: true }).click();
  await page.getByRole("button", { name: "Convidar", exact: true }).click();
  await page.getByRole("button", { name: "Concluir" }).click();

  const linha = page.getByRole("row", { name: /Vendedora Desligada/ });
  // A lista padrão só mostra quem trabalha: sem o filtro, a linha some ao desativar.
  await page.getByRole("checkbox", { name: "Mostrar inativos" }).check();
  await linha.getByRole("button", { name: /^Ações do usuário/ }).click();
  await page.getByRole("menuitem", { name: "Desativar" }).click();
  await page.locator("#deactivate-reason").fill("desligamento em 12/08");
  await page.getByRole("button", { name: "Desativar usuário" }).click();
  await expect(linha.getByText("Desativado")).toBeVisible({ timeout: 15_000 });

  await page.getByRole("tab", { name: "Perfis de acesso" }).click();
  await page.getByRole("button", { name: "+ Novo perfil" }).click();
  await page.locator("#profile-name").fill("Operacional Restrito");
  await page.locator('input[id="create-profile-business.write"]').check();
  await page.getByRole("button", { name: "Criar perfil" }).click();
  await expect(page.getByRole("button", { name: "Operacional Restrito", exact: true })).toBeVisible();

  for (const breakpoint of BREAKPOINTS) {
    await page.setViewportSize({ width: breakpoint.width, height: breakpoint.height });

    await page.goto("/app/admin/users");
    await expect(page.getByRole("tab", { name: "Usuários" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.screenshot({
      path: `${outputDir}/usuarios-${breakpoint.name}.png`,
      fullPage: true,
    });

    await page.getByRole("tab", { name: "Perfis de acesso" }).click();
    await page.waitForLoadState("networkidle");
    await page.screenshot({
      path: `${outputDir}/perfis-${breakpoint.name}.png`,
      fullPage: true,
    });

    await page.getByRole("tab", { name: "Equipes" }).click();
    await page.waitForLoadState("networkidle");
    await page.screenshot({
      path: `${outputDir}/equipes-${breakpoint.name}.png`,
      fullPage: true,
    });

    await page.goto("/app/admin/data-retention");
    await expect(page.getByRole("tab", { name: "Retenção", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.screenshot({
      path: `${outputDir}/retencao-${breakpoint.name}.png`,
      fullPage: true,
    });

    await page.getByRole("tab", { name: "Pedidos de titular" }).click();
    await page.waitForLoadState("networkidle");
    await page.screenshot({
      path: `${outputDir}/titulares-${breakpoint.name}.png`,
      fullPage: true,
    });

    await page.getByRole("tab", { name: "Exportação" }).click();
    await page.waitForLoadState("networkidle");
    await page.screenshot({
      path: `${outputDir}/exportacao-${breakpoint.name}.png`,
      fullPage: true,
    });
  }

  // Diálogos (a matriz de capacidades é o componente novo mais denso da fase).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/admin/users");
  await page.getByRole("tab", { name: "Perfis de acesso" }).click();
  await page.getByRole("button", { name: "+ Novo perfil" }).click();
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${outputDir}/dialogo-novo-perfil-desktop-1440.png` });
  await page.keyboard.press("Escape");

  await page.getByRole("tab", { name: "Usuários" }).click();
  await page.getByRole("row", { name: /Admin Fase1 Visual/ }).getByRole("button", { name: /^Ações do usuário/ }).click();
  await page.getByRole("menuitem", { name: "Desativar" }).click();
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${outputDir}/dialogo-desativar-desktop-1440.png` });
});
