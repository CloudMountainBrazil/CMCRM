import { test, expect } from "@playwright/test";

test("app web sobe e renderiza o placeholder da Fase 0", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText(/Protótipo navegável/i)).toBeVisible();
});
