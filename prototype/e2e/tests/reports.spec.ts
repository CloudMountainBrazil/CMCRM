import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 14 do Gate D — Roteiro D (gestor, doc 05 §10), completando o gap
 * deixado pela Fase 13 em Relatórios (doc 08 item 74): a aba "Pipeline em
 * risco" ganhou filtro de equipe e ação "Criar ação ao vendedor" por linha
 * especificamente para sustentar este roteiro ponta a ponta. `login()`
 * duplicado pelo mesmo motivo documentado em `directory.spec.ts`/`today.spec.ts`
 * (sem path mapping compartilhado entre `e2e` e `apps/web`).
 */
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
  await page.getByLabel("Senha").fill("senha-de-teste");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/today$/);
}

test.describe("Fase 14 — Roteiro D (gestor, doc 05 §10)", () => {
  test("abrir pipeline em risco → filtrar equipe → abrir Atlas → entender risco → criar ação ao vendedor", async ({ page }) => {
    // 1. abrir pipeline em risco.
    await login(page);
    await page.goto("/app/reports");
    await page.getByRole("tab", { name: "Pipeline em risco" }).click();
    await expect(page.getByRole("cell", { name: "Expansão Data Center" })).toBeVisible();
    await expect(page.getByRole("cell", { name: /Backbone de fibra/ })).toBeVisible();

    // 2. filtrar equipe — só as 2 oportunidades reais com `risks` explícito (item 72) estão em equipes diferentes (Enterprise/Governo e Infraestrutura), então o filtro reduz a lista de forma visível.
    await page.getByLabel("Filtrar por equipe").click();
    await page.getByRole("option", { name: "Enterprise" }).click();
    await expect(page.getByRole("cell", { name: "Expansão Data Center" })).toBeVisible();
    await expect(page.getByRole("cell", { name: /Backbone de fibra/ })).not.toBeVisible();

    // 4. entender risco — coluna "Motivos" mostra o motivo real antes de navegar (item 72: sem duplicar ausência de stakeholders aqui).
    const atlasRow = page.locator("tr").filter({ has: page.getByRole("cell", { name: "Expansão Data Center" }) });
    await expect(atlasRow.getByText(/Prazo, Aprovação de compras/)).toBeVisible();

    // 3. abrir Atlas.
    await atlasRow.getByRole("button", { name: "Expansão Data Center" }).click();
    await expect(page).toHaveURL(/\/app\/opportunities\/atlas-datacenter$/);
    await expect(page.getByRole("heading", { name: "Expansão Data Center" })).toBeVisible();

    // 5. criar ação ao vendedor.
    await page.goto("/app/reports");
    await page.getByRole("tab", { name: "Pipeline em risco" }).click();
    const atlasRowAgain = page.locator("tr").filter({ has: page.getByRole("cell", { name: "Expansão Data Center" }) });
    await atlasRowAgain.getByRole("button", { name: "Criar ação ao vendedor" }).click();
    await expect(page.getByText("Tarefa criada para Álvaro Sakae sobre Expansão Data Center.", { exact: true })).toBeVisible();
  });

  test("Roteiro D só com filtro (doc 05 §15 item 17 não exige teclado aqui — só Roteiros A/B/C): equipe Governo e Infraestrutura isola a Orion Telecom", async ({ page }) => {
    await login(page);
    await page.goto("/app/reports");
    await page.getByRole("tab", { name: "Pipeline em risco" }).click();
    await page.getByLabel("Filtrar por equipe").click();
    await page.getByRole("option", { name: "Governo e Infraestrutura" }).click();
    await expect(page.getByRole("cell", { name: /Backbone de fibra/ })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Expansão Data Center" })).not.toBeVisible();

    const orionRow = page.locator("tr").filter({ has: page.getByRole("cell", { name: /Backbone de fibra/ }) });
    await orionRow.getByRole("button", { name: "Criar ação ao vendedor" }).click();
    await expect(page.getByText("Tarefa criada para Álvaro Sakae sobre Backbone de fibra — Orion Telecom.", { exact: true })).toBeVisible();
  });
});
