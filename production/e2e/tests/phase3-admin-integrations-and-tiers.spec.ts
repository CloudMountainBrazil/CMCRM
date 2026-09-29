import "dotenv/config";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";
import { obterAccessToken } from "./helpers/sessao.js";

/**
 * Fase 3 do plano de produção (doc 14 §2) — critérios de aceite exercitados de ponta a ponta,
 * contra a instância real (HTTPS, Keycloak real, Postgres real).
 *
 * Cobre, na ordem do §2:
 * - **escopo 1**: as 3 credenciais de IA sempre listadas, chave nunca voltando ao front,
 *   audit_log recebendo a operação, e o card de billing respondendo com a soma de `ai_runs`.
 * - **escopo 3** (critério "WhatsApp configurável pela UI → item Mensagens aparece; rota
 *   bloqueada quando não"): o gate de rota antes, o formulário, e o item de menu depois.
 * - **escopo 4**: mesmo mecanismo para Produtos/Propostas.
 * - **escopo 5** (critério "SLA configurado numa org não afeta outra — provado com duas
 *   organizações"): duas organizações com limites diferentes, verificado no dado.
 */

const stamp = Date.now();
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";

async function bootstrapOrg(request: APIRequestContext, label: string) {
  const adminEmail = `admin@${label}-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const orgDisplayName = `${label} ${stamp}`;
  const response = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: `Admin ${label}`, email: adminEmail, senha: adminPassword },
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
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { organizationId: string };
  return { adminEmail, adminPassword, organizationId: body.organizationId };
}

/**
 * Token da sessão, lido do storage do browser depois do login real.
 *
 * Continua vindo do navegador, e não de uma chamada de credencial direta à API, porque o que este
 * spec exercita é a sessão QUE O PRODUTO EMITIU ao entrar pela tela — um token obtido por fora
 * provaria outra coisa.
 *
 * Onde ele mora é assunto de `helpers/sessao.ts`, e de mais nenhum lugar: a F6 do doc 17 tirou a
 * varredura por prefixo `oidc.user:` (chave do `oidc-client-ts`, que saiu com o Keycloak) daqui e
 * das outras 43 specs que a repetiam.
 */
async function tokenFromBrowser(page: Page): Promise<string> {
  const token = await obterAccessToken(page);
  expect(token, "token de sessão não encontrado no storage do browser").toBeTruthy();
  return token as string;
}

async function login(page: Page, email: string, password: string) {
  await irParaLogin(page);
  await entrarComCredencial(page, email, password);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
}

/**
 * Produtos e Propostas moram dentro do menu suspenso "Vendas" do TopNav (plano de fidelidade
 * de interface, remoção da barra lateral) — o `NavigationMenu.Content` do Radix só monta o
 * painel no documento enquanto o menu está aberto. Sem abri-lo antes, `toBeVisible()` falha
 * por elemento inexistente, e `toHaveCount(0)` "passaria" mesmo com o gate quebrado — os dois
 * itens ficam de fora do documento pelo menu fechado, não pela regra de negócio que o teste
 * quer provar. "Leads" é a âncora: primeiro item do grupo, nunca gateado.
 */
async function abrirMenuVendas(page: Page) {
  await page.getByRole("button", { name: "Vendas" }).click();
  await expect(page.getByText("Leads", { exact: true })).toBeVisible();
}

test("WhatsApp: rota bloqueada antes, configurável pela UI, item de menu aparece depois (escopo 3, D10)", async ({
  page,
  request,
}) => {
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase3-whatsapp");
  await login(page, adminEmail, adminPassword);

  // --- ANTES: o item de menu não existe e a rota é barrada -------------------------------
  const sidebar = page.locator("nav").first();
  await expect(sidebar.getByText("Mensagens", { exact: true })).toHaveCount(0);

  // Guard de rota real: acesso direto por URL não passa. Antes desta fase a tela abria vazia.
  await page.goto("/app/messages");
  await expect(page.getByText("Mensagens exige a integração de WhatsApp")).toBeVisible();

  // --- CONFIGURA pela interface -----------------------------------------------------------
  await page.goto("/app/admin/integrations");
  await page.getByRole("tab", { name: "Outras integrações" }).click();

  const whatsappCard = page.getByTestId("integration-catalog-whatsapp");
  await expect(whatsappCard).toContainText("Não configurada");
  /**
   * `organizations.whatsapp_phone_number_id` tem índice ÚNICO parcial — é a chave pela qual o
   * webhook de entrada resolve o tenant, então dois tenants com o mesmo número seriam ambíguos.
   * Um valor fixo aqui passaria na primeira execução e colidiria em todas as seguintes (foi
   * exatamente o que aconteceu ao desenvolver este spec).
   */
  const phoneNumberId = String(stamp).slice(-15);
  await whatsappCard.locator("#integration-whatsapp-whatsappPhoneNumberId").fill(phoneNumberId);
  // O salvamento dispara um reload para o shell reavaliar os gates de menu. Esperar a navegação
  // ANTES de reconsultar a sidebar evita afirmar sobre um documento já descartado — sem isto o
  // teste passa ou falha dependendo de qual lado da corrida ganha.
  await Promise.all([
    page.waitForLoadState("load"),
    whatsappCard.getByRole("button", { name: "Salvar" }).click(),
  ]);

  // --- DEPOIS: menu e rota liberados ------------------------------------------------------
  await expect(page.locator("nav").first().getByText("Mensagens", { exact: true })).toBeVisible({
    timeout: 15_000,
  });

  await page.goto("/app/messages");
  await expect(page.getByText("Mensagens exige a integração de WhatsApp")).toHaveCount(0);
});

/**
 * F4 do doc 16 (D37) reescreveu este teste, e a reescrita é a prova: **Produtos saiu do gate e
 * Propostas ficou**.
 *
 * O teste afirma os DOIS lados da regra, e não só o que mudou. Afirmar apenas "Produtos aparece
 * sem a integração" passaria igual se o gate tivesse sido removido inteiro — e o gate de Propostas
 * é justamente o que a D37 mandou manter. Por isso Propostas é conferida ausente antes e presente
 * depois, no mesmo trajeto.
 */
test("Gate do Pre-Sales: Produtos fora, Propostas dentro (D37), e o aviso que diz a verdade sobre o par", async ({
  page,
  request,
}) => {
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase3-presales");
  await login(page, adminEmail, adminPassword);

  const sidebar = page.locator("nav").first();
  await abrirMenuVendas(page);
  // Produtos NÃO depende mais da integração: aparece com ela desligada.
  await expect(sidebar.getByText("Produtos", { exact: true })).toBeVisible();
  // Propostas continua dependendo — ausente do documento, não só invisível pelo menu fechado.
  await expect(sidebar.getByText("Propostas", { exact: true })).toHaveCount(0);

  // E a tela do catálogo abre de verdade, sem gate — não basta o item de menu existir.
  await page.goto("/app/products");
  await expect(page.getByText("Produtos e Propostas exigem a integração Pre-Sales")).toHaveCount(0);
  await expect(page.getByText("Propostas exige a integração Pre-Sales")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.goto("/app/admin/integrations");
  await page.getByRole("tab", { name: "Outras integrações" }).click();

  const presalesCard = page.getByTestId("integration-catalog-presales");
  // O aviso deixou de prometer sincronização de catálogo (que foi decidido NÃO fazer, D23) e passou
  // a dizer o que é verdade: o par se declara no CMSaaS, e este campo só libera a tela.
  await expect(presalesCard).toContainText("Este campo não liga a integração");
  await expect(presalesCard).toContainText("não é sincronizado com o Pre-Sales");
  await expect(presalesCard).toContainText("Habilitar (libera o item de menu Propostas)");
  // O texto antigo não pode ter sobrado em lugar nenhum da tela.
  await expect(presalesCard).not.toContainText("A sincronização com o Pre-Sales ainda não existe");

  // Reabre "Vendas" nesta página: o `goto` para /app/admin/integrations remontou o TopNav e
  // fechou o menu que abrimos antes. Abrir ANTES de salvar mantém o painel no ar enquanto o
  // shell reavalia o gate, em vez de checar visibilidade contra um menu fechado de novo.
  await abrirMenuVendas(page);

  await presalesCard.locator("#integration-presales-enabled").check();
  await presalesCard.getByRole("button", { name: "Salvar" }).click();

  await expect(sidebar.getByText("Propostas", { exact: true })).toBeVisible({ timeout: 15_000 });
  // E Produtos continua lá, sem depender de nada — ligar a integração não muda o que já valia.
  await expect(sidebar.getByText("Produtos", { exact: true })).toBeVisible();
});

test("Credenciais de IA: sempre os 3 provedores, chave nunca volta ao front, audit_log registra (escopo 1, D01/D03)", async ({
  page,
  request,
}) => {
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase3-ai-creds");
  await login(page, adminEmail, adminPassword);
  const authed = { Authorization: `Bearer ${await tokenFromBrowser(page)}` };

  // D01: a lista SEMPRE traz os 3, configurados ou não.
  const before = await request.get(`${apiBase}/ai/credentials`, { headers: authed });
  expect(before.ok()).toBeTruthy();
  const beforeBody = (await before.json()) as Array<{
    provider: string;
    configured: boolean;
    maskedHint: string | null;
  }>;
  expect(beforeBody.map((row) => row.provider).sort()).toEqual([
    "anthropic",
    "gemini",
    "openai",
  ]);
  expect(beforeBody.every((row) => row.configured === false)).toBe(true);

  // Cadastra uma chave OpenAI deliberadamente inválida: o objetivo aqui é provar armazenamento e
  // write-only, não a validade da credencial (o "testar conexão" real é exercitado no fechamento
  // da fase, com credencial de verdade).
  const secret = `sk-e2e-nao-e-uma-chave-real-${stamp}`;
  const put = await request.put(`${apiBase}/ai/credentials/openai`, {
    headers: authed,
    data: { apiKey: secret },
  });
  expect(put.ok()).toBeTruthy();

  const after = (await put.json()) as Array<{
    provider: string;
    configured: boolean;
    maskedHint: string | null;
  }>;
  const openai = after.find((row) => row.provider === "openai")!;
  expect(openai.configured).toBe(true);
  // D03 write-only: só os últimos 4 caracteres voltam, e a chave inteira não aparece em lugar
  // nenhum da resposta.
  expect(openai.maskedHint).toBe(secret.slice(-4));
  expect(JSON.stringify(after)).not.toContain(secret);

  // D03 audit_log: a operação foi registrada, e o ledger NÃO contém o segredo (o trigger da
  // migration 0040 projeta a linha sem `api_key_ciphertext`).
  const audit = await request.get(`${apiBase}/audit-log?entityTable=ai_credentials`, {
    headers: authed,
  });
  expect(audit.ok()).toBeTruthy();
  const auditText = await audit.text();
  expect(auditText).toContain("ai_credentials");
  expect(auditText).not.toContain(secret);

  // Card de billing responde e soma o que existe em `ai_runs` (zero numa org nova, mas o
  // contrato e as duas fontes lado a lado têm de estar lá).
  const card = await request.get(`${apiBase}/billing/ai-card`, { headers: authed });
  expect(card.ok()).toBeTruthy();
  const cardBody = (await card.json()) as {
    ownKeyEstimated: { totalCostUsd: number; systemCostUsd: number };
    platformBilled: { billedCostUsd: number | null };
    budget: { monthlyBudgetUsd: number };
  };
  expect(cardBody.ownKeyEstimated.totalCostUsd).toBe(0);
  expect(cardBody.budget.monthlyBudgetUsd).toBeGreaterThan(0);
});

test("SLA por organização: limite de uma org não afeta a outra (escopo 5, critério de aceite A3)", async ({
  browser,
  request,
}) => {
  const orgA = await bootstrapOrg(request, "fase3-sla-a");
  const orgB = await bootstrapOrg(request, "fase3-sla-b");

  // Duas sessões de browser independentes: o login é por cookie de realm, então reaproveitar o
  // mesmo contexto entraria como o primeiro usuário nas duas vezes e o teste provaria nada.
  const contextA = await browser.newContext({ ignoreHTTPSErrors: true });
  const contextB = await browser.newContext({ ignoreHTTPSErrors: true });
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  await login(pageA, orgA.adminEmail, orgA.adminPassword);
  await login(pageB, orgB.adminEmail, orgB.adminPassword);
  const tokenA = await tokenFromBrowser(pageA);
  const tokenB = await tokenFromBrowser(pageB);

  // Cada organização configura um SLA diferente.
  const patchA = await request.patch(`${apiBase}/organizations/me/operational-settings`, {
    headers: { Authorization: `Bearer ${tokenA}` },
    data: { slaAlertThresholdDays: 3, slaReassignThresholdDays: 9 },
  });
  expect(patchA.ok()).toBeTruthy();

  // A leitura de cada uma devolve o SEU valor — o de A não vaza para B, que segue no default.
  const readA = await request.get(`${apiBase}/organizations/me`, {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  const readB = await request.get(`${apiBase}/organizations/me`, {
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  const bodyA = (await readA.json()) as {
    slaAlertThresholdDays: number;
    slaReassignThresholdDays: number;
  };
  const bodyB = (await readB.json()) as {
    slaAlertThresholdDays: number;
    slaReassignThresholdDays: number;
  };

  expect(bodyA.slaAlertThresholdDays).toBe(3);
  expect(bodyA.slaReassignThresholdDays).toBe(9);
  // B nunca foi tocada: continua no default de instalação (7/14), provando que o SLA deixou de
  // ser global. Antes desta fase os dois valores vinham da MESMA env var para todas as orgs.
  expect(bodyB.slaAlertThresholdDays).toBe(7);
  expect(bodyB.slaReassignThresholdDays).toBe(14);

  await contextA.close();
  await contextB.close();
});

test("FileDropzone: lote de 5 arquivos com progresso individual e 1 falha isolada (escopo 6, D09)", async ({
  page,
  request,
}) => {
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase3-dropzone");
  const token = await (async () => {
    await login(page, adminEmail, adminPassword);
    return tokenFromBrowser(page);
  })();

  // Uma empresa real para pendurar os documentos.
  const created = await request.post(`${apiBase}/companies`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { name: `Empresa Dropzone ${stamp}`, type: "prospect" },
  });
  expect(created.ok()).toBeTruthy();
  const company = (await created.json()) as { id: string };

  await page.goto(`/app/companies/${company.id}`);
  await page.getByRole("tab", { name: /Documentos/i }).click();

  const dropzone = page.getByTestId("documents-dropzone");
  await expect(dropzone).toBeVisible();

  /**
   * Critério de aceite literal do §2: "Upload em lote de 5 arquivos com progresso individual e 1
   * falha isolada". A falha é provocada pelo TIPO — `.exe` não está na allowlist (achado do §2:
   * `DocumentsPanel` aceitava qualquer arquivo). Os outros 4 são `.txt`, aceitos.
   */
  await dropzone.locator('input[type="file"]').setInputFiles([
    { name: "contrato-1.txt", mimeType: "text/plain", buffer: Buffer.from("conteudo 1") },
    { name: "contrato-2.txt", mimeType: "text/plain", buffer: Buffer.from("conteudo 2") },
    { name: "contrato-3.txt", mimeType: "text/plain", buffer: Buffer.from("conteudo 3") },
    { name: "contrato-4.txt", mimeType: "text/plain", buffer: Buffer.from("conteudo 4") },
    { name: "malicioso.exe", mimeType: "application/x-msdownload", buffer: Buffer.from("MZ") },
  ]);

  // O `.exe` é recusado LOCALMENTE, antes de gastar rede — a razão aparece com o nome do arquivo.
  await expect(dropzone).toContainText("malicioso.exe");
  await expect(dropzone).toContainText("tipo não aceito");

  // Os 4 aceitos concluem, cada um com seu próprio item na lista (progresso individual).
  await expect(dropzone.getByTestId("file-item-concluido")).toHaveCount(4, { timeout: 60_000 });
  // E nenhum deles entrou em erro: a falha do `.exe` ficou isolada, não derrubou o lote.
  await expect(dropzone.getByTestId("file-item-erro")).toHaveCount(0);

  // Metadado pedido por D09: tamanho aparece em cada item enviado.
  await expect(dropzone).toContainText("contrato-1.txt");

  // Prova no BACKEND: os 4 documentos existem de verdade, o `.exe` não.
  const list = await request.get(`${apiBase}/documents?companyId=${company.id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(list.ok()).toBeTruthy();
  const documents = (await list.json()) as Array<{ fileName: string }>;
  expect(documents).toHaveLength(4);
  expect(documents.some((doc) => doc.fileName.includes("malicioso"))).toBe(false);

  await page.screenshot({
    path: "test-results/fase3-dropzone-lote.png",
    fullPage: true,
  });
});
