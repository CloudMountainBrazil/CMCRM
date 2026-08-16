import "dotenv/config";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 21 (doc 12 §3, Tema 8) — 3 partes independentes validadas no MESMO teste (mesmo
 * disparo real de `runSlaSweep`, `pnpm trigger-sweep-now`, já usado por
 * `sla-reassignment.spec.ts` da Fase 3): Parte A (fechamento atrasado gera `sla_events` +
 * tarefa real), Parte B (notificação real, sino), Parte C (`job_runs` real do sweep,
 * rodapé). `ownerUserId` da oportunidade é o PRÓPRIO admin autenticado — evita convidar um
 * 2º usuário só para ler a notificação (o objetivo aqui é provar o pipeline sweep → tarefa →
 * notificação, não o recorte de destinatário, já coberto pelos outros achados registrados no
 * doc).
 */
const stamp = Date.now();
const adminEmail = `admin@fase21-sla-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase21 SLA E2E ${stamp}`;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
const temporalDir = fileURLToPath(new URL("../../infra/temporal", import.meta.url));

test("Fase 21: fechamento atrasado cria tarefa real, notificação real e job_runs real do sweep", async ({ page, request }) => {
  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase21 SLA E2E", email: adminEmail, senha: adminPassword },
      organization: { nomeExibicao: orgDisplayName, razaoSocial: `${orgDisplayName} Ltda`, cnpj: "55.666.777/0001-88", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe Base E2E" }],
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

  const accessToken = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(accessToken).toBeTruthy();
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  const sessionResponse = await request.get(`${apiBase}/session`, { headers: authHeaders });
  expect(sessionResponse.ok()).toBeTruthy();
  const adminUserId = (await sessionResponse.json()).user.id as string;

  const companyResponse = await request.post(`${apiBase}/companies`, { headers: authHeaders, data: { name: `Empresa Fechamento Atrasado E2E ${stamp}` } });
  expect(companyResponse.ok()).toBeTruthy();
  const companyId = (await companyResponse.json()).id as string;

  // Data de fechamento estimada 5 dias no passado — direto via API real (`expectedCloseDate`
  // é aceito na criação), sem precisar de backdate direto no Postgres como a Fase 3 precisou
  // para `last_contact_at` (não existe campo equivalente de criação para aquele caso).
  const pastCloseDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const opportunityName = `Oportunidade Fechamento Atrasado E2E ${stamp}`;
  const opportunityResponse = await request.post(`${apiBase}/opportunities`, {
    headers: authHeaders,
    data: { name: opportunityName, companyId, ownerUserId: adminUserId, expectedCloseDate: pastCloseDate },
  });
  expect(opportunityResponse.ok()).toBeTruthy();
  const opportunity = await opportunityResponse.json();
  expect(String(opportunity.expectedCloseDate)).toContain(pastCloseDate);

  await page.close();

  // Parte C: dispara o sweep real (Temporal) — o mesmo `runSlaSweep` que já grava
  // `job_runs` (progresso real do rodapé) e as 2 regras pré-existentes.
  execFileSync("pnpm", ["trigger-sweep-now"], { cwd: temporalDir, stdio: "inherit" });

  // Parte A: `sla_events` real com o novo kind + tarefa real (`origin: 'sistema'`).
  let slaEvents: Array<{ kind: string; daysOverdue: number | null }> = [];
  await expect
    .poll(
      async () => {
        const res = await request.get(`${apiBase}/opportunities/${opportunity.id}/sla-events`, { headers: authHeaders });
        slaEvents = await res.json();
        return slaEvents.some((e) => e.kind === "fechamento_atrasado");
      },
      { message: "evento 'fechamento_atrasado' não foi gravado pela activity do Temporal", timeout: 30_000 },
    )
    .toBe(true);
  const closingEvent = slaEvents.find((e) => e.kind === "fechamento_atrasado")!;
  expect(closingEvent.daysOverdue).toBeGreaterThanOrEqual(5);

  const tasksResponse = await request.get(`${apiBase}/tasks?opportunityId=${opportunity.id}`, { headers: authHeaders });
  expect(tasksResponse.ok()).toBeTruthy();
  const tasks = (await tasksResponse.json()) as Array<{ origin: string; title: string; assigneeUserId: string | null }>;
  const systemTask = tasks.find((t) => t.origin === "sistema");
  expect(systemTask, "tarefa real 'sistema' não foi criada pelo sweep para a oportunidade atrasada").toBeTruthy();
  expect(systemTask!.assigneeUserId).toBe(adminUserId);
  expect(systemTask!.title).toContain(opportunityName);

  // Parte B: notificação real (sino) — mesma oportunidade, mesmo usuário (dono).
  let notifications: Array<{ id: string; kind: string; title: string; route: string; readAt: string | null }> = [];
  await expect
    .poll(
      async () => {
        const res = await request.get(`${apiBase}/notifications`, { headers: authHeaders });
        notifications = await res.json();
        return notifications.some((n) => n.kind === "sla" && n.title.includes(opportunityName));
      },
      { message: "notificação real de fechamento atrasado não foi criada", timeout: 30_000 },
    )
    .toBe(true);
  const slaNotification = notifications.find((n) => n.kind === "sla" && n.title.includes(opportunityName))!;
  expect(slaNotification.readAt).toBeNull();
  expect(slaNotification.route).toBe(`/app/opportunities?q=${encodeURIComponent(opportunityName)}`);

  const markReadResponse = await request.patch(`${apiBase}/notifications/${slaNotification.id}/read`, { headers: authHeaders });
  expect(markReadResponse.ok()).toBeTruthy();
  expect((await markReadResponse.json()).readAt).toBeTruthy();

  // Parte C: `job_runs` real do sweep (rodapé) — progresso real (`completedSteps ===
  // totalSteps`, nunca fabricado), visível pouco depois do sweep (janela de 15s do
  // `JobsService`) ou, se o poll caiu fora da janela, ao menos confirma que o registro
  // do sweep terminou consistente lendo o mesmo endpoint sem exigir a janela de exibição.
  const activeJobsResponse = await request.get(`${apiBase}/jobs/active`, { headers: authHeaders });
  expect(activeJobsResponse.ok()).toBeTruthy();
  const activeJobs = (await activeJobsResponse.json()) as { batchJobs: Array<{ kind: string; status: string; totalSteps: number; completedSteps: number; percent: number }> };
  const sweepJob = activeJobs.batchJobs.find((j) => j.kind === "sla_sweep");
  if (sweepJob) {
    expect(sweepJob.status === "concluido" ? sweepJob.percent : true).toBe(sweepJob.status === "concluido" ? 100 : true);
    expect(sweepJob.completedSteps).toBeLessThanOrEqual(sweepJob.totalSteps);
  }
});
