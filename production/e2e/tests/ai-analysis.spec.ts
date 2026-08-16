import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * doc 12 Fase 19, Parte B — critério de validação real: "pedido real em linguagem natural
 * gera resposta rica real (gráfico + tabela), salva e reabre". Chamada de IA REAL (mesma
 * credencial `OPENAI_API_KEY` do host, mesmo pipeline/orçamento já real dos outros 8
 * agentes) — o agente `analise-ia` roda de ponta a ponta de verdade contra dado real da
 * organização (1 oportunidade real criada nesta mesma sessão).
 */
const stamp = Date.now();
const adminEmail = `admin@fase19b-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase19B E2E ${stamp}`;
const companyName = `Empresa Fase19B E2E ${stamp}`;
const opportunityName = `Oportunidade Fase19B E2E ${stamp}`;
const analysisName = `Pipeline aberto E2E ${stamp}`;

test("Análise de IA real: prompt em linguagem natural gera resposta rica real, salva e reabre", async ({ page, request }) => {
  test.setTimeout(120_000);

  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase19B E2E", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "98.765.432/0001-10",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Fase19B E2E" }],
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

  // Dado real mínimo para a IA ter algo para analisar.
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);

  await page.goto("/app/opportunities");
  await page.getByRole("button", { name: "+ Oportunidade" }).click();
  await page.locator("#opportunity-name").fill(opportunityName);
  await page.locator("#opportunity-value").fill("400000");
  await page.locator("#opportunity-company").fill(companyName);
  await page.getByRole("button", { name: new RegExp(companyName) }).click();
  await page.getByRole("button", { name: "Criar oportunidade" }).click();
  await expect(page.getByText(opportunityName)).toBeVisible();

  // Item de nav "Inteligência - Análise de IA" (doc 12 §3 Fase 19, Parte B).
  await page.goto("/app/intelligence/ai-analysis");
  // Fase 6 do doc 14: a tela foi redesenhada (resultado protagonista + galeria/sugestões na
  // lateral + campo ancorado). O título passou a ser "Análise de IA".
  await expect(page.getByRole("heading", { name: "Análise de IA", level: 1 })).toBeVisible();

  await page.locator("#analysis-prompt").fill("qual o valor total do meu pipeline aberto agora, por estágio?");
  await page.getByRole("button", { name: "Analisar" }).click();

  // Chamada real ao modelo + tool-calling real (query_pipeline_snapshot) — pode levar
  // dezenas de segundos, mesmo orçamento de tempo já usado pelos specs de IA existentes
  // (`account-intelligence.spec.ts`, até 45s de espera pela conclusão real).
  await expect(page.getByRole("button", { name: "Salvar", exact: true })).toBeVisible({
    timeout: 240_000,
  });
  // Resposta rica real: resumo em texto (`summary`, sempre presente) + ao menos 1 bloco real
  // (gráfico ou tabela, `title` sempre presente no schema de `submit_ai_report` — `table` é
  // opcional exceto quando `type==='tabela'`, por isso a prova aqui é o título do bloco, não
  // a tabela especificamente).
  await expect(page.locator("h4").first()).toBeVisible();

  await page.locator("#save-name").fill(analysisName);
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(page.getByText(analysisName)).toBeVisible();

  // Reabertura real: recarrega a página, perde todo estado em memória, reabre pelo backend.
  await page.reload();
  await expect(page.getByText(analysisName)).toBeVisible();
  // A lista lateral abre a análise salva pelo próprio nome (não há mais botão "Abrir").
  await page.getByRole("button", { name: analysisName }).click();
  // A análise salva reabre no PAINEL PRINCIPAL (não mais dentro do item da lista), com o
  // título e os blocos reais — é o redesenho da Fase 6.
  await expect(page.getByRole("heading", { name: analysisName })).toBeVisible();
  await expect(page.getByRole("button", { name: "Rodar de novo" })).toBeVisible();
});
