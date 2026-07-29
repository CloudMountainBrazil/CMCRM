import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 8 do Gate D — Empresas + Empresa 360 (doc 05 §9.4/§13, doc 07 §2.9).
 * `login()` duplicado de `routes.spec.ts`/`today.spec.ts`/`communications.spec.ts`
 * pelo mesmo motivo documentado lá (sem path mapping compartilhado entre
 * `e2e` e `apps/web`).
 */
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
  await page.getByLabel("Senha").fill("senha-de-teste");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/today$/);
}

test.describe("Fase 8 — Empresas (5 estados obrigatórios, doc 05 §13)", () => {
  test("normal: lista com dados reais, sem UUID/dado genérico", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies");
    await expect(page.locator("h1")).toHaveText("Empresas");
    await expect(page.getByRole("cell", { name: "Atlas Engenharia" })).toBeVisible();
    await expect(page.getByText("12 registros")).toBeVisible();
  });

  test("vazio (sem-registros): EmptyState de importação", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies?scenario=sem-registros");
    await expect(page.getByText("Nenhuma empresa cadastrada ainda")).toBeVisible();
    await expect(page.getByRole("button", { name: "Importar CSV" })).toBeVisible();
  });

  test("filtro vazio: busca sem correspondência mostra EmptyState com Limpar filtros", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies?q=zzznenhumaempresazzz");
    await expect(page.getByText("Nenhum resultado para os filtros aplicados")).toBeVisible();
    await page.getByRole("button", { name: "Limpar filtros" }).first().click();
    await expect(page.getByRole("cell", { name: "Atlas Engenharia" })).toBeVisible();
  });

  test("importando: banner de progresso com registros reais", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies?companiesImporting=1");
    await expect(page.getByText(/Importando carteira_clientes_julho\.csv/)).toBeVisible();
    await expect(page.getByRole("cell", { name: "Atlas Engenharia" })).toBeVisible();
  });

  test("erro: banner de falha com recuperação via Tentar novamente", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies?companiesError=1");
    await expect(page.getByText(/Não foi possível carregar a lista de empresas/)).toBeVisible();
    await page.getByRole("button", { name: "Tentar novamente" }).click();
    await expect(page.getByText(/Não foi possível carregar a lista de empresas/)).not.toBeVisible();
    await expect(page.getByRole("cell", { name: "Atlas Engenharia" })).toBeVisible();
  });
});

test.describe("Fase 8 — Interações obrigatórias (doc 05 §9.4)", () => {
  test("buscar filtra a lista pelo nome da empresa", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies");
    await page.getByLabel("Buscar empresas").fill("Orion");
    await expect(page.getByRole("cell", { name: "Orion Telecom" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Atlas Engenharia" })).not.toBeVisible();
  });

  test("ordenar por cabeçalho de coluna reordena a tabela", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies");
    await page.getByRole("button", { name: "Empresa", exact: true }).click();
    const firstRowBefore = await page.locator("tbody tr").first().innerText();
    await page.getByRole("button", { name: "Empresa", exact: true }).click();
    const firstRowAfter = await page.locator("tbody tr").first().innerText();
    expect(firstRowBefore).not.toEqual(firstRowAfter);
  });

  test("abrir painel lateral por linha, criar tarefa e abrir 360", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies");
    await page.getByRole("cell", { name: "Atlas Engenharia" }).click();
    await expect(page.getByRole("heading", { name: "Atlas Engenharia" })).toBeVisible();
    await page.getByRole("button", { name: "Criar tarefa" }).click();
    await expect(page.getByText("Tarefa criada para Atlas Engenharia.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Abrir 360" }).click();
    await expect(page).toHaveURL(/\/app\/companies\/atlas$/);
    await expect(page.getByRole("tab", { name: "Visão geral" })).toBeVisible();
  });

  test("navegar para oportunidade a partir do painel", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies");
    await page.getByRole("cell", { name: "Atlas Engenharia" }).click();
    await page.getByRole("button", { name: /Expansão Data Center/ }).click();
    await expect(page).toHaveURL(/\/app\/opportunities\/atlas-datacenter$/);
  });
});

test.describe("Fase 8 — Empresa 360 (9 abas, doc 07 §2.9)", () => {
  test("Atlas Engenharia: 9 abas, análise de conta completa na Visão geral", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies/atlas");
    const tabs = ["Visão geral", "Pessoas", "Oportunidades", "Atividades", "Comunicações", "Documentos", "Produtos", "Inteligência", "Histórico"];
    for (const label of tabs) {
      await expect(page.getByRole("tab", { name: label })).toBeVisible();
    }
    await expect(page.getByText("Share of wallet")).toBeVisible();
    await expect(page.getByText("Poder de compra")).toBeVisible();
    await expect(page.getByText("Hierarquia e mapa de influência")).toBeVisible();
    await expect(page.getByText("Carlos Mendes").first()).toBeVisible();

    await page.getByRole("tab", { name: "Pessoas" }).click();
    await expect(page.getByText("Roberto Nunes")).toBeVisible();
    await expect(page.getByText("Juliana Silva")).toBeVisible();

    await page.getByRole("tab", { name: "Documentos" }).click();
    await expect(page.getByText("Nenhum documento vinculado")).toBeVisible();
  });

  test("Porto Sul Terminais: 9 abas com EmptyState honesto onde não há dado real", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies/porto-sul");
    await expect(page.getByRole("heading", { name: "Porto Sul Terminais" })).toBeVisible();
    await expect(page.getByText("Share of wallet")).not.toBeVisible();
    await expect(page.getByText("Hierarquia e mapa de influência")).not.toBeVisible();

    await page.getByRole("tab", { name: "Pessoas" }).click();
    await expect(page.getByText("Nenhuma pessoa cadastrada")).toBeVisible();

    await page.getByRole("tab", { name: "Atividades" }).click();
    await expect(page.getByText("Reunião: Porto Sul — visita técnica")).toBeVisible();
  });

  test("slug inválido mostra estado de não encontrado, não crash", async ({ page }) => {
    await login(page);
    await page.goto("/app/companies/empresa-inexistente");
    await expect(page.getByText("Empresa não encontrada")).toBeVisible();
  });
});

test.describe("Fase 8 — responsividade (doc 05 §11)", () => {
  test("painel lateral funcional em 1366px, sem estouro horizontal", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await login(page);
    await page.goto("/app/companies");
    await page.getByRole("cell", { name: "Atlas Engenharia" }).click();
    await expect(page.getByRole("button", { name: "Abrir 360" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });

  test("Empresa 360 sem estouro horizontal em 1366px e 390px", async ({ page }) => {
    await login(page);
    for (const viewport of [
      { width: 1366, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto("/app/companies/atlas");
      await expect(page.getByRole("heading", { name: "Atlas Engenharia" })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow).toBe(false);
    }
  });
});
