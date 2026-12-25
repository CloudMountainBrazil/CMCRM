import "dotenv/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { primeiroAcesso } from "./helpers/login.js";
import { obterAccessToken } from "./helpers/sessao.js";

/**
 * Fase 17 (doc 12 §3, catálogo de `actionType` expandido): critério central de validação —
 * "aprovar 'falta contact_name' com dado já enriquecido preenche o campo real (não cria
 * tarefa); sem dado enriquecido, cria tarefa (preservado); os 3 agentes novos (Reuniões,
 * Inteligência de Oportunidade, Gestor Comercial) gerando aprovação real com efeito real
 * provado ponta a ponta". O Gestor Comercial deixou de gerar aprovação em CMCRM-052 (ver o caso). Chamadas de IA REAIS (OpenAI) em todos os testes — nenhum mock de
 * LLM. O caso "sem dado enriquecido → create_task" já é coberto por `ai-agents.spec.ts`
 * (Fase 10), não repetido aqui.
 */
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
const meetingAudioFixturePath = fileURLToPath(new URL("../fixtures/fixture-meeting-real-speech.wav", import.meta.url));

async function bootstrapOrg(request: import("@playwright/test").APIRequestContext, params: { stamp: number; slug: string; cnpj: string }) {
  const adminEmail = `admin@fase17-${params.slug}-${params.stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const orgDisplayName = `Fase17 ${params.slug} ${params.stamp}`;
  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: `Admin Fase17 ${params.slug}`, email: adminEmail, senha: adminPassword },
      organization: { nomeExibicao: orgDisplayName, razaoSocial: `${orgDisplayName} Ltda`, cnpj: params.cnpj, pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: `Equipe ${params.slug} E2E` }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();
  return { adminEmail, adminPassword };
}

async function loginAsAdmin(page: import("@playwright/test").Page, adminEmail: string, adminPassword: string) {
  await primeiroAcesso(page, adminEmail, adminPassword);
}

async function getAccessToken(page: import("@playwright/test").Page): Promise<string> {
  const accessToken = await obterAccessToken(page);
  expect(accessToken).toBeTruthy();
  return accessToken as string;
}

async function approveOnlyPendingIaItem(page: import("@playwright/test").Page) {
  await page.goto("/app/approvals");
  await page.getByRole("tab", { name: "IA", exact: true }).click();
  await expect(page.locator("p.italic").first()).toBeVisible({ timeout: 15_000 });
  // Toda decisão exige justificativa (D-AUTOAPROVACAO, 08/11).
  await page.getByPlaceholder(/Justificativa da decisão/).fill("Decisão do teste");
  await page.getByRole("button", { name: "Aprovar" }).click();
  await expect(page.getByText("Aprovado", { exact: true })).toBeVisible({ timeout: 15_000 });
}

async function pollRunUntilDone(request: import("@playwright/test").APIRequestContext, headers: Record<string, string>, runId: string): Promise<{ id: string; status: string; output: Record<string, unknown> | null }> {
  let run: { id: string; status: string; output: Record<string, unknown> | null } | null = null;
  await expect
    .poll(
      async () => {
        const res = await request.get(`${apiBase}/ai-runs/${runId}`, { headers });
        run = await res.json();
        return run!.status;
      },
      /**
       * 90s, e não 45s: medido nesta fase (doc 19 §5.4.9), a mesma execução real de agente
       * leva entre 39,2s e 52,0s conforme o provedor responde. O teto anterior ficava DENTRO
       * da faixa normal — o teste passava ou falhava conforme o dia, não conforme o código.
       */
      { message: "execução real do agente não terminou a tempo", timeout: 90_000 },
    )
    .not.toBe("em_execucao");
  return run!;
}

test("Qualidade do CRM resolve contact_name sozinho a partir de dado real enriquecido (update_lead_field, sem criar tarefa)", async ({ page, request }) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  const { adminEmail, adminPassword } = await bootstrapOrg(request, { stamp, slug: "qualidade-crm", cnpj: "10.111.222/0001-33" });
  await loginAsAdmin(page, adminEmail, adminPassword);
  const accessToken = await getAccessToken(page);
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  const contactEmail = `renata.duarte@vertex-fase17-${stamp}.test`;

  const companyRes = await page.request.post(`${apiBase}/companies`, { headers: authHeaders, data: { name: `Vertex Sistemas E2E ${stamp}` } });
  expect(companyRes.ok()).toBeTruthy();
  const company = await companyRes.json();

  // Contato real já enriquecido (mesmo mecanismo real das Fases 15/16 — aqui cadastrado
  // diretamente, já que o objetivo desta fase é o CONSUMO do dado enriquecido pelo agente, não
  // reprovar o enriquecimento em si, já provado nas Fases 15/16).
  const personRes = await page.request.post(`${apiBase}/people`, { headers: authHeaders, data: { name: "Renata Duarte", emails: [contactEmail], companyId: company.id } });
  expect(personRes.ok()).toBeTruthy();

  // Lead real SEM contactName (mas COM message, para isolar o problema testado — sem
  // ambiguidade com o fallback "falta message"), com channelHandle == e-mail do contato real
  // já cadastrado — o agente precisa achar essa correspondência sozinho via `get_account_contacts`.
  const leadRes = await page.request.post(`${apiBase}/leads`, {
    headers: authHeaders,
    data: { origin: "formulario", channelHandle: contactEmail, message: "Olá, gostaria de saber mais sobre a proposta comercial de vocês." },
  });
  expect(leadRes.ok()).toBeTruthy();
  const lead = await leadRes.json();

  // O lead precisa estar ligado à empresa real para `get_company`/`get_account_contacts`
  // funcionarem a partir do alvo lead (mesmo mecanismo de `converted_company_id` usado por
  // leads já convertidos) — convertido em oportunidade real na mesma empresa.
  const convertRes = await page.request.post(`${apiBase}/leads/${lead.id}/convert`, { headers: authHeaders, data: { companyId: company.id, opportunityName: `Oportunidade ${contactEmail}` } });
  expect(convertRes.ok()).toBeTruthy();

  await page.goto(`/app/leads/${lead.id}`);
  await page.getByRole("button", { name: "Analisar com IA" }).click();
  await expect(page.locator("#ai-analysis-result")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Sugestão enviada para a fila de Aprovações")).toBeVisible();

  const runsListRes = await page.request.get(`${apiBase}/ai-runs?agentKey=qualidade-crm&targetType=lead&targetId=${lead.id}`, { headers: authHeaders });
  const runs = await runsListRes.json();
  const runId = runs[0].id as string;

  await approveOnlyPendingIaItem(page);

  const finalRun = await pollRunUntilDone(page.request, authHeaders, runId);
  expect(finalRun.status).toBe("executado");
  expect(finalRun.output?.updatedField).toBe("contact_name");
  expect(finalRun.output?.leadId).toBe(lead.id);
  expect(String(finalRun.output?.value ?? "")).toContain("Renata");

  // Efeito real no dado do lead — não fabricado, lido de volta do backend real.
  const leadAfterRes = await page.request.get(`${apiBase}/leads/${lead.id}`, { headers: authHeaders });
  const leadAfter = await leadAfterRes.json();
  expect(leadAfter.contactName).toContain("Renata");

  // Nenhuma tarefa real criada por esta decisão (o efeito real foi só o campo do lead).
  const tasksRes = await page.request.get(`${apiBase}/tasks?status=aberta`, { headers: authHeaders });
  const tasks = await tasksRes.json();
  expect((tasks as Array<{ origin: string }>).filter((t) => t.origin === "ia")).toHaveLength(0);
});

test("Inteligência de Oportunidade marca risco real na própria oportunidade (mark_opportunity_at_risk)", async ({ page, request }) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  const { adminEmail, adminPassword } = await bootstrapOrg(request, { stamp, slug: "intel-oport", cnpj: "20.222.333/0001-44" });
  await loginAsAdmin(page, adminEmail, adminPassword);
  const accessToken = await getAccessToken(page);
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  const companyRes = await page.request.post(`${apiBase}/companies`, { headers: authHeaders, data: { name: `Praxis Engenharia E2E ${stamp}` } });
  const company = await companyRes.json();

  // Sinal real de risco: valor alto, probabilidade muito baixa E data de fechamento esperada
  // já vencida (45 dias no passado) — os 3 campos são reais e settáveis na criação via API
  // pública, nenhuma manipulação de campo gerenciado pelo sistema (ex. `last_contact_at`).
  const overdueCloseDate = new Date(Date.now() - 45 * 86_400_000).toISOString();
  const oppRes = await page.request.post(`${apiBase}/opportunities`, {
    headers: authHeaders,
    data: { name: `Expansão de licenças E2E ${stamp}`, companyId: company.id, value: 900000, probability: 5, expectedCloseDate: overdueCloseDate },
  });
  expect(oppRes.ok()).toBeTruthy();
  const opportunity = await oppRes.json();

  const runRes = await page.request.post(`${apiBase}/ai/agents/inteligencia-oportunidade/run`, { headers: authHeaders, data: { targetType: "opportunity", targetId: opportunity.id, mode: "real" } });
  expect(runRes.ok()).toBeTruthy();
  const { runId } = await runRes.json();

  const run = await pollRunUntilDone(page.request, authHeaders, runId);
  expect(run.status).toBe("aguardando_aprovacao");

  await approveOnlyPendingIaItem(page);

  const finalRun = await pollRunUntilDone(page.request, authHeaders, runId);
  expect(finalRun.status).toBe("executado");
  expect(finalRun.output?.markedAtRiskOpportunityId).toBe(opportunity.id);
  expect(String(finalRun.output?.reason ?? "").length).toBeGreaterThan(0);

  const oppAfterRes = await page.request.get(`${apiBase}/opportunities/${opportunity.id}`, { headers: authHeaders });
  const oppAfter = await oppAfterRes.json();
  expect(oppAfter.risks.length).toBeGreaterThan(0);
  expect(oppAfter.risks).toContain(finalRun.output?.reason);
});

/**
 * Gestor Comercial é `automatico_informativo` (docs/05-DECISOES.md, 08/11/2026, CMCRM-052): o
 * achado vira aviso aos administradores, nunca aprovação, e nada é gravado na oportunidade.
 */
test("Gestor Comercial avisa o administrador sobre concentração real de pipeline, sem criar aprovação nem gravar risco (CMCRM-052)", async ({ page, request }) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  const { adminEmail, adminPassword } = await bootstrapOrg(request, { stamp, slug: "gestor-comercial", cnpj: "30.333.444/0001-55" });
  await loginAsAdmin(page, adminEmail, adminPassword);
  const accessToken = await getAccessToken(page);
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  const companyRes = await page.request.post(`${apiBase}/companies`, { headers: authHeaders, data: { name: `Zenith Robotics E2E ${stamp}` } });
  expect(companyRes.ok()).toBeTruthy();
  const company = await companyRes.json();

  // Concentração real: uma oportunidade domina ~95% do pipeline aberto real da organização.
  const dominantRes = await page.request.post(`${apiBase}/opportunities`, { headers: authHeaders, data: { name: `Contrato âncora E2E ${stamp}`, companyId: company.id, value: 950000 } });
  expect(dominantRes.ok()).toBeTruthy();
  const dominant = await dominantRes.json();
  const smallRes = await page.request.post(`${apiBase}/opportunities`, { headers: authHeaders, data: { name: `Renovação pequena E2E ${stamp}`, companyId: company.id, value: 50000 } });
  expect(smallRes.ok()).toBeTruthy();
  const small = await smallRes.json();

  const runRes = await page.request.post(`${apiBase}/ai/agents/gestor-comercial/run`, { headers: authHeaders, data: { mode: "real" } });
  expect(runRes.ok()).toBeTruthy();
  const { runId } = await runRes.json();

  const run = await pollRunUntilDone(page.request, authHeaders, runId);
  expect(run.status).toBe("concluido");
  // O achado é sobre a oportunidade DOMINANTE: prova que o agente usou o `topConcentration` real.
  expect((run.output?.actionArgs as { opportunityId?: string } | undefined)?.opportunityId).toBe(dominant.id);

  // Aviso visível na tela do administrador (sino).
  await page.goto("/app/approvals");
  await page.getByRole("button", { name: /^Notificações/ }).click();
  await expect(page.getByRole("menuitem", { name: /^Observação de IA \(gestor-comercial\)/ })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");

  // Zero aprovação: a fila de IA vazia na tela e nenhuma aprovação na organização (nova).
  await page.getByRole("tab", { name: "IA", exact: true }).click();
  await expect(page.getByText("Nenhuma aprovação nesta fila")).toBeVisible({ timeout: 15_000 });
  const approvalsRes = await page.request.get(`${apiBase}/approvals`, { headers: authHeaders });
  expect(approvalsRes.ok()).toBeTruthy();
  expect(await approvalsRes.json()).toHaveLength(0);

  for (const id of [dominant.id, small.id]) {
    const oppRes = await page.request.get(`${apiBase}/opportunities/${id}`, { headers: authHeaders });
    expect(oppRes.ok()).toBeTruthy();
    expect((await oppRes.json()).risks).toHaveLength(0);
  }
});

test("Reuniões extrai itens de ação reais de uma reunião real processada e propõe uma tarefa real por item (create_meeting_action_items)", async ({ page, request }) => {
  test.setTimeout(150_000);
  const stamp = Date.now();
  const { adminEmail, adminPassword } = await bootstrapOrg(request, { stamp, slug: "reunioes", cnpj: "40.444.555/0001-66" });
  await loginAsAdmin(page, adminEmail, adminPassword);
  const accessToken = await getAccessToken(page);
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  const companyRes = await page.request.post(`${apiBase}/companies`, { headers: authHeaders, data: { name: `Orion Consultoria E2E ${stamp}` } });
  const company = await companyRes.json();
  const oppRes = await page.request.post(`${apiBase}/opportunities`, { headers: authHeaders, data: { name: `Renovação de contrato E2E ${stamp}`, companyId: company.id } });
  const opportunity = await oppRes.json();

  const meetingRes = await page.request.post(`${apiBase}/meetings`, {
    headers: authHeaders,
    data: { title: `Reunião de fechamento E2E ${stamp}`, kind: "externa", scheduledAt: new Date().toISOString(), opportunityId: opportunity.id },
  });
  expect(meetingRes.ok()).toBeTruthy();
  const meeting = await meetingRes.json();

  // Gravação REAL com fala real (não onda senoidal) — sintetizada via OpenAI TTS numa sessão
  // anterior (mesmo padrão real de `fixture.wav`/`fixture.pdf`, ADR 0010 §4.7), contendo 2
  // itens de ação reais e explícitos, para que a extração real (Whisper + GPT, Fase 6) tenha
  // conteúdo semântico real para achar — o agente NUNCA inventa um item, só o que a transcrição
  // real confirmar.
  const uploadRes = await page.request.post(`${apiBase}/meetings/${meeting.id}/recording`, {
    headers: authHeaders,
    multipart: { file: { name: "fixture-meeting-real-speech.wav", mimeType: "audio/wav", buffer: readFileSync(meetingAudioFixturePath) } },
  });
  expect(uploadRes.ok()).toBeTruthy();

  await expect
    .poll(
      async () => {
        const res = await page.request.get(`${apiBase}/meetings/${meeting.id}`, { headers: authHeaders });
        return (await res.json()).status;
      },
      { message: "processamento real da reunião (transcrição + briefing via Temporal) não completou a tempo", timeout: 90_000 },
    )
    .toBe("processada");

  const meetingAfterRes = await page.request.get(`${apiBase}/meetings/${meeting.id}`, { headers: authHeaders });
  const meetingAfter = await meetingAfterRes.json();
  expect(Array.isArray(meetingAfter.briefingActionItems)).toBeTruthy();
  expect((meetingAfter.briefingActionItems as string[]).length).toBeGreaterThan(0);

  // Fase 7 do doc 14 introduziu o gatilho automático que faltava (`triggerMeetingAgentRun`,
  // achado registrado no próprio catálogo de agentes): o processamento real da reunião já
  // dispara o agente 'reunioes' sozinho, de dentro de `persistMeetingResultActivity`, assim
  // que o status vira "processada" — o mesmo instante em que o poll acima terminou. Antes
  // desta fase nada mais disparava o agente, e este teste chamava POST /ai/agents/:key/run
  // manualmente por isso. Manter esse disparo manual aqui cria uma SEGUNDA execução paralela
  // do mesmo agente para a mesma oportunidade — 2 aprovações pendentes em vez de 1 (achado
  // real da suíte e2e completa, Fase 7 do doc 14: `getByRole("button", { name: "Aprovar" })`
  // deixa de casar com um único elemento). O teste passa a localizar e aprovar a execução
  // automática em vez de criar outra.
  let runId: string | undefined;
  await expect
    .poll(
      async () => {
        const runsRes = await page.request.get(
          `${apiBase}/ai-runs?agentKey=reunioes&targetType=opportunity&targetId=${opportunity.id}`,
          { headers: authHeaders },
        );
        const runs = (await runsRes.json()) as { id: string; status: string; triggerType: string }[];
        runId = runs.find((r) => r.triggerType === "reuniao-processada")?.id;
        return runId;
      },
      { message: "gatilho automático do agente 'reunioes' (triggerMeetingAgentRun) não disparou a tempo", timeout: 15_000 },
    )
    .toBeTruthy();

  // Mesmo helper/timeout (45s) já usado pelos outros 3 testes deste arquivo para uma execução
  // real de agente sair de "em_execucao" — a chamada de LLM real não é instantânea.
  const run = await pollRunUntilDone(page.request, authHeaders, runId!);
  expect(run.status).toBe("aguardando_aprovacao");

  await approveOnlyPendingIaItem(page);

  const finalRun = await pollRunUntilDone(page.request, authHeaders, runId!);
  expect(finalRun.status).toBe("executado");
  const createdTaskIds = finalRun.output?.createdTaskIds as string[] | undefined;
  expect(createdTaskIds && createdTaskIds.length).toBeGreaterThan(0);

  const tasksRes = await page.request.get(`${apiBase}/tasks?opportunityId=${opportunity.id}`, { headers: authHeaders });
  const tasks = (await tasksRes.json()) as Array<{ id: string; origin: string }>;
  expect(tasks.length).toBe(createdTaskIds!.length);
  for (const task of tasks) expect(task.origin).toBe("reuniao");
});
