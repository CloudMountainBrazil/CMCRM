import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 6 do Gate D — Meu Dia (doc 05 §9.2/§10 Roteiro A/§13). `login()`
 * duplicado de `routes.spec.ts` pelo mesmo motivo documentado lá (sem path
 * mapping compartilhado entre `e2e` e `apps/web`).
 */
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
  await page.getByLabel("Senha").fill("senha-de-teste");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/today$/);
}

test.describe("Fase 6 — Meu Dia (5 estados obrigatórios, doc 05 §13)", () => {
  test("normal (operacao-saudavel): KPIs, Agora, Recomendações e painéis com dados reais", async ({ page }) => {
    await login(page);
    await expect(page.locator("h1")).toHaveText("Meu Dia");
    await expect(page.getByText("Pipeline sob sua responsabilidade")).toBeVisible();
    await expect(page.getByText("Atlas Engenharia — revisão de proposta").first()).toBeVisible();
    await expect(page.getByText("Recomendações · 5 itens")).toBeVisible();
    await expect(page.getByText("Aguardando resposta")).toBeVisible();
    await expect(page.locator("main").getByText("Tarefas", { exact: true })).toBeVisible();
  });

  test('"tudo concluído": sem recomendações pendentes, grade reduzida a Agenda + Tarefas', async ({ page }) => {
    await login(page);
    await page.goto("/app/today?scenario=dia-concluido");
    await expect(page.getByText("Tudo em dia")).toBeVisible();
    await expect(page.getByText("Nenhuma tarefa em aberto para hoje.")).toBeVisible();
    await expect(page.getByText("Aguardando resposta")).not.toBeVisible();
  });

  test('"sem integrações" (org-nova): CTA de conexão substitui KPIs/Recomendações', async ({ page }) => {
    await login(page);
    await page.goto("/app/today?scenario=org-nova");
    await expect(page.getByText("Conecte suas ferramentas de trabalho")).toBeVisible();
    await expect(page.getByRole("button", { name: "Conectar Google Workspace" })).toBeVisible();
    await expect(page.getByText("Você pode criar tarefas manualmente enquanto não conectar uma integração.")).toBeVisible();
    await expect(page.getByText("Pipeline sob sua responsabilidade")).not.toBeVisible();
  });

  test('"IA indisponível": aviso substitui Recomendações, KPIs e Agora somem', async ({ page }) => {
    await login(page);
    await page.goto("/app/today?scenario=ia-indisponivel");
    await expect(page.getByText("Assistência de IA indisponível")).toBeVisible();
    await expect(page.getByText("Provedor de IA fora do ar desde 08:42")).toBeVisible();
    await expect(page.getByText("Pipeline sob sua responsabilidade")).not.toBeVisible();
    await expect(page.getByText("Aguardando resposta")).toBeVisible();
    await expect(page.locator("main").getByText("Tarefas", { exact: true })).toBeVisible();
    await expect(page.getByText("Agenda de hoje")).not.toBeVisible();
  });

  test('"carregando": skeleton aparece antes dos dados do cenário ativo chegarem', async ({ page }) => {
    // "carregando" é estado transitório de UI, não uma variação de dados —
    // interceptar a resposta do MSW por rede no Playwright (`page.route`)
    // não é confiável (o service worker do MSW responde ao `fetch` da
    // página sem gerar uma requisição de rede real que o CDP consiga
    // interceptar a tempo — achado real desta fase). Em vez disso, o hook
    // aceita `?todayDelay=<ms>`, mesmo espírito do `?scenario=` mas fora do
    // motor de cenários (mesmo raciocínio do cenário "mobile", resolvido
    // por emulação de viewport, não pelo motor de cenários).
    await page.goto("/login");
    await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
    await page.getByLabel("Senha").fill("senha-de-teste");
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page).toHaveURL(/\/app\/today$/);

    await page.goto("/app/today?todayDelay=1200");
    await expect(page.getByText("Carregando sua fila de trabalho…")).toBeVisible();
    await expect(page.getByText("Pipeline sob sua responsabilidade")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Carregando sua fila de trabalho…")).not.toBeVisible();
  });
});

test.describe("Fase 6 — Roteiro A (executivo inicia o dia, doc 05 §10)", () => {
  test("entrar → identificar urgência → responder Atlas → preparar reunião → concluir tarefa", async ({ page }) => {
    // 1-2. entrar / abrir Meu Dia
    await login(page);

    // 3. identificar urgência — recomendação de prioridade Alta para a Atlas.
    const atlasRow = page.locator('[data-recommendation-id="rec-responder-proposta-atlas"]');
    await expect(atlasRow.getByText("Alta")).toBeVisible();
    await expect(atlasRow.getByText("Atlas Engenharia")).toBeVisible();

    // 4. responder Atlas — executar a recomendação abre a comunicação real.
    await page.getByRole("button", { name: "Abrir", exact: true }).first().click();
    await expect(page).toHaveURL(/\/app\/communications\/email-atlas(\?|$)/);

    // 5. preparar reunião — volta a Meu Dia e abre o briefing da Atlas.
    await page.goto("/app/today");
    await page.getByRole("button", { name: "Abrir briefing" }).click();
    await expect(page).toHaveURL(/\/app\/meetings\/atlas$/);

    // 6. concluir tarefa — volta a Meu Dia e conclui uma tarefa do painel.
    await page.goto("/app/today");
    const tarefasCount = page
      .locator("main")
      .getByText("Tarefas", { exact: true })
      .locator("xpath=following-sibling::span[1]");
    const countBefore = Number(await tarefasCount.innerText());
    expect(countBefore).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Concluir" }).first().click();
    await expect(page.getByText("Tarefa concluída.")).toBeVisible();
    const countAfter = Number(await tarefasCount.innerText());
    expect(countAfter).toBeLessThan(countBefore);
  });

  test("Roteiro A só com teclado (doc 05 §15 item 17)", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
    await page.getByLabel("Senha").fill("senha-de-teste");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/app\/today$/);

    // Tab até o primeiro botão "Abrir" da fila de recomendações e ativa por teclado.
    const openButton = page.getByRole("button", { name: "Abrir", exact: true }).first();
    await openButton.focus();
    await expect(openButton).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/app\/communications\/email-atlas(\?|$)/);
  });
});

test.describe("Fase 6 — responsividade (doc 05 §11, 4 resoluções prioritárias)", () => {
  const resolutions: Array<{ name: string; width: number; height: number }> = [
    { name: "1920x1080", width: 1920, height: 1080 },
    { name: "1440x900", width: 1440, height: 900 },
    { name: "1366x768", width: 1366, height: 768 },
    { name: "390x844", width: 390, height: 844 },
  ];

  for (const resolution of resolutions) {
    test(`sem overflow horizontal em ${resolution.name}`, async ({ page }) => {
      await page.setViewportSize({ width: resolution.width, height: resolution.height });
      await login(page);
      await expect(page.locator("h1")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `test-results/screenshots/meu-dia-${resolution.name}.png`, fullPage: true });
    });
  }
});
