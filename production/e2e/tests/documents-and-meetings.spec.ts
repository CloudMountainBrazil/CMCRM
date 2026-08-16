import "dotenv/config";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 6 (doc 10 §3): critérios de validação da fase — "subir um PDF real, ver o resultado da
 * extração/embeddings persistido" e "processar uma gravação de reunião real de ponta a ponta
 * com cliente morto no meio (backend-first)". Mesmo padrão de prova backend-first já usado em
 * `sla-reassignment.spec.ts` (Fase 3): `page.close()` de verdade, o resto do teste usa só
 * `request` (independente da aba) + `expect.poll` contra a API real — nenhum código deste
 * teste espera o worker terminar de forma síncrona.
 *
 * Fixtures reais (não geradas ad-hoc pelo teste): `fixtures/fixture.pdf` (mesmo PDF real de 2
 * páginas do Spike 10, gerado com `pdf-lib`, ADR 0010 §4.4) e `fixtures/fixture.wav` (onda
 * senoidal sintética, mesmo padrão do Spike 10 — prova o mecanismo real de transcrição, não
 * fala real, ADR 0010 §4.7/§5).
 */
const stamp = Date.now();
const adminEmail = `admin@fase6-e2e-${stamp}.test`;
const adminName = "Admin Fase6 E2E";
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase6 E2E ${stamp}`;
const companyName = `Zenith Robotics E2E ${stamp}`;
const meetingTitle = `Reunião de descoberta E2E ${stamp}`;

const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
const pdfFixturePath = fileURLToPath(new URL("../fixtures/fixture.pdf", import.meta.url));
const wavFixturePath = fileURLToPath(new URL("../fixtures/fixture.wav", import.meta.url));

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

test("documento real: upload real na aba Documentos da Empresa 360, extração/chunking/embeddings reais persistidos", async ({ page, request }) => {
  test.setTimeout(120_000);

  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: adminName, email: adminEmail, senha: adminPassword },
      organization: { nomeExibicao: orgDisplayName, razaoSocial: `${orgDisplayName} Ltda`, cnpj: "44.555.666/0001-77", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe E2E Fase6" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await loginAsAdmin(page);

  // Empresa real (vínculo do documento) — mesmo fluxo já provado nas Fases 2-5.
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);
  const companyId = page.url().split("/").pop()!;

  // Upload real do PDF de fixture na aba "Documentos" — dispara storage real + ClamAV real +
  // extração/chunking/embeddings reais via Temporal (`documentProcessingWorkflow`).
  await page.getByRole("tab", { name: "Documentos" }).click();
  await page.setInputFiles('input[type="file"]', pdfFixturePath);
  /**
   * Espera a LINHA DA LISTA, não o nome do arquivo na tela.
   *
   * Fase 3 do doc 14: o `FileDropzone` mostra o nome do arquivo assim que ele entra na fila —
   * **antes** de o upload terminar. Esperar por `getByText("fixture.pdf")` passou a satisfazer-se
   * com a fila, o teste seguia adiante e o `page.close()` logo abaixo ABORTAVA o XHR em andamento
   * (visto no log da API como `request aborted`), então o documento nunca era criado. `document-row`
   * só existe para documento já persistido e devolvido pela API.
   */
  await expect(page.getByTestId("document-row").filter({ hasText: "fixture.pdf" })).toBeVisible({
    timeout: 30_000,
  });

  // Mesmo padrão de `sla-reassignment.spec.ts` (Fase 3): extrai o access token real da sessão
  // ANTES de fechar a aba — o resto do teste usa só `request` (independente da aba).
  const accessToken = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(accessToken).toBeTruthy();
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  // Prova backend-first: fecha a aba de verdade, o processamento continua no worker.
  await page.close();

  const documentsListResponse = await request.get(`${apiBase}/documents?companyId=${companyId}`, { headers: authHeaders });
  expect(documentsListResponse.ok()).toBeTruthy();
  const documents = (await documentsListResponse.json()) as Array<{ id: string; fileName: string }>;
  const document = documents.find((d) => d.fileName === "fixture.pdf");
  expect(document, "documento enviado não apareceu na listagem real").toBeTruthy();

  await expect
    .poll(
      async () => {
        const res = await request.get(`${apiBase}/documents/${document!.id}`, { headers: authHeaders });
        return (await res.json()).status;
      },
      { message: "processamento real do documento (scan/extração/chunking/embeddings) não completou a tempo", timeout: 60_000 },
    )
    .toBe("processado");

  const finalResponse = await request.get(`${apiBase}/documents/${document!.id}`, { headers: authHeaders });
  const final = await finalResponse.json();
  expect(final.scanVerdict).toBe("clean");
  expect(final.numPages).toBe(2);
  expect(final.numChunks).toBeGreaterThan(0);
  expect(final.embeddedChunks).toBeGreaterThan(0);
  expect(final.embeddedChunks).toBe(final.numChunks);
});

test("reunião real: upload de gravação real, cliente morto no meio, Temporal completa sozinho (transcrição + briefing reais)", async ({ page, request }) => {
  test.setTimeout(150_000);

  // Domínio DIFERENTE do primeiro teste (achado real da Fase 1, doc 10 §6 v1.2 item 7: o
  // domínio da Keycloak Organization vem do domínio do e-mail do admin — 2 tenants com
  // administradores do MESMO domínio colidem com "Domain X is already linked to another
  // organization").
  const meetingsAdminEmail = `admin@fase6-meetings-e2e-${stamp}.test`;
  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: adminName, email: meetingsAdminEmail, senha: adminPassword },
      organization: { nomeExibicao: `${orgDisplayName} Meetings`, razaoSocial: `${orgDisplayName} Meetings Ltda`, cnpj: "55.666.777/0001-88", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe E2E Fase6 Meetings" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(meetingsAdminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

  // Reunião real via UI ("+ Reunião").
  await page.goto("/app/meetings");
  await page.getByRole("button", { name: "+ Reunião" }).click();
  await page.locator("#meeting-title").fill(meetingTitle);
  const now = new Date();
  const localDatetime = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  await page.locator("#meeting-scheduled-at").fill(localDatetime);
  await page.getByRole("button", { name: "Criar reunião" }).click();
  await page.waitForURL(/\/app\/meetings\/[0-9a-f-]+$/);
  const meetingId = page.url().split("/").pop()!;

  // Upload real da gravação (WAV sintético — mecanismo real de transcrição, não fala real,
  // ADR 0010 §4.7) — dispara `meetingProcessingWorkflow` real via Temporal.
  await page.setInputFiles('input[type="file"]', wavFixturePath);
  await expect(page.getByText(/Enviando e iniciando|Processando de verdade/)).toBeVisible({ timeout: 15_000 });

  const accessToken = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(accessToken).toBeTruthy();
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  // Prova backend-first literal do critério desta fase: fecha a aba de verdade "no meio" do processamento.
  await page.close();

  await expect
    .poll(
      async () => {
        const res = await request.get(`${apiBase}/meetings/${meetingId}`, { headers: authHeaders });
        return (await res.json()).status;
      },
      { message: "processamento real da reunião (transcrição + briefing via Temporal) não completou a tempo, mesmo com o cliente que iniciou o upload já fechado", timeout: 90_000 },
    )
    .toBe("processada");

  const finalResponse = await request.get(`${apiBase}/meetings/${meetingId}`, { headers: authHeaders });
  const final = await finalResponse.json();
  expect(final.transcriptProvider).toBe("openai:whisper-1");
  expect(typeof final.transcriptText).toBe("string");
  expect(typeof final.briefingSummary).toBe("string");
  expect(final.briefingSummary.length).toBeGreaterThan(0);
});
