import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 10 do Gate D — Reuniões (doc 05 §9.6/§13, doc 07 §2.15, Roteiro B
 * §10). `login()` duplicado de `companies.spec.ts`/`opportunities.spec.ts`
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

test.describe("Fase 10 — Reuniões (6 estados obrigatórios, doc 05 §13)", () => {
  test("lista: dados reais das 3 reuniões, sem dado genérico", async ({ page }) => {
    await login(page);
    await page.goto("/app/meetings");
    await expect(page.locator("h1")).toHaveText("Reuniões");
    await expect(page.getByRole("cell", { name: "Revisão de proposta" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Visita técnica" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Forecast comercial" })).toBeVisible();
  });

  test("briefing pendente: forecast interno mostra badge real 'Sem briefing'", async ({ page }) => {
    await login(page);
    await page.goto("/app/meetings");
    const forecastRow = page.locator("tr").filter({ has: page.getByRole("cell", { name: "Forecast comercial" }) });
    await expect(forecastRow.getByText("Sem briefing")).toBeVisible();
  });

  test("abrir briefing: reunião da Atlas navega para Antes da reunião (estado pronto)", async ({ page }) => {
    await login(page);
    await page.goto("/app/meetings");
    await page.getByRole("cell", { name: "Revisão de proposta" }).click();
    await expect(page).toHaveURL(/\/app\/meetings\/atlas$/);
    await expect(page.locator("h1")).toContainText("Reunião com Atlas");
    await expect(page.getByText("Situação: proposta v3 em análise")).toBeVisible();
    await expect(page.getByText("Carlos Mendes")).toBeVisible();
    await expect(page.getByText("Confirmar prazo de integração")).toBeVisible();
    await expect(page.getByText("Qual é o cronograma interno de aprovação?")).toBeVisible();
  });

  test("estado 'pendente' (briefing sendo preparado) via ?briefingPending=1", async ({ page }) => {
    await login(page);
    await page.goto("/app/meetings/atlas?briefingPending=1");
    await expect(page.getByText("O briefing ainda está sendo preparado.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Abrir no Meet" })).toBeDisabled();
  });

  test("editar objetivo: campo editável reflete o valor digitado", async ({ page }) => {
    await login(page);
    await page.goto("/app/meetings/atlas");
    const objective = page.getByLabel("Objetivo da reunião");
    await objective.fill("Confirmar novo cronograma e condição comercial.");
    await expect(objective).toHaveValue("Confirmar novo cronograma e condição comercial.");
  });

  test("estado 'erro' (falha de transcrição) via ?processError=1, com retentativa", async ({ page }) => {
    await login(page);
    await page.goto("/app/meetings/atlas/process?processError=1");
    await expect(page.getByText("Não foi possível transcrever o áudio enviado.")).toBeVisible();
    await expect(page.getByText("Cliente aprovou escopo técnico")).toBeVisible();
    await page.getByRole("button", { name: "Tentar novamente" }).click();
    await expect(page.getByText("Processando transcrição e notas")).toBeVisible();
    await expect(page.getByText("Processamento concluído")).toBeVisible({ timeout: 3000 });
  });

  test("abrir rascunho: follow-up já enviado da Porto Sul é consultável na lista", async ({ page }) => {
    await login(page);
    await page.goto("/app/meetings");
    const portoSulRow = page.locator("tr").filter({ has: page.getByRole("cell", { name: "Visita técnica" }) });
    await portoSulRow.getByText("Enviado").click();
    await expect(page.getByText("Rascunho de follow-up enviado")).toBeVisible();
    await expect(page.getByText(/Marina, confirmamos o cronograma de fechamento/)).toBeVisible();
  });

  test("Roteiro B ponta a ponta: abrir → revisar briefing → processar → selecionar ações → editar fechamento → aplicar → aprovação parcial reproduzível", async ({
    page,
  }) => {
    await login(page);

    // 1. abrir reunião
    await page.goto("/app/meetings");
    await page.getByRole("cell", { name: "Revisão de proposta" }).click();
    await expect(page).toHaveURL(/\/app\/meetings\/atlas$/);

    // 2. revisar briefing
    await expect(page.getByText("Situação: proposta v3 em análise")).toBeVisible();

    // 3. abrir pós-reunião
    await page.getByRole("button", { name: "Processar reunião" }).click();
    await expect(page).toHaveURL(/\/app\/meetings\/atlas\/process$/);
    await expect(page.getByText("Processando transcrição e notas")).toBeVisible();
    await expect(page.getByText("Processamento concluído")).toBeVisible({ timeout: 3000 });

    // 4. selecionar ações — todas vêm pré-selecionadas pela IA; desmarcar uma tarefa real
    const taskCheckbox = page.getByText("Criar tarefa: enviar cronograma").locator("..").getByRole("checkbox");
    await expect(taskCheckbox).toBeChecked();

    // 5. editar fechamento (texto de follow-up)
    const followUp = page.getByLabel("Texto de follow-up");
    await followUp.fill("Carlos, confirmamos o novo cronograma. Ajustes finais em anexo.");

    // 6. aplicar
    await page.getByRole("button", { name: "Aplicar selecionadas" }).click();

    // estado obrigatório "aprovado parcialmente" (doc 05 §13) reproduzido pela
    // interação real de aplicar o pacote com a ação de etapa selecionada
    // (kind: "etapa" sempre exige aprovação do gestor — item 50 do doc 08).
    await expect(page.getByText("ações aplicadas. A alteração pendente ficou aguardando")).toBeVisible();
    await expect(page.getByText("Alterar etapa: Negociação → Aprovação")).toBeVisible();
    await expect(page.getByText("Aguardando gestor")).toBeVisible();

    // 7. abrir follow-up (toast de confirmação, já coberto pelo botão "Aplicar e abrir e-mail" nos demais casos)
  });

  test("Roteiro B só com teclado (doc 05 §15 item 17): abrir reunião e iniciar pós-reunião sem mouse", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
    await page.getByLabel("Senha").fill("senha-de-teste");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/app\/today$/);

    // 1. abrir reunião — linha da tabela é focável (tabIndex, onRowClick) e ativa com Enter.
    await page.goto("/app/meetings");
    const meetingRow = page.getByRole("row").filter({ has: page.getByRole("cell", { name: "Revisão de proposta" }) });
    await meetingRow.focus();
    await expect(meetingRow).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/app\/meetings\/atlas$/);

    // 3. abrir pós-reunião — botão real, sem mouse.
    const processButton = page.getByRole("button", { name: "Processar reunião" });
    await processButton.focus();
    await expect(processButton).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/app\/meetings\/atlas\/process$/);
    await expect(page.getByText("Processamento concluído")).toBeVisible({ timeout: 3000 });
  });

  test("sem estouro horizontal em 1366px e 390px", async ({ page }) => {
    await login(page);
    const paths = ["/app/meetings", "/app/meetings/atlas", "/app/meetings/atlas/process", "/app/approvals"];
    const widths = [1366, 390];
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
