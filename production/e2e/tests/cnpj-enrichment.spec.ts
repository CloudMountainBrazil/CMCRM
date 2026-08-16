import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * doc 12 Fase 15: critério de validação real — "cadastro real de organização com CNPJ real
 * (empresa real conhecida) preenchendo CNAE/razão social/endereço automaticamente —
 * organização E Empresa do CRM". Usa 2 CNPJs reais e distintos (Magazine Luiza para a
 * organização, Petrobras para a Empresa do CRM) contra a fonte real (BrasilAPI) — nada
 * mockado, mesma disciplina anti-mock do resto da suíte. O wizard de Setup roda 100% via UI
 * real (não via `page.request`, ao contrário de `companies-people.spec.ts`) porque é
 * exatamente o campo novo desta fase que precisa ser exercitado.
 */
const stamp = Date.now();
const adminEmail = `admin@fase15-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase15 E2E ${stamp}`;

test("enriquecimento real por CNPJ: organização (Setup) e Empresa do CRM preenchem CNAE/razão social/endereço automaticamente", async ({ page }) => {
  // 1. Wizard de Setup real — Boas-vindas/Sistema/Admin.
  await page.goto("/setup/welcome");
  await page.getByRole("button", { name: "Começar" }).click();
  await page.getByRole("button", { name: "Continuar" }).click();

  await page.locator("#admin-nome").fill("Admin Fase15 E2E");
  await page.locator("#admin-email").fill(adminEmail);
  await page.locator("#admin-senha").fill(adminPassword);
  await page.locator("#admin-confirmar").fill(adminPassword);
  await page.getByRole("button", { name: "Continuar" }).click();

  // 2. Organização — CNPJ real digitado (Magazine Luiza), consulta real ao sair do campo.
  await page.locator("#org-nome").fill(orgDisplayName);
  await page.locator("#org-cnpj").fill("47.960.950/0001-21");
  await page.locator("#org-cnpj").blur();
  await expect(page.getByText("Lojas de departamentos ou magazines", { exact: false })).toBeVisible({ timeout: 15_000 });
  // Razão social real autopreenchida a partir do enriquecimento (campo continua editável).
  await expect(page.locator("#org-razao")).toHaveValue("MAGAZINE LUIZA S/A");
  await page.getByRole("button", { name: "Continuar" }).click();

  // 3. Equipes — conclui a instalação real.
  await page.locator('input[placeholder="Nome da equipe"]').fill("Equipe E2E Fase15");
  await page.getByRole("button", { name: "Concluir instalação" }).click();
  await page.waitForURL(/\/login$/);

  // 4. Login real.
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

  // 5. Empresa do CRM — CNPJ real digitado (Petrobras, distinto do da organização), mesma prova.
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(`Petrobras E2E ${stamp}`);
  await page.locator("#company-taxid").fill("33.000.167/0001-01");
  await page.locator("#company-taxid").blur();
  await expect(page.getByText("Extração de petróleo e gás natural", { exact: false })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#company-legalname")).toHaveValue("PETROLEO BRASILEIRO S A PETROBRAS");
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);
  const companyId = page.url().split("/companies/")[1]!;

  // 6. Agente de IA real ("Comunicação") usando o dado de CNAE no contexto (doc 12 Fase 15,
  // critério "teste real de um agente de IA usando o dado de CNAE no contexto") — token real
  // extraído da sessão do browser (oidc-client-ts guarda em sessionStorage), chamada direta
  // ao backend real (mesmo endpoint que a UI de administração de IA usaria).
  const accessToken = await page.evaluate(() => {
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key?.startsWith("oidc.user:")) {
        const raw = sessionStorage.getItem(key);
        if (raw) return (JSON.parse(raw) as { access_token: string }).access_token;
      }
    }
    return null;
  });
  expect(accessToken).toBeTruthy();

  const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
  const runResponse = await page.request.post(`${apiBase}/ai/agents/comunicacao/run`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    data: { targetType: "company", targetId: companyId, mode: "real" },
  });
  expect(runResponse.ok()).toBeTruthy();
  const { runId } = (await runResponse.json()) as { runId: string };

  let finalStatus: string | null = null;
  let summary = "";
  for (let attempt = 0; attempt < 20; attempt++) {
    const runStatusResponse = await page.request.get(`${apiBase}/ai-runs/${runId}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    const run = (await runStatusResponse.json()) as { status: string; output: { summary?: string } | null };
    if (run.status !== "em_execucao" && run.status !== "pendente") {
      finalStatus = run.status;
      summary = run.output?.summary ?? "";
      break;
    }
    // Mantido deliberadamente (doc 18 item 8): não é espera cega de UI — é o intervalo
    // de polling de um loop que já checa uma condição real a cada volta (`run.status`
    // via API), com teto de 20 tentativas. Sem sinal melhor: o AI run é assíncrono no
    // backend, não existe evento de UI para esperar entre uma tentativa e a próxima.
    await page.waitForTimeout(1_000);
  }

  expect(finalStatus).toBe("concluido");
  // Evidência real: o agente leu `get_company` (enriquecimento por CNPJ, Fase 15) e citou o
  // ramo de atuação real da empresa (petróleo/extração) no resumo — nunca dado inventado.
  expect(summary.toLowerCase()).toMatch(/petr[óo]leo|extra[çc][ãa]o|g[áa]s/);
});
