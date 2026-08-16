import "dotenv/config";
import { createHmac } from "node:crypto";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 5 (doc 10 §3): critério de validação real — "mensagem real aparece na fila real da
 * UI" — sem depender da credencial do Meta App (confirmada ausente em todo o ecossistema
 * antes desta fase começar, ver relatório de fechamento). Em vez de mockar a chamada
 * externa, este teste exercita o MESMO caminho real que a Meta usaria: assina um payload
 * sintético com HMAC-SHA256 (`WEBHOOK_TEST_APP_SECRET`, valor de TESTE, não é a credencial
 * real da Meta — precisa bater com `META_APP_SECRET` em `apps/api/.env`) e envia via
 * `page.request.post` direto no endpoint público `/communications/webhook`, o mesmo endpoint
 * que a Meta chamaria — só a origem da requisição é diferente, a verificação de assinatura,
 * resolução de tenant, Temporal e persistência são 100% reais.
 */
const WEBHOOK_TEST_APP_SECRET = "cmcrm-e2e-test-app-secret-nao-e-credencial-real";

const stamp = Date.now();
const adminEmail = `admin@fase5-e2e-${stamp}.test`;
const adminName = "Admin Fase5 E2E";
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase5 E2E ${stamp}`;
const phoneNumberId = `test-phone-${stamp}`;
const contactWaId = `55119${String(stamp).slice(-8)}`;
const waMessageId = `wamid.E2E-${stamp}`;
const inboundBody = `Olá, preciso de um orçamento — E2E ${stamp}`;

function signPayload(body: string): string {
  return "sha256=" + createHmac("sha256", WEBHOOK_TEST_APP_SECRET).update(body, "utf8").digest("hex");
}

function buildWebhookPayload() {
  return JSON.stringify({
    entry: [
      {
        id: "waba-e2e",
        changes: [
          {
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: "Contato E2E" }, wa_id: contactWaId }],
              messages: [{ from: contactWaId, id: waMessageId, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: inboundBody } }],
            },
          },
        ],
      },
    ],
  });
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

test("comunicação real: webhook assinado insere mensagem inbound real, aparece na fila real da UI via polling", async ({ page }) => {
  test.setTimeout(90_000);
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

  // 0. Tenant real via bootstrap (mesmo endpoint das Fases 1-4).
  const bootstrapResponse = await page.request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: adminName, email: adminEmail, senha: adminPassword },
      organization: { nomeExibicao: orgDisplayName, razaoSocial: `${orgDisplayName} Ltda`, cnpj: "55.666.777/0001-88", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe E2E Fase5" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await loginAsAdmin(page);

  // 1. Wiring técnico real BYO (doc 10 §3, migration 0007): liga esta organização ao
  // phone_number_id que o payload do webhook vai usar para resolver o tenant — precisa
  // acontecer ANTES da checagem de fila vazia abaixo. Achado real da suíte e2e completa
  // (Fase 7 do doc 14): a Fase 3 do doc 14 (escopo 3, decisão D10) passou a bloquear
  // /app/messages com um gate explicativo (`IntegrationGate.tsx`) até o WhatsApp estar
  // configurado — sem reordenar, este teste caía no texto do gate ("Mensagens exige a
  // integração de WhatsApp"), nunca no "Nenhuma mensagem ainda". O teste está desatualizado
  // em relação a essa decisão posterior, não o produto: o gate é comportamento intencional.
  const accessToken = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(accessToken).toBeTruthy();

  const configResponse = await page.request.patch(`${apiBase}/organizations/me/whatsapp-config`, {
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    data: { whatsappPhoneNumberId: phoneNumberId },
  });
  expect(configResponse.ok()).toBeTruthy();

  // 2. Fila real começa vazia (sem fixture) — critério "nenhum mock em nenhum lugar do fluxo".
  // Fase 11.4 Parte C, correção pós-fechamento 09/08/2026: WhatsApp agora tem tela própria
  // ("Mensagens", /app/messages) — "Comunicações" foi renomeado para "E-Mail" e filtrado a
  // channel==="email", então uma mensagem WhatsApp não aparece mais lá.
  await page.goto("/app/messages");
  await expect(page.getByText("Nenhuma mensagem ainda")).toBeVisible();

  // 3. Webhook real: mesma verificação HMAC/resolução de tenant/Temporal que a Meta
  // exerceria — sem token de autenticação (endpoint público, autenticado por assinatura).
  const payload = buildWebhookPayload();
  const webhookResponse = await page.request.post(`${apiBase}/communications/webhook`, {
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signPayload(payload) },
    data: payload,
  });
  expect(webhookResponse.ok()).toBeTruthy();

  // 4. SEM navegar/recarregar — só o polling real (`useCommunicationsQueue`, 15s) pode
  // fazer a mensagem processada pelo Temporal (`ingestWhatsappMessageWorkflow`) aparecer.
  // Único item da fila: a página seleciona automaticamente a primeira conversa (mesmo
  // padrão de auto-seleção do protótipo), então "Contato E2E" aparece 2x (roster + cabeçalho
  // da thread) — `.first()` evita o erro de "strict mode violation" do Playwright.
  await expect(page.getByText("Contato E2E").first()).toBeVisible({ timeout: 20_000 });

  // 5. Já selecionada automaticamente (único item da fila) — confirma a mensagem inbound
  // real persistida na thread. `inboundBody` sozinho também casaria com o preview do roster
  // (mesmo texto, curto o bastante pra não truncar) — `data-testid="message-bubble"` isola a
  // bolha real da thread.
  await expect(page.getByTestId("message-bubble").filter({ hasText: inboundBody })).toBeVisible();

  // 6. "Assumir" real — atribui ao admin logado, sai de "Aguardando humano". Badge aparece
  // 2x (roster + cabeçalho da thread) — `.first()` evita strict mode violation.
  await page.getByRole("button", { name: "Assumir" }).click();
  await expect(page.getByText("Em atendimento").first()).toBeVisible();

  // 7. Reentrega do webhook (mesmo wa_message_id) — idempotência real (ADR 0007 §4.4):
  // não deve criar uma segunda mensagem/thread.
  const retryResponse = await page.request.post(`${apiBase}/communications/webhook`, {
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signPayload(payload) },
    data: payload,
  });
  expect(retryResponse.ok()).toBeTruthy();
  // Mantido deliberadamente (doc 18 item 8): o objetivo aqui é provar AUSÊNCIA de
  // duplicata após reentrega idempotente do webhook. `expect(...).toHaveCount(1)` só
  // audita o estado no instante em que roda — se checar cedo demais, um bug real de
  // duplicação criado de forma assíncrona (Temporal) apareceria DEPOIS da checagem e o
  // teste passaria com falso negativo. O buffer fixo dá tempo real para o pior caso
  // acontecer antes da asserção final; não há evento de UI para esperar em vez disso.
  await page.waitForTimeout(2_000);
  // `data-testid="message-bubble"` isola a bolha da mensagem na thread — `inboundBody`
  // sozinho casaria também com o preview (truncado) do roster, dando falso positivo de
  // duplicação mesmo no caminho correto (achado ao escrever este teste).
  await expect(page.getByTestId("message-bubble").filter({ hasText: inboundBody })).toHaveCount(1);

  // 8. Envio real sem credencial de WhatsApp configurada — erro real e visível (nunca finge
  // sucesso, doc 00 §5 regra 7): `META_ACCESS_TOKEN`/`META_PHONE_NUMBER_ID` de saída
  // continuam ausentes em `apps/api/.env` (só o secret/verify_token de teste do webhook
  // foram configurados).
  await page.getByPlaceholder("Escreva uma resposta…").fill(`Resposta real E2E ${stamp}`);
  await page.getByRole("button", { name: "Enviar" }).click();
  await expect(page.getByText(/não foi possível enviar|WhatsApp Cloud API não configurado/i)).toBeVisible({ timeout: 10_000 });
});
