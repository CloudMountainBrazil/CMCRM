import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 14 do Gate D — Automação Playwright: responsividade completa (doc 05
 * §11) e acessibilidade mínima (doc 05 §12, itens zoom 200%/redução de
 * movimento). Cada fase anterior já cobre overflow pontual nas suas
 * próprias rotas (1-4 larguras); esta suíte é a única que cobre as 7
 * resoluções do §11 numa mesma execução e gera screenshot de arquivo real
 * (não só asserção) para as 4 prioritárias. `login()`/`hideDevOverlay()`
 * duplicados pelo mesmo motivo documentado em `communications.spec.ts`
 * (sem path mapping compartilhado entre `e2e` e `apps/web`; o overlay de
 * cenário nunca aparece em screenshot final, mesma convenção da Fase 7).
 */
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
  await page.getByLabel("Senha").fill("senha-de-teste");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/today$/);
}

async function hideDevOverlay(page: Page) {
  await page.locator('[data-dev-overlay="root"]').evaluate((el) => {
    (el as HTMLElement).style.display = "none";
  });
}

/** Rotas principais do App Shell — uma por área de navegação, não as ~50 rotas completas (já auditadas pontualmente por cada spec de fase). */
const MAIN_ROUTES: Array<{ path: string; slug: string }> = [
  { path: "/app/today", slug: "app-today" },
  { path: "/app/communications", slug: "app-communications" },
  { path: "/app/companies", slug: "app-companies" },
  { path: "/app/opportunities", slug: "app-opportunities" },
  { path: "/app/meetings", slug: "app-meetings" },
  { path: "/app/reports", slug: "app-reports" },
  { path: "/app/admin/organization", slug: "app-admin-organization" },
];

const PRIORITY_RESOLUTIONS: Array<{ name: string; width: number; height: number }> = [
  { name: "1920x1080", width: 1920, height: 1080 },
  { name: "1440x900", width: 1440, height: 900 },
  { name: "1366x768", width: 1366, height: 768 },
  { name: "390x844", width: 390, height: 844 },
];

/** As 3 resoluções do doc 05 §11 fora das 4 prioritárias — só overflow/usabilidade, sem screenshot de arquivo (item explícito da Fase 14). */
const VERIFICATION_ONLY_RESOLUTIONS: Array<{ name: string; width: number; height: number }> = [
  { name: "1280x800", width: 1280, height: 800 },
  { name: "1024x768", width: 1024, height: 768 },
  { name: "768x1024", width: 768, height: 1024 },
];

test.describe("Fase 14 — screenshots de arquivo nas 4 resoluções prioritárias (doc 05 §11)", () => {
  test("login (não autenticado) nas 4 resoluções", async ({ page }) => {
    for (const resolution of PRIORITY_RESOLUTIONS) {
      await test.step(resolution.name, async () => {
        await page.setViewportSize({ width: resolution.width, height: resolution.height });
        await page.goto("/login", { waitUntil: "domcontentloaded" });
        await hideDevOverlay(page);
        await expect(page.locator("h1")).toBeVisible();
        await page.screenshot({ path: `screenshots/${resolution.name}/login.png`, fullPage: true });
      });
    }
  });

  for (const resolution of PRIORITY_RESOLUTIONS) {
    test(`rotas principais autenticadas em ${resolution.name}`, async ({ page }) => {
      await page.setViewportSize({ width: resolution.width, height: resolution.height });
      await login(page);
      for (const route of MAIN_ROUTES) {
        await test.step(`${resolution.name} — ${route.path}`, async () => {
          await page.goto(route.path, { waitUntil: "domcontentloaded" });
          await hideDevOverlay(page);
          await expect(page.locator("h1").first()).toBeVisible();
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow).toBeLessThanOrEqual(1);
          await page.screenshot({ path: `screenshots/${resolution.name}/${route.slug}.png`, fullPage: true });
        });
      }
    });
  }
});

test.describe("Fase 14 — verificação das 3 resoluções restantes do doc 05 §11 (sem screenshot)", () => {
  test("sem estouro horizontal e com conteúdo utilizável em 1280x800/1024x768/768x1024", async ({ page }) => {
    await login(page);
    for (const resolution of VERIFICATION_ONLY_RESOLUTIONS) {
      await page.setViewportSize({ width: resolution.width, height: resolution.height });
      for (const route of MAIN_ROUTES) {
        await test.step(`${resolution.name} — ${route.path}`, async () => {
          await page.goto(route.path, { waitUntil: "domcontentloaded" });
          await expect(page.locator("h1").first()).toBeVisible();
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow).toBeLessThanOrEqual(1);
        });
      }
    }
  });
});

test.describe("Fase 14 — acessibilidade mínima (doc 05 §12): zoom 200% e prefers-reduced-motion", () => {
  test("zoom 200% (viewport reduzido à metade — mesmos pixels CSS visíveis que 200% produziria em 1280×800, sem depender de CDP específico do Chromium): Roteiro A continua operável", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 640, height: 400 });
    await login(page);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.getByText("Recomendações · 5 itens")).toBeVisible();
    const openButton = page.getByRole("button", { name: "Abrir", exact: true }).first();
    await expect(openButton).toBeVisible();
    await openButton.click();
    await expect(page).toHaveURL(/\/app\/communications\/email-atlas(\?|$)/);
  });

  test("prefers-reduced-motion: recolher a sidebar (transition-[width] real) não trava nem deixa a transição pendurada", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await login(page);
    const sidebar = page.locator("aside[data-collapsed]");
    await expect(sidebar).toHaveAttribute("data-collapsed", "false");
    await page.getByRole("button", { name: "Recolher menu" }).click();
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");
    await expect(page.getByRole("button", { name: "Expandir menu" })).toBeVisible();
  });
});
