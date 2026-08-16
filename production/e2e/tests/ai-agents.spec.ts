import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 10 (doc 10 §3), critério de validação central: "um agente real sugere uma ação sobre
 * um lead real, com evidência/confiança/ação/resultado registrados (doc 00 §5 regra 8); a
 * sugestão passa pela fila de aprovação (categoria 'ia'), um usuário decide, e a decisão tem
 * efeito real". Chamada de IA REAL (OpenAI, `gpt-4o-mini`, mesma credencial `OPENAI_API_KEY`
 * do host) — nenhum mock de LLM em lugar nenhum deste teste.
 *
 * Cenário: lead real criado SEM nome de contato e SEM mensagem (dado incompleto real,
 * exatamente a condição que o system prompt do agente "Qualidade do CRM" instrui verificar)
 * — o agente real deve propor `create_task`, a sugestão vai para `/app/approvals` (categoria
 * "IA"), o Administrador decide "Aprovar", e uma tarefa real é criada (`origin:'ia'`),
 * visível na trilha de auditoria real (`/app/admin/audit`).
 */
test("agente real (Qualidade do CRM) sugere ação sobre lead real, aprovação real decide, efeito real (tarefa criada)", async ({ page, request }) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  const adminEmail = `admin@fase10-ai-agents-e2e-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const orgDisplayName = `Fase10 AiAgents E2E ${stamp}`;
  const channelHandle = `+55 11 9${String(stamp).slice(-8)}`;

  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase10 AiAgents E2E", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "88.999.000/0001-11",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe AiAgents E2E" }],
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

  // --- lead real com dado incompleto (sem contactName, sem message) ---------------------
  await page.goto("/app/leads");
  await page.getByRole("button", { name: "+ Lead" }).click();
  await page.locator("#lead-channel").fill(channelHandle);
  await page.getByRole("button", { name: "Criar lead" }).click();
  await expect(page.getByText(channelHandle)).toBeVisible();
  await page.getByText(channelHandle).click();
  await page.waitForURL(/\/app\/leads\/[0-9a-f-]+$/);

  // --- dispara o agente real (chamada de IA real, mode='real') --------------------------
  await page.getByRole("button", { name: "Analisar com IA" }).click();
  // Chamada real à OpenAI + persistência real — folga generosa para latência real de rede/modelo.
  await expect(page.locator("#ai-analysis-result")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Sugestão enviada para a fila real de Aprovações")).toBeVisible();
  await expect(page.getByText("Sugestão de IA pendente")).toBeVisible();

  // --- decide na fila real de Aprovações (categoria "IA", reaproveitada — doc 10 prompt) ---
  await page.goto("/app/approvals");
  await page.getByRole("tab", { name: "IA", exact: true }).click();
  // Evidência real (doc 00 §5 regra 8: "evidência antes de afirmação") — parágrafo itálico real, não fabricado no teste.
  await expect(page.locator("p.italic").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Aprovar" })).toBeVisible();
  await page.getByRole("button", { name: "Aprovar" }).click();
  await expect(page.getByText("Aprovado")).toBeVisible({ timeout: 15_000 });

  // --- efeito real: trilha de auditoria mostra a execução com evidência/confiança/resultado reais ---
  await page.goto("/app/admin/audit");
  const auditRow = page.locator("tbody tr").filter({ hasText: "qualidade-crm" }).first();
  await expect(auditRow).toBeVisible();
  await expect(auditRow.getByText("Executado")).toBeVisible({ timeout: 15_000 });
  await expect(auditRow.locator("td").nth(3)).not.toHaveText("—"); // evidência
  await expect(auditRow.locator("td").nth(4)).not.toHaveText("—"); // confiança

  // --- badge de sugestão pendente é limpo depois da decisão (flag neutra real, doc 10 prompt) ---
  await page.goto("/app/leads");
  await page.getByText(channelHandle).click();
  await page.waitForURL(/\/app\/leads\/[0-9a-f-]+$/);
  await expect(page.getByText("Sugestão de IA pendente")).not.toBeVisible();
});

/**
 * doc 00 §5 regra 9 (já provada estruturalmente no Spike 5, reprovada aqui com dado real de
 * produção): o produto continua funcional sem NENHUM provedor de IA configurado — desativado
 * via configuração real de organização (`organizations.ai_enabled=false`, tela `/app/admin/
 * ai/autonomy`), nunca removendo `OPENAI_API_KEY` do `.env` real do host.
 */
test("produto continua funcional com IA desativada pela organização (sem quebrar .env real)", async ({ page, request }) => {
  test.setTimeout(60_000);
  const stamp = Date.now();
  const adminEmail = `admin@fase10-ai-off-e2e-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const orgDisplayName = `Fase10 AiOff E2E ${stamp}`;
  const channelHandle = `+55 11 8${String(stamp).slice(-8)}`;

  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase10 AiOff E2E", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "77.666.555/0001-22",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe AiOff E2E" }],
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

  // --- desativa IA para a organização (N0, doc 01 §11.1) — não mexe no .env real ---------
  await page.goto("/app/admin/ai/autonomy");
  await expect(page.locator("#ai-enabled-toggle")).toHaveText("Habilitada");
  await page.locator("#ai-enabled-toggle").click();
  await expect(page.locator("#ai-enabled-toggle")).toHaveText("Desabilitada");

  // --- resto do produto continua funcional normalmente ------------------------------------
  await page.goto("/app/leads");
  await page.getByRole("button", { name: "+ Lead" }).click();
  await page.locator("#lead-channel").fill(channelHandle);
  await page.getByRole("button", { name: "Criar lead" }).click();
  await expect(page.getByText(channelHandle)).toBeVisible();
  await page.getByText(channelHandle).click();
  await page.waitForURL(/\/app\/leads\/[0-9a-f-]+$/);

  // --- disparar o agente real não quebra nada — resposta real e graciosa, sem provedor ---
  await page.getByRole("button", { name: "Analisar com IA" }).click();
  await expect(page.locator("#ai-analysis-result")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Nenhum provedor de IA configurado para esta organização.")).toBeVisible();
  await expect(page.getByText("Sugestão de IA pendente")).not.toBeVisible();

  // --- navegação normal do produto segue 100% funcional -----------------------------------
  await page.goto("/app/tasks");
  await expect(page.getByRole("heading", { name: "Tarefas" })).toBeVisible();
  await page.goto("/app/opportunities");
  await expect(page.getByRole("heading", { name: "Oportunidades" })).toBeVisible();
});
