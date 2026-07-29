import { test, expect } from "@playwright/test";

test("app web sobe e a raiz redireciona para /login sem sessão simulada", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
});
