import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 1 do doc 14 — mesma verificação de estouro horizontal que
 * `navigation-and-responsiveness.spec.ts` faz para as telas antigas, estendida às telas novas
 * desta fase. Mede `documentElement.scrollWidth` contra a viewport: a página não pode rolar
 * horizontalmente (tabelas largas rolam dentro do próprio container).
 */
const stamp = Date.now();
const adminEmail = `admin@fase1-overflow-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

test("telas novas da Fase 1 não estouram horizontalmente em 1366px e 390px", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Overflow", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: `Fase1 Overflow ${stamp}`,
        razaoSocial: `Fase1 Overflow ${stamp} Ltda`,
        cnpj: "55.666.777/0001-88",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Overflow" }],
    },
  });
  expect(bootstrap.ok()).toBeTruthy();

  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });

  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/app/admin/users", "/app/admin/data-retention"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${path} em ${width}px estourou ${overflow}px`).toBeLessThanOrEqual(1);
    }
  }
});
