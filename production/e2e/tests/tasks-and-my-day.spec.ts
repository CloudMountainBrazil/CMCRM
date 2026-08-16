import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 4 (doc 10 §3): critério de validação real de ponta a ponta — "completar uma tarefa
 * real reflete em Meu Dia sem recarregar a página" (SSE ou polling real, doc 06 §3.2).
 * Reaproveita o padrão de bootstrap+login real das Fases 1-3 (`page.request` direto no
 * endpoint de bootstrap, login via UI). A tarefa é concluída via `page.request` (simulando
 * "concluída em outro dispositivo/aba", não pelo próprio botão da tela já aberta) enquanto a
 * página `/app/today` permanece aberta e SEM navegação/reload — só o polling real (`GET
 * /tasks/me/day` a cada 15s, `useMyDayTasks`) pode fazer o painel atualizar.
 */
const stamp = Date.now();
const adminEmail = `admin@fase4-e2e-${stamp}.test`;
const adminName = "Admin Fase4 E2E";
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase4 E2E ${stamp}`;
const companyName = `Nimbus Data E2E ${stamp}`;
const taskTitle = `Ligar para decisor E2E ${stamp}`;

function todayDateInputValue(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

async function loginAsAdmin(page: import("@playwright/test").Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);
}

test("tarefa real: criar vinculada a empresa, aparecer em Meu Dia e refletir conclusão via polling sem reload", async ({ page }) => {
  test.setTimeout(90_000);
  // 0. Tenant real via bootstrap (mesmo endpoint das Fases 1-3).
  const bootstrapResponse = await page.request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: adminName, email: adminEmail, senha: adminPassword },
      organization: { nomeExibicao: orgDisplayName, razaoSocial: `${orgDisplayName} Ltda`, cnpj: "44.555.666/0001-77", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe E2E Fase4" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await loginAsAdmin(page);

  // 1. Empresa real (vínculo que a tarefa vai usar) — mesmo fluxo já provado na Fase 2.
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);

  // 2. Registrar uma atividade real na aba "Atividades" da Empresa 360 (módulo `activities`
  // desta fase) — valida o log manual e a validação de posse via `CompaniesService`.
  await page.getByRole("tab", { name: "Atividades" }).click();
  await page.getByLabel("Assunto da atividade").fill("Primeira ligação de descoberta");
  await page.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByText("Primeira ligação de descoberta")).toBeVisible();

  // 3. Tarefa real vinculada à empresa, com prazo hoje e responsável = o próprio admin —
  // "+ Tarefa" não existia no protótipo (só tabela), aqui é criação real via `POST /tasks`.
  await page.goto("/app/tasks");
  await expect(page.getByText("Nenhuma tarefa cadastrada ainda")).toBeVisible();
  await page.getByRole("button", { name: "+ Tarefa" }).click();
  await page.locator("#task-title").fill(taskTitle);
  await page.locator("#task-assignee").click();
  await page.getByRole("option", { name: adminName }).click();
  await page.locator("#task-due").fill(todayDateInputValue());
  await page.locator("#task-company").click();
  await page.getByRole("option", { name: companyName }).click();
  await page.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(page.getByText(taskTitle)).toBeVisible();
  await expect(page.getByText(companyName)).toBeVisible();

  // 4. Aparece real em Meu Dia (painel "Tarefas", `GET /tasks/me/day`) — prazo hoje, mesmo
  // responsável do login.
  await page.goto("/app/today");
  await expect(page.getByText(taskTitle)).toBeVisible();

  // 5. Conclusão "em outro lugar" — via `page.request` direto no endpoint real
  // (`PATCH /tasks/:id/complete`), SEM navegar/recarregar a página `/app/today` que já está
  // aberta. O token vem do mesmo mecanismo já usado nos e2e de permissão das Fases 1-2.
  const accessToken = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(accessToken).toBeTruthy();

  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const listResponse = await page.request.get(`${apiBase}/tasks`, { headers: { Authorization: `Bearer ${accessToken}` } });
  expect(listResponse.ok()).toBeTruthy();
  const allTasks = (await listResponse.json()) as Array<{ id: string; title: string }>;
  const created = allTasks.find((task) => task.title === taskTitle);
  expect(created).toBeTruthy();

  const completeResponse = await page.request.patch(`${apiBase}/tasks/${created!.id}/complete`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(completeResponse.ok()).toBeTruthy();

  // 6. Critério de validação da fase: SEM `page.reload()`/navegação, o painel some a tarefa
  // concluída — só o polling real (`useMyDayTasks`, a cada 15s) pode fazer isso acontecer.
  await expect(page.getByText(taskTitle)).not.toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Nenhuma tarefa em aberto para hoje.")).toBeVisible();

  // 7. Botão "Concluir" real pelo NAVEGADOR (não `page.request`) — exercita o fetch PATCH
  // real do frontend (`apiPatch`, sujeito a CORS de verdade), diferente do passo 5 acima.
  const secondTaskTitle = `Enviar proposta E2E ${stamp}`;
  await page.goto("/app/tasks");
  await page.getByRole("button", { name: "+ Tarefa" }).click();
  await page.locator("#task-title").fill(secondTaskTitle);
  await page.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(page.getByText(secondTaskTitle)).toBeVisible();
  const secondTaskRow = page.locator("tr", { has: page.getByText(secondTaskTitle) });
  await secondTaskRow.getByRole("button", { name: "Concluir" }).click();
  await expect(secondTaskRow.getByText("Concluída")).toBeVisible();
});
