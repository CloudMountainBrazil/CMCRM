import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 12 do Gate D — Administração parte 2 (IA), doc 05 §9.7/§10 Roteiro
 * E/§13, doc 07 §2.17. `login()`/`gotoAdmin()` duplicados de
 * `admin.spec.ts` pelo mesmo motivo documentado lá (o cenário só é lido do
 * `localStorage` quando setado via interação real da UI; `page.goto` fixa
 * o cenário só para aquele carregamento).
 */
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
  await page.getByLabel("Senha").fill("senha-de-teste");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/today$/);
}

async function gotoAdmin(page: Page, path: string) {
  const separator = path.includes("?") ? "&" : "?";
  await page.goto(`${path}${separator}scenario=usuario-gestor`);
}

test.describe("Fase 12 — Administração parte 2 (IA)", () => {
  test("IA → Visão geral: custo por agente e projeção de fatura batem com o orçamento real", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/ai");
    await expect(page.locator("h1")).toHaveText("Inteligência Artificial · Visão geral");
    await expect(page.getByText("Agentes ativos")).toBeVisible();
    await expect(page.getByText("Gasto até agora (18 de 31 dias)")).toBeVisible();
    await expect(page.getByText("R$ 412,00").first()).toBeVisible();
    await expect(page.getByText("≈ R$ 710,00")).toBeVisible();
    await expect(page.getByText(/Franquia do plano Enterprise:\s*R\$\s*1\.000,00\/mês/)).toBeVisible();
    await expect(page.getByRole("cell", { name: "Comunicação" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "R$ 198,00" })).toBeVisible();
  });

  test("Agentes: os 7 agentes reais cobrem os 3 estados de agente do doc 05 §13", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/ai/agents");
    await expect(page.locator("h1")).toHaveText("Agentes de IA");
    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(7);
    await expect(page.getByText("Publicado")).toHaveCount(5);
    await expect(page.getByText("Rascunho")).toHaveCount(1);
    await expect(page.getByText("Teste")).toHaveCount(1);
  });

  test('estado "limite" (doc 05 §13): mecanismo local mostra o aviso de franquia esgotada', async ({ page }) => {
    // O cenário real "orcamento-ia-atingido" não pode ser combinado com
    // `?scenario=usuario-gestor` (cada cenário substitui a sessão inteira, e
    // aquele não concede `canManageTeam`) — por isso o mecanismo local
    // `?aiLimitReached=1`, mesma disciplina de `?integrationError=1`/
    // `?processError=1` (ver comentário de `AdminAIOverviewPage`).
    await login(page);
    await gotoAdmin(page, "/app/admin/ai?aiLimitReached=1");
    await expect(page.getByText("Limite mensal de IA atingido")).toBeVisible();
  });

  test("Roteiro E — administrador de IA abre o agente, altera tool, testa, revisa trace, publica e vê histórico", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/ai/agents");

    // 1. abrir agente
    await page.getByRole("cell", { name: "Comunicação" }).click();
    await expect(page).toHaveURL(/\/app\/admin\/ai\/agents\/communication/);
    await expect(page.locator("h1")).toHaveText("Comunicação · versão em rascunho v8");

    // 2. entender configuração (Identidade, já visível por padrão)
    await expect(page.getByText("Resume, associa e prepara respostas de e-mail e WhatsApp")).toBeVisible();

    // 3. desabilitar tool crítica (alterar tool)
    await page.getByRole("tab", { name: "Ferramentas" }).click();
    const criarRascunhoToggle = page.getByLabel("Habilitar Criar rascunho");
    await expect(criarRascunhoToggle).toBeChecked();
    await criarRascunhoToggle.uncheck();
    await expect(page.getByText('Ferramenta "Criar rascunho" desabilitada.').first()).toBeVisible();

    // alterar autonomia
    await page.getByRole("tab", { name: "Autonomia" }).click();
    await page.getByLabel("Autonomia de Associação inequívoca").click();
    await page.getByRole("option", { name: "Aprovação antes do envio" }).click();
    await expect(page.getByText('Autonomia de "Associação inequívoca" atualizada.').first()).toBeVisible();

    // 4. executar teste (dry-run)
    await page.getByRole("tab", { name: "Teste" }).click();
    await page.getByPlaceholder("Cole uma mensagem de teste").fill("Cliente pediu prazo maior.");
    await page.getByRole("button", { name: "Executar teste" }).click();

    // 5. revisar trace
    await expect(page.getByText("4. Rascunho criado")).toBeVisible({ timeout: 3000 });
    await expect(page.getByText(/2\.140 · R\$\s*0,08/)).toBeVisible();

    // 6. publicar (versão imutável: v8 vira publicada, v7 vira arquivada)
    await page.getByRole("button", { name: "Publicar" }).click();
    await expect(page.locator("h1")).toHaveText("Comunicação · versão publicada v8");
    await expect(page.getByRole("button", { name: "Publicada" })).toBeDisabled();

    // 7. ver histórico / ver versão
    await page.getByRole("tab", { name: "Versões" }).click();
    const v8Row = page.getByRole("row", { name: /^v8/ });
    await expect(v8Row.getByText("Publicada")).toBeVisible();
    const v7Row = page.getByRole("row", { name: /^v7/ });
    await expect(v7Row.getByText("Arquivada")).toBeVisible();
    await v7Row.click();
    await expect(page.getByRole("heading", { name: "Comunicação v7" })).toBeVisible();
    await expect(page.getByLabel("Comunicação v7").getByText("Fernanda Rocha")).toBeVisible();
  });

  test("sem estouro horizontal em 1366px e 390px", async ({ page }) => {
    await login(page);
    const paths = ["/app/admin/ai", "/app/admin/ai/agents", "/app/admin/ai/agents/communication"];
    const widths = [1366, 390];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of paths) {
        await test.step(`${width}px — ${path}`, async () => {
          await gotoAdmin(page, path);
          await expect(page.locator("h1")).toBeVisible();
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow).toBeLessThanOrEqual(1);
        });
      }
    }
  });
});
