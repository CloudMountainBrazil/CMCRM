import "dotenv/config";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin, trocarSenhaObrigatoria, primeiroAcesso } from "./helpers/login.js";
import { obterAccessToken } from "./helpers/sessao.js";

/**
 * Fase 20 (doc 12 §3) — copiloto flutuante: os 4 critérios reais de validação da fase, num
 * único fluxo ponta a ponta, sem mock/stub de resposta de IA (mesma disciplina de
 * `sla-reassignment.spec.ts`/`setup-and-permissions.spec.ts`).
 *
 * "Vendedor comum" é modelado como perfil `executivo-comercial` — mesma convenção já usada
 * por `sla-reassignment.spec.ts` ("Dono Parado E2E") para o vendedor dono de conta; é o
 * único perfil de negócio, junto com `gestor-comercial`, com permissões "Valores e margens:
 * somente as próprias" (doc 01 §13.3). Confirmado nos dados reais (migration
 * `packages/db/migrations/0003_*.ts`) que os únicos 4 slugs existentes são
 * `executivo-comercial`/`gestor-comercial`/`pre-vendas`/`visualizador` — não existe um slug
 * "vendedor-comum" à parte.
 *
 * Achado real (documentado aqui, não corrigido nesta validação — decisão de produto fora de
 * escopo): `copilotSellerPerformance` (`infra/temporal/src/ai/copilot-scoped-tools.ts`) mede
 * "performance" por CONTAGEM de atividade (reuniões criadas + tarefas concluídas +
 * comunicações) no período corrente, não por valor de oportunidade ganha/perdida. Este teste
 * semeia tarefas concluídas com contagem real e claramente distinta entre vendedores (o sinal
 * que a ferramenta de fato usa) para produzir um "pior desempenho" mensurável de verdade.
 */
const stamp = Date.now();
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

const adminEmail = `admin@fase20-copilot-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase20 Copilot E2E ${stamp}`;

const AI_RESPONSE_TIMEOUT_MS = 100_000; // loop real de tools + chamada real de IA — doc 12 §3 Fase 20, pode levar até ~60-90s

async function loginRealUser(page: Page, email: string, password: string) {
  await primeiroAcesso(page, email, password);
}

/** Mesmo caminho de `setup-and-permissions.spec.ts`: resolve a troca de senha temporária que o produto exige no 1º acesso do convidado. */
async function loginWithForcedPasswordChange(page: Page, email: string, temporaryPassword: string, newPassword: string) {
  await irParaLogin(page);
  await entrarComCredencial(page, email, temporaryPassword);
  /**
   * F6 do doc 17 — a troca obrigatória é do PRODUTO agora, na rota `/senha`, e ela pede a senha
   * ATUAL além da nova: são TRÊS campos de senha, não dois. O `input[type="password"]` por
   * índice servia à tela do Keycloak e aqui preencheria "senha atual" com a senha NOVA. O
   * `if (!page.url().endsWith("/app"))` também saiu: o convidado sempre chega com
   * `must_change_password`, então a tela de troca não é um talvez — é o caminho.
   */
  await trocarSenhaObrigatoria(page, temporaryPassword, newPassword);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
}

async function extractAccessToken(page: Page): Promise<string> {
  const token = await obterAccessToken(page);
  expect(token, "access_token real da sessão do produto não encontrado em sessionStorage").toBeTruthy();
  return token as string;
}

