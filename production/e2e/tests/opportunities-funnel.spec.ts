import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 3 (doc 10 §3), critério de validação central: "criar uma oportunidade real, movê-la
 * pelo funil, fechá-la — tudo persistido". Movimentação real pelo Kanban via TECLADO (setas
 * com o cartão focado) — mesma alternativa de acessibilidade ao drag-and-drop por ponteiro
 * (`@dnd-kit/core`) já exigida pelo doc 05 §12 e implementada em `design-system/Kanban.tsx`
 * (`onKeyDown`/`ArrowRight`/`ArrowLeft` chamam o MESMO `onCardMove` que o drag real chama —
 * não é um atalho de teste, é um caminho de interação real do produto), evitando a
 * fragilidade de simular gestos de ponteiro de drag-and-drop no Playwright.
 */
const stamp = Date.now();
const adminEmail = `admin@fase3-funil-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase3 Funil E2E ${stamp}`;
const companyName = `Empresa Funil E2E ${stamp}`;
const opportunityName = `Oportunidade Funil E2E ${stamp}`;

test("oportunidade real: criar, mover pelo funil completo e fechar como Ganha — tudo persistido", async ({ page, request }) => {
  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase3 Funil E2E", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "55.666.777/0001-88",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Funil E2E" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

  // Empresa real (pré-requisito de negócio para a oportunidade).
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);

  // Oportunidade real, criada pela UI ("+ Oportunidade" era um toast fora de escopo no
  // protótipo — nesta fase é real) — nasce na primeira etapa do pipeline default.
  await page.goto("/app/opportunities");
  await expect(page.getByText("Nenhuma oportunidade cadastrada ainda")).toBeVisible();
  await page.getByRole("button", { name: "+ Oportunidade" }).click();
  await page.locator("#opportunity-name").fill(opportunityName);
  await page.locator("#opportunity-company").fill(companyName);
  await page.getByRole("button", { name: new RegExp(companyName) }).click();
  await page.getByRole("button", { name: "Criar oportunidade" }).click();

  const card = () => page.getByRole("group", { name: new RegExp(opportunityName) });
  await expect(card()).toBeVisible();

  // Novo Lead -> Qualificação -> Diagnóstico -> Proposta Enviada: 3 movimentos sem exigência.
  for (let i = 0; i < 3; i += 1) {
    await card().focus();
    // Sinal real do PATCH assíncrono de mudança de etapa terminar (achado real: um
    // `waitForTimeout(300)` fixo aqui arriscava disparar o próximo ArrowRight antes do
    // PATCH anterior persistir, corrompendo a ordem das transições).
    await Promise.all([
      page.waitForResponse((response) => response.url().includes("/stage") && response.request().method() === "PATCH"),
      page.keyboard.press("ArrowRight"),
    ]);
  }

  // Proposta Enviada -> Negociação exige nextAction + expectedCloseDate reais (item 43 do
  // doc08, agora contra regra real de backend) — o Kanban inteiro vira o formulário de
  // validação até os campos serem preenchidos.
  await card().focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText(/não pode avançar para Negociação/)).toBeVisible();
  await page.getByPlaceholder("Descreva a próxima ação").fill("Ligar para negociar valores finais");
  await page.locator('input[type="date"]').fill("2026-09-01");
  await page.getByRole("button", { name: "Salvar e avançar" }).click();
  await expect(card()).toBeVisible();

  // Negociação -> Ganha: fecha a oportunidade de verdade (persistido no Postgres via
  // PATCH /opportunities/:id/stage real, grava opportunity_stage_history).
  await card().focus();
  await Promise.all([
    page.waitForResponse((response) => response.url().includes("/stage") && response.request().method() === "PATCH"),
    page.keyboard.press("ArrowRight"),
  ]);

  // Critério "tudo persistido": recarrega a página (estado local do React é descartado) e
  // confirma que o fechamento sobreviveu, lendo de volta via GET /opportunities real.
  await page.reload();
  await expect(card()).toBeVisible();
  await card().click();
  await page.getByRole("button", { name: "Abrir 360" }).click();
  await page.waitForURL(/\/app\/opportunities\/[0-9a-f-]+$/);
  await expect(page.getByText(/Oportunidade fechada como Ganha/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Avançar" })).toHaveCount(0);
});
