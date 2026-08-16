import "dotenv/config";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { createDb, createPool, withTenant } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 3 (doc 10 §3): critério de validação mais crítico da fase — "regra determinística de
 * SLA dispara mesmo com a aba fechada (prova real: crie um lead parado, feche o browser,
 * confirme que a reatribuição/alerta aconteceu via Temporal, não via frontend)". "Lead
 * parado" aqui é modelado como Oportunidade parada (`last_contact_at`), mesmo desenho da
 * regra original (`prototype/packages/spike-05-ai-runtime/src/rules/leadReassignRule.ts`,
 * que já operava sobre oportunidades, não sobre o registro de Lead em si — ver doc 10 §6).
 *
 * `last_contact_at` é backdated diretamente no Postgres (via o MESMO `withTenant()`/pool
 * `cmcrm_app` que a aplicação usa, não um bypass de RLS) porque não existe — nem deveria
 * existir — uma feature de produto para "fingir 20 dias no passado"; esperar 20 dias reais
 * de relógio no CI não é viável. O disparo do Temporal em si é 100% real: `trigger-sweep-
 * now` só antecipa o Schedule (equivalente a "Trigger Now" na Web UI), a execução roda
 * inteira no servidor Temporal + worker, como qualquer disparo agendado real.
 */
const stamp = Date.now();
const adminEmail = `admin@fase3-sla-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase3 SLA E2E ${stamp}`;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
const temporalDir = fileURLToPath(new URL("../../infra/temporal", import.meta.url));

test("SLA/reatribuição real via Temporal: dispara com o browser fechado, nunca pelo frontend", async ({ page, request }) => {
  // 1. Tenant real (mesmo padrão dos e2e das Fases 1-2: bootstrap direto via API).
  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase3 SLA E2E", email: adminEmail, senha: adminPassword },
      organization: { nomeExibicao: orgDisplayName, razaoSocial: `${orgDisplayName} Ltda`, cnpj: "44.555.666/0001-77", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe Base E2E" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  // 2. Login real (única forma de obter um access token real emitido pelo Keycloak — mesmo
  // padrão de `companies-people.spec.ts`).
  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

  const accessToken = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(accessToken).toBeTruthy();
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  // 3. Dono da oportunidade (convidado real, membro de uma equipe real) + gestor real da
  // equipe (alvo da reatribuição — doc 01 §13.3, "Gestor Comercial: pode redistribuição").
  const ownerInvite = await request.post(`${apiBase}/users/invite`, {
    headers: authHeaders,
    data: { name: "Dono Parado E2E", email: `owner+${stamp}@fase3-sla-e2e.test`, permissionProfileSlug: "executivo-comercial" },
  });
  expect(ownerInvite.ok()).toBeTruthy();
  const ownerId = (await ownerInvite.json()).id as string;

  const managerInvite = await request.post(`${apiBase}/users/invite`, {
    headers: authHeaders,
    data: { name: "Gestor E2E", email: `manager+${stamp}@fase3-sla-e2e.test`, permissionProfileSlug: "gestor-comercial" },
  });
  expect(managerInvite.ok()).toBeTruthy();
  const managerId = (await managerInvite.json()).id as string;

  const teamResponse = await request.post(`${apiBase}/teams`, {
    headers: authHeaders,
    data: { name: "Equipe SLA E2E", managerUserId: managerId },
  });
  expect(teamResponse.ok()).toBeTruthy();
  const teamId = (await teamResponse.json()).id as string;

  const assignResponse = await request.patch(`${apiBase}/users/${ownerId}/assignment`, { headers: authHeaders, data: { teamId } });
  expect(assignResponse.ok()).toBeTruthy();

  // 4. Empresa + oportunidade reais, dono = usuário da equipe recém-montada.
  const companyResponse = await request.post(`${apiBase}/companies`, { headers: authHeaders, data: { name: `Empresa SLA E2E ${stamp}` } });
  expect(companyResponse.ok()).toBeTruthy();
  const companyId = (await companyResponse.json()).id as string;

  const opportunityResponse = await request.post(`${apiBase}/opportunities`, {
    headers: authHeaders,
    data: { name: `Oportunidade Parada E2E ${stamp}`, companyId, ownerUserId: ownerId },
  });
  expect(opportunityResponse.ok()).toBeTruthy();
  const opportunity = await opportunityResponse.json();
  expect(opportunity.ownerUserId).toBe(ownerId);

  // 5. Backdate real de `last_contact_at` (20 dias — além dos limiares default de
  // reatribuição/alerta, 14 e 7 dias) — único jeito honesto de testar uma regra de "dias
  // sem contato" sem esperar 20 dias de relógio real.
  const db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  const bootstrapData = await bootstrapResponse.json();
  await withTenant(db, { organizationId: bootstrapData.organizationId }, (trx) =>
    trx
      .updateTable("opportunities")
      .set({ last_contact_at: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString() })
      .where("id", "=", opportunity.id)
      .execute(),
  );
  await db.destroy();

  // 6. Fecha o browser de verdade — o resto do teste não usa `page` nunca mais, só
  // `request` (independente da aba) e um processo Node separado disparando o Temporal.
  await page.close();

  // 7. Dispara o Schedule real AGORA (equivalente a "Trigger Now" na Web UI do Temporal) —
  // roda inteiramente no servidor Temporal + worker, nenhum código deste teste calcula
  // reatribuição/alerta.
  execFileSync("pnpm", ["trigger-sweep-now"], { cwd: temporalDir, stdio: "inherit" });

  // 8. Confirma via API real (nunca lendo o resultado do processo do worker) que a
  // reatribuição e o alerta aconteceram — `expect.poll` porque o disparo é assíncrono
  // (o worker processa a task depois do `trigger()` retornar).
  await expect
    .poll(
      async () => {
        const res = await request.get(`${apiBase}/opportunities/${opportunity.id}`, { headers: authHeaders });
        return (await res.json()).ownerUserId;
      },
      { message: "reatribuição real via Temporal não aconteceu a tempo", timeout: 30_000 },
    )
    .toBe(managerId);

  const slaEventsResponse = await request.get(`${apiBase}/opportunities/${opportunity.id}/sla-events`, { headers: authHeaders });
  expect(slaEventsResponse.ok()).toBeTruthy();
  const slaEvents = (await slaEventsResponse.json()) as Array<{ kind: string; previousOwnerUserId: string; newOwnerUserId: string }>;

  const reassignmentEvent = slaEvents.find((e) => e.kind === "reatribuicao");
  expect(reassignmentEvent, "evento de reatribuição não foi gravado pela activity do Temporal").toBeTruthy();
  expect(reassignmentEvent!.previousOwnerUserId).toBe(ownerId);
  expect(reassignmentEvent!.newOwnerUserId).toBe(managerId);

  const alertEvent = slaEvents.find((e) => e.kind === "alerta_sla");
  expect(alertEvent, "evento de alerta de SLA não foi gravado pela activity do Temporal").toBeTruthy();
});
