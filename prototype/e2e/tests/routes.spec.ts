import { test, expect, type Page } from "@playwright/test";

/**
 * Rotas mínimas do protótipo (doc 05 §5). Duplicadas aqui (não importadas de
 * `apps/web/src/routes/config.ts`) porque o pacote `e2e` não compartilha
 * path mapping com `apps/web` — replicar a lista curta é mais simples do que
 * criar um pacote compartilhado só para isso nesta fase.
 */
const SETUP_ROUTES = [
  "/setup/welcome",
  "/setup/organization",
  "/setup/pipeline",
  "/setup/ai",
  "/setup/integrations",
  "/setup/review",
];

const APP_ROUTES = [
  "/app/today",
  "/app/communications",
  "/app/communications/email-atlas",
  "/app/communications/whatsapp-new-lead",
  "/app/tasks",
  "/app/meetings",
  "/app/meetings/atlas",
  "/app/meetings/atlas/process",
  "/app/approvals",
  "/app/groups",
  "/app/groups/atlas-holding",
  "/app/companies",
  "/app/companies/atlas",
  "/app/people",
  "/app/people/carlos-mendes",
  "/app/leads",
  "/app/leads/lead-whatsapp",
  "/app/opportunities",
  "/app/opportunities/atlas-datacenter",
  "/app/products",
  "/app/proposals",
  "/app/reports",
];

const ADMIN_ROUTES = [
  "/app/admin/organization",
  "/app/admin/users",
  "/app/admin/teams",
  "/app/admin/pipelines",
  "/app/admin/integrations",
  "/app/admin/integrations/google",
  "/app/admin/integrations/microsoft",
  "/app/admin/integrations/whatsapp",
  "/app/admin/ai",
  "/app/admin/ai/agents",
  "/app/admin/ai/agents/communication",
  "/app/admin/ai/agents/communication/test",
  "/app/admin/ai/skills",
  "/app/admin/ai/knowledge",
  "/app/admin/ai/autonomy",
  "/app/admin/ai/credentials",
  "/app/admin/ai/runs",
  "/app/admin/privacy",
  "/app/admin/audit",
];

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("fernanda.rocha@cloudmountain.com.br");
  await page.getByLabel("Senha").fill("senha-de-teste");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/today$/);
}

test.describe("Fase 4 — Router, App Shell e rotas em stub", () => {
  test("guard: /app/* sem sessão simulada redireciona para /login", async ({ page }) => {
    await page.goto("/app/today");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("guard: /app/admin/* sem canManageTeam redireciona para /app/today e some do nav", async ({ page }) => {
    await login(page);
    await expect(page.getByRole("link", { name: "Administração" })).toHaveCount(0);
    await page.goto("/app/admin/organization");
    await expect(page).toHaveURL(/\/app\/today$/);
  });

  test("guard: /app/admin/* com canManageTeam (cenário gestor) é acessível e aparece no nav", async ({ page }) => {
    await login(page);
    await page.goto("/app/today?scenario=usuario-gestor");
    await expect(page.getByRole("link", { name: "Administração" })).toBeVisible();
    await page.goto("/app/admin/organization?scenario=usuario-gestor");
    await expect(page).toHaveURL(/\/app\/admin\/organization/);
    await expect(page.locator("h1")).toBeVisible();
  });

  test("login e rotas de setup carregam sem 404/crash", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));

    await page.goto("/login");
    await expect(page.locator("h1")).toBeVisible();

    for (const route of SETUP_ROUTES) {
      await test.step(route, async () => {
        await page.goto(route);
        await expect(page.locator("h1")).toBeVisible();
      });
    }

    expect(pageErrors).toEqual([]);
  });

  test("todas as rotas do App Shell (/app/*) carregam sem 404/crash", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));

    await login(page);

    for (const route of APP_ROUTES) {
      await test.step(route, async () => {
        await page.goto(route);
        await expect(page.locator("h1")).toBeVisible();
      });
    }

    expect(pageErrors).toEqual([]);
  });

  test("todas as rotas de administração (/app/admin/*) carregam sem 404/crash", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));

    await login(page);
    await page.goto("/app/today?scenario=usuario-gestor");

    for (const route of ADMIN_ROUTES) {
      await test.step(route, async () => {
        await page.goto(`${route}?scenario=usuario-gestor`);
        await expect(page.locator("h1")).toBeVisible();
      });
    }

    expect(pageErrors).toEqual([]);
  });

  test("apenas um item de navegação fica ativo por vez", async ({ page }) => {
    await login(page);
    await page.goto("/app/today?scenario=usuario-gestor");

    const samplePaths = [
      "/app/today",
      "/app/communications",
      "/app/companies",
      "/app/opportunities",
      "/app/reports",
      "/app/admin/organization",
    ];

    for (const path of samplePaths) {
      await test.step(path, async () => {
        await page.goto(path);
        await expect(page.locator('nav [aria-current="page"]')).toHaveCount(1);
      });
    }
  });

  test("sem estouro horizontal em 1366px e 390px", async ({ page }) => {
    await login(page);

    const samplePaths = ["/app/today", "/app/communications", "/app/companies", "/app/opportunities"];
    const widths = [1366, 390];

    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of samplePaths) {
        await test.step(`${width}px — ${path}`, async () => {
          await page.goto(path, { waitUntil: "domcontentloaded" });
          await expect(page.locator("h1")).toBeVisible();
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(overflow).toBeLessThanOrEqual(1);
        });
      }
    }
  });
});
