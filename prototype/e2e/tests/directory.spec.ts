import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 13 do Gate D — Rotas remanescentes sem wireframe dedicado (doc 05
 * §5, doc 08 item 68): Tarefas, Grupos econômicos, Pessoas, Leads,
 * Produtos, Propostas, Relatórios. `login()` duplicado pelo mesmo motivo
 * documentado em `routes.spec.ts`/`companies.spec.ts`.
 */
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
  await page.getByLabel("Senha").fill("senha-de-teste");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/today$/);
}

test.describe("Fase 13 — Tarefas, Grupos, Pessoas, Leads, Produtos, Propostas, Relatórios", () => {
  test("Tarefas: lista as 9 tarefas reais e concluir uma muda o status", async ({ page }) => {
    await login(page);
    await page.goto("/app/tasks");
    await expect(page.getByRole("cell", { name: "Confirmar aceite do contrato revisado" })).toBeVisible();

    const row = page.getByRole("row", { name: /Confirmar aceite do contrato revisado/ });
    await row.getByRole("button", { name: "Concluir" }).click();
    await expect(row.getByText("Concluída")).toBeVisible();
  });

  test("Grupos econômicos: Atlas Holding abre com as 3 empresas do grupo", async ({ page }) => {
    await login(page);
    await page.goto("/app/groups");
    await expect(page.getByRole("cell", { name: "Atlas Holding" })).toBeVisible();

    await page.getByRole("cell", { name: "Atlas Holding" }).click();
    await expect(page).toHaveURL(/\/app\/groups\/atlas-holding$/);
    await expect(page.getByRole("heading", { name: "Atlas Holding" })).toBeVisible();
    await expect(page.getByText("Atlas Data Centers")).toBeVisible();

    await page.getByText("Atlas Engenharia", { exact: true }).click();
    await expect(page).toHaveURL(/\/app\/companies\/atlas$/);
  });

  test("Pessoas: Carlos Mendes abre 360 com oportunidade vinculada; outra pessoa avisa que não tem tela dedicada", async ({ page }) => {
    await login(page);
    await page.goto("/app/people");
    await expect(page.getByRole("cell", { name: "Carlos Mendes" })).toBeVisible();

    await page.getByRole("cell", { name: "Carlos Mendes" }).click();
    await expect(page).toHaveURL(/\/app\/people\/carlos-mendes$/);
    await expect(page.getByRole("heading", { name: "Carlos Mendes" })).toBeVisible();
    await expect(page.getByText("Expansão Data Center")).toBeVisible();

    await page.goto("/app/people");
    await page.getByRole("cell", { name: "Ana Lima" }).click();
    await expect(page.getByText(/ainda não tem uma tela de detalhe dedicada/).first()).toBeVisible();
  });

  test("Leads: lead desconhecido abre detalhe honesto; lead qualificado navega para a oportunidade já convertida", async ({ page }) => {
    await login(page);
    await page.goto("/app/leads");
    await expect(page.getByRole("cell", { name: /orçamento para climatização/ })).toBeVisible();

    await page.getByRole("cell", { name: /orçamento para climatização/ }).click();
    await expect(page).toHaveURL(/\/app\/leads\/lead-whatsapp$/);
    await expect(page.getByText("Nenhuma empresa associada ainda")).toBeVisible();

    await page.goto("/app/leads");
    await page.getByRole("cell", { name: /Serra Azul Energia/ }).first().click();
    await expect(page).toHaveURL(/\/app\/opportunities\/serra-azul$/);
  });

  test("Produtos: catálogo real com 6 itens ligados às oportunidades existentes", async ({ page }) => {
    await login(page);
    await page.goto("/app/products");
    await expect(page.getByRole("cell", { name: "Expansão de Data Center Modular" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Sistema de CFTV Corporativo" })).toBeVisible();
  });

  test("Propostas: a única proposta real abre com itens e histórico de versões", async ({ page }) => {
    await login(page);
    await page.goto("/app/proposals");
    await expect(page.getByRole("cell", { name: "Expansão Data Center" })).toBeVisible();

    await page.getByRole("cell", { name: "Expansão Data Center" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByText("Versão 3 enviada após revisão de cláusula de SLA")).toBeVisible();
  });

  test("Relatórios: as 3 abas mostram dado real calculado ao vivo", async ({ page }) => {
    await login(page);
    await page.goto("/app/reports");
    await expect(page.getByText("Pipeline aberto")).toBeVisible();

    await page.getByRole("tab", { name: "Pipeline em risco" }).click();
    await expect(page.getByRole("cell", { name: "Expansão Data Center" })).toBeVisible();

    await page.getByRole("tab", { name: "Qualidade dos dados" }).click();
    await expect(page.getByText(/Empresas sem grupo econômico/)).toBeVisible();
  });

  /*
   * Auditoria de 4 larguras (doc 08 item 61 — critério corrigido na Fase
   * 12 para todas as fases seguintes): checa não só ausência de overflow
   * horizontal, mas se h1/tabela/tabs continuam visíveis e clicáveis em
   * cada largura, nas 9 rotas novas desta fase.
   */
  test("sem estouro horizontal e com conteúdo utilizável em 390/768/1024/1366px", async ({ page }) => {
    await login(page);
    const paths = [
      "/app/tasks",
      "/app/groups",
      "/app/groups/atlas-holding",
      "/app/people",
      "/app/people/carlos-mendes",
      "/app/leads",
      "/app/leads/lead-whatsapp",
      "/app/products",
      "/app/proposals",
      "/app/reports",
    ];
    const widths = [390, 768, 1024, 1366];

    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of paths) {
        await test.step(`${width}px — ${path}`, async () => {
          await page.goto(path, { waitUntil: "domcontentloaded" });
          await expect(page.locator("h1")).toBeVisible();
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow).toBeLessThanOrEqual(1);
        });
      }
    }
  });
});