async function openCopilot(page: Page) {
  const trigger = page.locator('button[aria-label^="Abrir copiloto"]');
  await trigger.click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

async function closeCopilot(page: Page) {
  await page.getByRole("button", { name: "Fechar painel" }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
}

async function sendCopilotMessage(page: Page, text: string) {
  const textarea = page.getByPlaceholder("Escreva uma mensagem…");
  await textarea.fill(text);
  await page.getByRole("button", { name: "Enviar mensagem" }).click();
}

test.describe("Copiloto flutuante (Fase 20) — validação real de ponta a ponta", () => {
  test("4 critérios reais: prazo de proposta com link, pior performance escopada ao time, dúvida de uso, persistência", async ({ page, request, browser }) => {
    test.setTimeout(10 * 60_000); // 3 chamadas reais de IA nesta suíte + vários logins reais via Keycloak

    // ── 1. Tenant real (mesmo padrão de `sla-reassignment.spec.ts`) ──────────────────────
    const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
      data: {
        admin: { nomeCompleto: "Admin Fase20 Copilot E2E", email: adminEmail, senha: adminPassword },
        organization: {
          nomeExibicao: orgDisplayName,
          razaoSocial: `${orgDisplayName} Ltda`,
          cnpj: "55.666.777/0001-88",
          pais: "Brasil",
          fusoHorario: "America/Sao_Paulo",
          moeda: "BRL",
        },
        teams: [{ nome: "Equipe Base E2E" }],
      },
    });
    expect(bootstrapResponse.ok()).toBeTruthy();

    // ── 2. Login real do admin (Keycloak real) só para extrair um token de seed ──────────
    await loginRealUser(page, adminEmail, adminPassword);
    const adminToken = await extractAccessToken(page);
    const authHeaders = { Authorization: `Bearer ${adminToken}` };

    // ── 3. Time real com gestor + 2 vendedores (performance real diferente), e um 3º
    // vendedor real em outro time, fora da gestão deste gestor, com performance ainda pior
    // (teste de segurança mais importante da fase: NÃO pode vazar para a resposta do gestor).
    const gestorEmail = `gestor+${stamp}@fase20-copilot-e2e.test`;
    const gestorInviteResponse = await request.post(`${apiBase}/users/invite`, {
      headers: authHeaders,
      data: { name: "Gestora Copiloto E2E", email: gestorEmail, permissionProfileSlug: "gestor-comercial" },
    });
    expect(gestorInviteResponse.ok()).toBeTruthy();
    const gestorInvite = await gestorInviteResponse.json();
    const gestorId = gestorInvite.id as string;
    const gestorTemporaryPassword = gestorInvite.temporaryPassword as string;

    const teamResponse = await request.post(`${apiBase}/teams`, {
      headers: authHeaders,
      data: { name: "Equipe Copiloto E2E", managerUserId: gestorId },
    });
    expect(teamResponse.ok()).toBeTruthy();
    const teamId = (await teamResponse.json()).id as string;

    const vendedorEmail = `vendedor+${stamp}@fase20-copilot-e2e.test`;
    const vendedorInviteResponse = await request.post(`${apiBase}/users/invite`, {
      headers: authHeaders,
      data: { name: "Vendedor Bom E2E", email: vendedorEmail, permissionProfileSlug: "executivo-comercial", teamId },
    });
    expect(vendedorInviteResponse.ok()).toBeTruthy();
    const vendedorInvite = await vendedorInviteResponse.json();
    const vendedorId = vendedorInvite.id as string;
    const vendedorTemporaryPassword = vendedorInvite.temporaryPassword as string;

    // o produto só aceita como responsável um usuário ativo: o convidado troca a senha antes
    const entrada = await request.post(`${apiBase}/auth/login`, { data: { email: vendedorEmail, senha: vendedorTemporaryPassword } });
    expect(entrada.ok(), await entrada.text()).toBeTruthy();
    const troca = await request.post(`${apiBase}/auth/change-password`, {
      headers: { Authorization: `Bearer ${(await entrada.json()).accessToken}` },
      data: { senhaAtual: vendedorTemporaryPassword, senhaNova: "NovaSenhaVendedor456!" },
    });
    expect(troca.ok(), await troca.text()).toBeTruthy();
    // é a leitura da sessão que tira o usuário de "convite-pendente"
    const sessao = await request.get(`${apiBase}/session`, { headers: { Authorization: `Bearer ${(await entrada.json()).accessToken}` } });
    expect(sessao.ok(), await sessao.text()).toBeTruthy();

    const vendedorFracoEmail = `fraco+${stamp}@fase20-copilot-e2e.test`;
    const vendedorFracoInviteResponse = await request.post(`${apiBase}/users/invite`, {
      headers: authHeaders,
      data: { name: "Vendedor Fraco E2E", email: vendedorFracoEmail, permissionProfileSlug: "executivo-comercial", teamId },
    });
    expect(vendedorFracoInviteResponse.ok()).toBeTruthy();
    const vendedorFracoId = (await vendedorFracoInviteResponse.json()).id as string;
    const vendedorFracoName = "Vendedor Fraco E2E";

    // time separado, sem gestor (ou seja, fora da gestão de `gestorId` de qualquer forma —
    // `resolveSellerScopeUserIds` escopa por `teams.manager_user_id = viewer.userId`).
    const outroTeamResponse = await request.post(`${apiBase}/teams`, { headers: authHeaders, data: { name: "Equipe Fora E2E" } });
    expect(outroTeamResponse.ok()).toBeTruthy();
    const outroTeamId = (await outroTeamResponse.json()).id as string;

    const vendedorForaEmail = `fora+${stamp}@fase20-copilot-e2e.test`;
    const vendedorForaInviteResponse = await request.post(`${apiBase}/users/invite`, {
      headers: authHeaders,
      data: { name: "Vendedor De Fora E2E", email: vendedorForaEmail, permissionProfileSlug: "executivo-comercial", teamId: outroTeamId },
    });
    expect(vendedorForaInviteResponse.ok()).toBeTruthy();
    const vendedorForaName = "Vendedor De Fora E2E";

    // ── 4. Empresa real + oportunidade real (dono = vendedor bom) + proposta real com
    // `valid_until` real no futuro (critério 1) ──────────────────────────────────────────
    const companyName = `Empresa Proposta Copiloto E2E ${stamp}`;
    const companyResponse = await request.post(`${apiBase}/companies`, { headers: authHeaders, data: { name: companyName } });
    expect(companyResponse.ok()).toBeTruthy();
    const companyId = (await companyResponse.json()).id as string;

    const opportunityResponse = await request.post(`${apiBase}/opportunities`, {
      headers: authHeaders,
      data: { name: `Oportunidade Copiloto E2E ${stamp}`, companyId, ownerUserId: vendedorId },
    });
    expect(opportunityResponse.ok(), await opportunityResponse.text()).toBeTruthy();
    const opportunityId = (await opportunityResponse.json()).id as string;

    const productResponse = await request.post(`${apiBase}/products`, {
      headers: authHeaders,
      data: { code: `PROD-E2E-${stamp}`, name: "Produto Copiloto E2E", referencePrice: 15000 },
    });
    expect(productResponse.ok()).toBeTruthy();
    const productId = (await productResponse.json()).id as string;

    const validUntil = new Date(Date.now() + 21 * 24 * 60 * 60 * 1000); // 21 dias no futuro — data real, determinística o bastante para asserção textual
    const validUntilIsoDate = validUntil.toISOString().slice(0, 10);
    const proposalResponse = await request.post(`${apiBase}/proposals`, {
      headers: authHeaders,
      data: { opportunityId, items: [{ productId, quantity: 1 }], validUntil: validUntil.toISOString() },
    });
    expect(proposalResponse.ok()).toBeTruthy();

    // ── 5. Tarefas reais concluídas — sinal real que `copilot_seller_performance` mede.
    // Vendedor bom: 4 concluídas. Vendedor fraco (mesmo time, pior real dentro do time): 1
    // concluída. Vendedor de fora (outro time, pior real da organização): nenhuma tarefa —
    // nem precisaria, já está fora do escopo do gestor por `team_id`.
    async function createCompletedTask(assigneeUserId: string, title: string) {
      const createResponse = await request.post(`${apiBase}/tasks`, {
        headers: authHeaders,
        data: { title, assigneeUserId, priority: "media", dueAt: new Date().toISOString() },
      });
      expect(createResponse.ok()).toBeTruthy();
      const taskId = (await createResponse.json()).id as string;
      const completeResponse = await request.patch(`${apiBase}/tasks/${taskId}`, { headers: authHeaders, data: { status: "concluida" } });
      expect(completeResponse.ok()).toBeTruthy();
    }
    for (let i = 0; i < 4; i++) await createCompletedTask(vendedorId, `Tarefa concluída vendedor bom #${i + 1} E2E ${stamp}`);
    await createCompletedTask(vendedorFracoId, `Tarefa concluída vendedor fraco E2E ${stamp}`);

    await page.close();

    // ═══════════════════════════════════════════════════════════════════════════════════
    // Critério 1 + 3 + 4 — vendedor comum (executivo-comercial)
    // ═══════════════════════════════════════════════════════════════════════════════════
    const vendedorPage = await browser.newPage();
    await irParaLogin(vendedorPage);
    await entrarComCredencial(vendedorPage, vendedorEmail, "NovaSenhaVendedor456!");
    await vendedorPage.waitForURL(/\/app\/today$/, { timeout: 30_000 });

    await openCopilot(vendedorPage);
    await sendCopilotMessage(vendedorPage, `Quando eu preciso entregar a proposta do cliente ${companyName}?`);

    const firstAssistantBubble = vendedorPage.locator('[data-testid="copilot-message-bubble"]').nth(1);
    await expect(firstAssistantBubble).toBeVisible({ timeout: AI_RESPONSE_TIMEOUT_MS });
    const proposalAnswerText = (await firstAssistantBubble.textContent()) ?? "";
    console.log("[Fase20 copiloto] resposta critério 1 (prazo de proposta):", proposalAnswerText);

    // Critério 1: cita a data real — aceita formato numérico (dd/mm ou ISO) OU nome do mês
    // por extenso em português com dia sem zero à esquerda (achado real ao rodar: o modelo
    // respondeu "1º de setembro de 2026" para "01"/"09", não "01"/"09" literais).
    // `toISOString().slice(0, 10)` sempre produz exatamente 3 partes YYYY-MM-DD (garantia da
    // spec de `Date`) — as asserções de não-nulo são seguras aqui, o `noUncheckedIndexedAccess`
    // do tsconfig só não consegue provar isso estaticamente para um `.split(...)` genérico.
    const [validUntilYear, validUntilMonth, validUntilDay] = validUntilIsoDate.split("-") as [string, string, string];
    const MONTH_NAMES_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
    const validUntilMonthName = MONTH_NAMES_PT[Number(validUntilMonth) - 1]!; // mes 1-12 sempre indexa dentro do array de 12 nomes
    const validUntilDayNumber = String(Number(validUntilDay));
    const proposalAnswerTextLower = proposalAnswerText.toLowerCase();
    const mentionsRealDate =
      proposalAnswerText.includes(validUntilIsoDate) ||
      (proposalAnswerText.includes(validUntilDay) && proposalAnswerText.includes(validUntilMonth)) ||
      (proposalAnswerTextLower.includes(validUntilDayNumber) && proposalAnswerTextLower.includes(validUntilMonthName) && proposalAnswerTextLower.includes(validUntilYear));
    expect(mentionsRealDate, `resposta deveria citar a data real (${validUntilIsoDate} / "${validUntilDayNumber} de ${validUntilMonthName} de ${validUntilYear}"): "${proposalAnswerText}"`).toBeTruthy();

    // Critério 1: link real e navegável para a oportunidade correta.
    const opportunityLink = vendedorPage.locator(`a[href="/app/opportunities/${opportunityId}"]`).first();
    await expect(opportunityLink).toBeVisible();
    await opportunityLink.click();
    await vendedorPage.waitForURL(new RegExp(`/app/opportunities/${opportunityId}$`));
    await expect(vendedorPage.getByText(companyName).first()).toBeVisible();

    // volta e reabre o copiloto para continuar a MESMA conversa (critério 3)
    await vendedorPage.goto("/app");
    await openCopilot(vendedorPage);
    await sendCopilotMessage(vendedorPage, "Como eu crio uma oportunidade nova?");

    const secondAssistantBubble = vendedorPage.locator('[data-testid="copilot-message-bubble"]').nth(3);
    await expect(secondAssistantBubble).toBeVisible({ timeout: AI_RESPONSE_TIMEOUT_MS });
    const helpAnswerText = (await secondAssistantBubble.textContent()) ?? "";
    console.log("[Fase20 copiloto] resposta critério 3 (dúvida de uso):", helpAnswerText);

    // Critério 3: resposta baseada no artigo real de ajuda "Oportunidades" (route real) —
    // menção ao botão real "+ Oportunidade" descrito em `product-help-articles.ts`.
    expect(/oportunidade/i.test(helpAnswerText)).toBeTruthy();
    const opportunitiesHelpLink = vendedorPage.locator('a[href="/app/opportunities"]').first();
    await expect(opportunitiesHelpLink).toBeVisible();

    // Critério 4: fecha o painel, dá F5 na página, reabre — histórico intacto (não vazio, não duplicado).
    await closeCopilot(vendedorPage);
    await vendedorPage.reload();
    await openCopilot(vendedorPage);
    const bubblesAfterReload = vendedorPage.locator('[data-testid="copilot-message-bubble"]');
    await expect(bubblesAfterReload).toHaveCount(4, { timeout: 15_000 }); // 2 turnos completos (user+assistant) x2, sem duplicar
    await expect(vendedorPage.getByText(`Quando eu preciso entregar a proposta do cliente ${companyName}?`)).toBeVisible();
    await expect(vendedorPage.getByText("Como eu crio uma oportunidade nova?")).toBeVisible();

    await vendedorPage.close();

    // ═══════════════════════════════════════════════════════════════════════════════════
    // Critério 2 — gestor comercial: "pior performance" real, escopada ao time dele
    // ═══════════════════════════════════════════════════════════════════════════════════
    const gestorPage = await browser.newPage();
    await loginWithForcedPasswordChange(gestorPage, gestorEmail, gestorTemporaryPassword, "NovaSenhaGestora456!");

    await openCopilot(gestorPage);
    await sendCopilotMessage(gestorPage, "Qual vendedor do meu time tem a pior performance neste período?");

    const performanceBubble = gestorPage.locator('[data-testid="copilot-message-bubble"]').nth(1);
    await expect(performanceBubble).toBeVisible({ timeout: AI_RESPONSE_TIMEOUT_MS });
    const performanceAnswerText = (await performanceBubble.textContent()) ?? "";
    console.log("[Fase20 copiloto] resposta critério 2 (pior performance):", performanceAnswerText);

    expect(performanceAnswerText.includes(vendedorFracoName), `resposta deveria citar "${vendedorFracoName}": "${performanceAnswerText}"`).toBeTruthy();
    // Teste negativo de segurança mais importante da fase: NUNCA cita o vendedor de fora do time.
    expect(performanceAnswerText.includes(vendedorForaName), `resposta NÃO deveria citar "${vendedorForaName}" (fora da gestão deste gestor): "${performanceAnswerText}"`).toBeFalsy();

    await gestorPage.close();
  });
});
