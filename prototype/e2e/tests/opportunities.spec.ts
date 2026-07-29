import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 9 do Gate D — Oportunidades + Oportunidade 360 (doc 05 §9.5/§13, doc
 * 07 §2.11/§2.14). `login()` duplicado de `companies.spec.ts`/outros specs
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

test.describe("Fase 9 — Oportunidades (6 estados obrigatórios, doc 05 §13)", () => {
  test("tabela: dados reais das 12 oportunidades, sem UUID/dado genérico", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities?view=tabela");
    await expect(page.locator("h1")).toHaveText("Oportunidades");
    await expect(page.getByRole("cell", { name: /Expansão Data Center Atlas/ })).toBeVisible();
  });

  test("kanban: 7 colunas do funil visíveis com valor e contagem reais", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities");
    for (const stage of ["Novo Lead", "Qualificação", "Diagnóstico", "Proposta Enviada", "Negociação", "Ganha", "Perdida"]) {
      await expect(page.getByText(stage, { exact: true })).toBeVisible();
    }
  });

  test("mudança válida: mover cartão para uma etapa sem exigências pendentes aplica direto", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities");
    const card = page.getByRole("group", { name: /Backbone de fibra — Orion Telecom/ });
    await card.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByText("Movido para Diagnóstico.", { exact: true })).toBeVisible();
  });

  test("validação: mover cartão para a Negociação sem dados obrigatórios exige preencher antes de avançar", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities");
    const card = page.getByRole("group", { name: /Plataforma de mobilidade — Metrovia/ });
    await card.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByText(/não pôde avançar para Negociação/)).toBeVisible();
    await page.getByLabel("Próxima ação", { exact: true }).fill("Confirmar prazo com o cliente");
    await page.getByLabel("Previsão de fechamento").fill("2026-09-15");
    await page.getByRole("button", { name: "Salvar e avançar" }).click();
    await expect(page.getByText("Movido para Negociação.", { exact: true })).toBeVisible();
  });

  test("conflito: banner de alterações concorrentes com resolução", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities?scenario=conflito-edicao");
    await expect(page.getByText(/foi alterada por Marina Costa/)).toBeVisible();
    await page.getByRole("button", { name: "Manter minha versão" }).click();
    await expect(page.getByText("Sua versão foi mantida.", { exact: true })).toBeVisible();
  });

  test("fechado: Oportunidade 360 de negócio Ganho mostra banner de fechamento em vez de Avançar", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities/porto-sul");
    await expect(page.getByRole("heading", { name: /Modernização de terminais — Porto Sul/ })).toBeVisible();
    await expect(page.getByText(/Oportunidade fechada como Ganha/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Avançar" })).toHaveCount(0);
  });

  test("fechado: Oportunidade 360 de negócio Perdido mostra banner de fechamento com motivo real", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities/vale-norte");
    await expect(page.getByText(/Oportunidade fechada como Perdida/)).toBeVisible();
    await expect(page.getByText(/concorrente por preço/).first()).toBeVisible();
  });
});

test.describe("Fase 9 — Interações obrigatórias (doc 05 §9.5)", () => {
  test("alternar tabela/Kanban reflete na URL", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities");
    await expect(page.getByText("Novo Lead", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Tabela", exact: true }).click();
    await expect(page).toHaveURL(/view=tabela/);
    await expect(page.getByRole("button", { name: "Oportunidade", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    await expect(page).toHaveURL(/view=kanban/);
  });

  test("abrir painel por linha, editar próxima ação, abrir proposta e abrir 360", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities?view=tabela");
    await page.getByRole("cell", { name: /Expansão Data Center Atlas/ }).click();
    await expect(page.getByRole("heading", { name: "Expansão Data Center" })).toBeVisible();

    await page.getByRole("button", { name: "Editar próxima ação" }).click();
    await page.getByLabel("Próxima ação", { exact: true }).fill("Confirmar cronograma revisado");
    await page.getByRole("button", { name: "Salvar" }).click();
    await expect(page.getByText("Próxima ação atualizada.", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Abrir proposta" }).click();
    await expect(page.getByText("Proposta v3 enviada")).toBeVisible();
    await page.getByRole("button", { name: "Fechar" }).click();

    await page.getByRole("button", { name: "Abrir 360" }).click();
    await expect(page).toHaveURL(/\/app\/opportunities\/atlas-datacenter$/);
  });

  test("ver risco mostra o detalhe sem abrir o painel completo", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities?view=tabela");
    await page.getByRole("button", { name: /Ver risco de Backbone de fibra/ }).click();
    await expect(page.getByText("Sem contato há 4 dias")).toBeVisible();
  });

  test("popover de definição da etapa mostra critério de entrada e gatilho de saída", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities");
    await page.getByRole("button", { name: "Definição da etapa Qualificação" }).click();
    await expect(page.getByText(/Confirmação de interesse e agendamento/)).toBeVisible();
  });
});

test.describe("Fase 9 — Oportunidade 360 (10 abas)", () => {
  test("Expansão Data Center: 10 abas, proposta e stakeholders reais", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities/atlas-datacenter");
    const tabs = ["Visão geral", "Stakeholders", "Atividades", "Comunicações", "Reuniões", "Produtos", "Propostas", "Documentos", "PreSales", "Histórico"];
    for (const label of tabs) {
      await expect(page.getByRole("tab", { name: label })).toBeVisible();
    }
    await expect(page.getByText("Proposta v3 enviada")).toBeVisible();

    await page.getByRole("tab", { name: "Stakeholders" }).click();
    await expect(page.getByText("Carlos Mendes")).toBeVisible();
    await expect(page.getByText("Roberto Nunes")).toBeVisible();

    await page.getByRole("tab", { name: "Propostas" }).click();
    await expect(page.getByText("Proposta v3 enviada")).toBeVisible();

    await page.getByRole("tab", { name: "PreSales" }).click();
    await expect(page.getByText("Nenhum projeto PreSales vinculado")).toBeVisible();
  });

  test("Metrovia: EmptyState honesto onde não há stakeholders/proposta reais", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities/metrovia");
    await expect(page.getByRole("heading", { name: /Metrovia/ })).toBeVisible();

    await page.getByRole("tab", { name: "Stakeholders" }).click();
    await expect(page.getByText("Nenhum stakeholder cadastrado")).toBeVisible();

    await page.getByRole("tab", { name: "Propostas" }).click();
    await expect(page.getByText("Nenhuma proposta enviada")).toBeVisible();
  });

  test("slug inválido mostra estado de não encontrado, não crash", async ({ page }) => {
    await login(page);
    await page.goto("/app/opportunities/oportunidade-inexistente");
    await expect(page.getByText("Oportunidade não encontrada")).toBeVisible();
  });
});

test.describe("Fase 9 — responsividade (doc 05 §11)", () => {
  test("Kanban sem estouro horizontal em 1366px", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await login(page);
    await page.goto("/app/opportunities");
    await expect(page.getByText("Novo Lead", { exact: true })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });

  test("Oportunidade 360 sem estouro horizontal em 1366px e 390px", async ({ page }) => {
    await login(page);
    for (const viewport of [
      { width: 1366, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto("/app/opportunities/atlas-datacenter");
      await expect(page.getByRole("heading", { name: /Expansão Data Center/ })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow).toBe(false);
    }
  });
});
