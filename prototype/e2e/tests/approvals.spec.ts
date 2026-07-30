import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 10 do Gate D — Aprovações (doc 05 §9.6/§13, doc 07 §2.15). `login()`
 * duplicado pelo mesmo motivo documentado em `companies.spec.ts`/
 * `opportunities.spec.ts`.
 */
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
  await page.getByLabel("Senha").fill("senha-de-teste");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/today$/);
}

test.describe("Fase 10 — Aprovações (doc 05 §9.6/§13)", () => {
  test("fila real: 4 solicitações reais, sem dado genérico", async ({ page }) => {
    await login(page);
    await page.goto("/app/approvals");
    await expect(page.locator("h1")).toHaveText("Aprovações");
    await expect(page.getByText("Atualizar oportunidade — Atlas Engenharia")).toBeVisible();
    await expect(page.getByText("Rascunho de e-mail — Orion Telecom")).toBeVisible();
    await expect(page.getByText("Mesclar empresas duplicadas — Metrovia Mobilidade")).toBeVisible();
    await expect(page.getByText("Desconto adicional — Nova Rota Concessões")).toBeVisible();
  });

  test("diff de campo real na proposta gerada pelo agente Reuniões", async ({ page }) => {
    await login(page);
    await page.goto("/app/approvals");
    const card = page.getByText("Atualizar oportunidade — Atlas Engenharia", { exact: true }).locator("..").locator("..").locator("..");
    await expect(card.getByText("30/08/2026")).toBeVisible();
    await expect(card.getByText("15/09/2026")).toBeVisible();
  });

  test("aprovar parcialmente: aprovar um item e deixar o outro pendente marca a solicitação como parcial", async ({
    page,
  }) => {
    await login(page);
    await page.goto("/app/approvals");
    const card = page.getByText("Desconto adicional — Nova Rota Concessões", { exact: true }).locator("..").locator("..").locator("..");
    await card.getByText("Desconto de 8% sobre tabela").locator("..").getByRole("button", { name: "Aprovar" }).click();
    await expect(card.getByText("Aprovada parcialmente")).toBeVisible();
    await expect(card.getByText("Prazo de pagamento estendido para 60 dias").locator("..").getByRole("button", { name: "Aprovar" })).toBeVisible();
  });

  test("aprovar e enviar: rascunho de e-mail de comunicação some da fila de pendentes", async ({ page }) => {
    await login(page);
    await page.goto("/app/approvals");
    await expect(page.getByText(/\d+ pendentes/)).toBeVisible();
    const card = page.getByText("Rascunho de e-mail — Orion Telecom", { exact: true }).locator("..").locator("..").locator("..");
    await card.getByRole("button", { name: "Aprovar e enviar" }).click();
    await expect(card.getByText("Aprovada", { exact: true })).toBeVisible();
    await expect(card.getByRole("button", { name: "Aprovar e enviar" })).toBeDisabled();
  });

  test("filtro por categoria: aba Comunicação mostra só o rascunho da Orion Telecom", async ({ page }) => {
    await login(page);
    await page.goto("/app/approvals");
    await page.getByRole("tab", { name: "Comunicação" }).click();
    await expect(page.getByText("Rascunho de e-mail — Orion Telecom")).toBeVisible();
    await expect(page.getByText("Mesclar empresas duplicadas — Metrovia Mobilidade")).toHaveCount(0);
  });

  test("aba Expiradas é honesta sobre a ausência de dado (sem cartão genérico)", async ({ page }) => {
    await login(page);
    await page.goto("/app/approvals");
    await page.getByRole("tab", { name: "Expiradas" }).click();
    await expect(page.getByText("Nenhuma aprovação nesta fila")).toBeVisible();
  });

  test("cenário 'aprovacao-parcial' (nº 13) chega ao mesmo estado visual da interação ao vivo", async ({ page }) => {
    await login(page);
    await page.goto("/app/approvals?scenario=aprovacao-parcial");
    const card = page.getByText("Desconto adicional — Nova Rota Concessões", { exact: true }).locator("..").locator("..").locator("..");
    await expect(card.getByText("Aprovada parcialmente")).toBeVisible();
  });
});
